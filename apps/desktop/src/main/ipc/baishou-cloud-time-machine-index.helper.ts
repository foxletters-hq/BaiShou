import * as fs from 'node:fs'
import * as fsp from 'node:fs/promises'
import * as path from 'node:path'
import {
  createNodeFileSystem,
  loadVaultExternalSyncMounts,
  parseJournalMarkdown,
  resolveJournalFilePath,
  sanitizeVaultDirectoryName
} from '@baishou/core-desktop'
import {
  assertSafeSyncRelPath,
  buildVaultDiaryHistoryIndex,
  composeDiaryEditorContent,
  isCloudHeadCompositeOrVersionId,
  isRealLocalCalendarDate,
  isRecoverableCloudDiarySyncFile,
  mergeDiaryHistoryVersions,
  resolveIncrementalSyncRelPath,
  sanitizeDiaryHistoryVaultSegment,
  type BaiShouCloudSyncFileItemDto,
  type DiaryHistoryCloudMergeCandidate,
  type LocalVaultDescriptorLike,
  type MergedDiaryHistoryTimelineItem,
  type VaultDiaryHistoryGroup
} from '@baishou/shared'
import { listCloudFileVersionsByRelPath } from './baishou-cloud-versions.helper'
import { buildMergedTimelineWithCurrentSavedSnapshot } from './diary-history-ipc.helper'
import { fileSystem, pathService, resolveActiveVault, vaultService } from './vault.ipc'
import { baishouCloudSessionStore } from '../services/baishou-cloud-session.store'
import { diaryLocalHistoryService } from '../services/diary-local-history.service'

export interface BaiShouCloudTimeMachineIndexDto {
  groups: VaultDiaryHistoryGroup[]
  cloudAccessible: boolean
  cloudError: string | null
}

export interface BaiShouCloudTimeMachineEntryQuery {
  vaultKey: string
  vaultDirName?: string
  vaultName?: string
  relPath: string
  dateKey?: string | null
}

export interface BaiShouCloudTimeMachineEntryDetailDto {
  versions: MergedDiaryHistoryTimelineItem[]
  isDeletedEntry: boolean
  currentDiskContent: string | null
  resolvedLocalVaultKey: string
  cloudError: string | null
}

export interface ResolvedDesktopVaultTarget {
  vaultId: string
  vaultName: string
  vaultDirName: string
  vaultPath: string
  candidateVaultKeys: string[]
  isActiveVault: boolean
}

export function normalizeStandardDateKey(raw?: string | null): string | null {
  const trimmed = (raw ?? '').split('T')[0]?.trim() ?? ''
  if (!isRealLocalCalendarDate(trimmed)) return null
  return trimmed
}

export function isCloudVersionsReadable(): boolean {
  if (!baishouCloudSessionStore.isSyncReady()) return false
  if (typeof baishouCloudSessionStore.getSubscriptionStatus !== 'function') return true
  const status = baishouCloudSessionStore.getSubscriptionStatus()
  return status === null || status === 'active' || status === 'expired_readonly'
}

function collectRegisteredDesktopVaults(syncRoot: string): Array<{
  id: string
  name: string
  dirName: string
  vaultPath: string
}> {
  try {
    if (!vaultService || typeof vaultService.getAllVaults !== 'function') return []
    return vaultService.getAllVaults().map((v) => {
      const dirName = sanitizeVaultDirectoryName(v.name)
      const vaultPath = v.path?.trim() || path.join(syncRoot, dirName)
      return { id: v.id, name: v.name, dirName, vaultPath }
    })
  } catch {
    return []
  }
}

export function resolveDesktopVaultTarget(
  syncRoot: string,
  query: Pick<BaiShouCloudTimeMachineEntryQuery, 'vaultKey' | 'vaultDirName' | 'vaultName'>
): ResolvedDesktopVaultTarget {
  const registered = collectRegisteredDesktopVaults(syncRoot)
  const active = (() => {
    try {
      return resolveActiveVault()
    } catch {
      return null
    }
  })()

  const rawKey = (query.vaultKey || '').trim()
  const rawDir = (query.vaultDirName || '').trim()
  const rawName = (query.vaultName || '').trim()
  const matchTokens = new Set(
    [
      rawKey,
      rawDir,
      rawName,
      sanitizeDiaryHistoryVaultSegment(rawKey),
      rawDir ? sanitizeDiaryHistoryVaultSegment(rawDir) : '',
      rawName ? sanitizeDiaryHistoryVaultSegment(rawName) : ''
    ]
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean)
  )

  const found = registered.find((v) => {
    const candidates = [
      v.id,
      v.name,
      v.dirName,
      sanitizeDiaryHistoryVaultSegment(v.id),
      sanitizeDiaryHistoryVaultSegment(v.dirName),
      sanitizeDiaryHistoryVaultSegment(v.name)
    ]
    return candidates.some((c) => matchTokens.has(c.toLowerCase()))
  })

  const vaultId = found?.id || rawKey || rawDir || rawName || 'default'
  const vaultName = found?.name || rawName || rawDir || rawKey || 'Personal'
  const vaultDirName = found?.dirName || rawDir || sanitizeVaultDirectoryName(vaultName)
  const vaultPath = found?.vaultPath || path.join(syncRoot, vaultDirName)
  const candidateVaultKeys = Array.from(
    new Set([vaultId, rawKey, vaultDirName, rawName].map((k) => k.trim()).filter(Boolean))
  )
  const isActiveVault = Boolean(
    active &&
    (active.id === vaultId || active.name.trim().toLowerCase() === vaultName.trim().toLowerCase())
  )

  return {
    vaultId,
    vaultName,
    vaultDirName,
    vaultPath,
    candidateVaultKeys,
    isActiveVault
  }
}

export async function resolveEntryDiskJournalInfo(params: {
  syncRoot: string
  safeRelPath: string
  vaultTarget: ResolvedDesktopVaultTarget
  dateKey: string | null
}): Promise<{
  destPath: string
  diskFile: { filePath: string; rawMarkdown: string; mtimeMs: number } | null
}> {
  const mounts = await loadVaultExternalSyncMounts(createNodeFileSystem(), params.syncRoot)
  const destPath = resolveIncrementalSyncRelPath(
    params.syncRoot,
    params.safeRelPath,
    mounts,
    path.join
  )

  let actualPath: string | null = fs.existsSync(destPath) ? destPath : null
  if (!actualPath && params.dateKey) {
    const fallback = await resolveJournalFilePath(
      fileSystem,
      path.join(params.vaultTarget.vaultPath, 'Journals'),
      params.dateKey
    ).catch(() => null)
    if (fallback && fs.existsSync(fallback)) {
      actualPath = fallback
    }
  }

  if (!actualPath) return { destPath, diskFile: null }
  try {
    const [rawMarkdown, stat] = await Promise.all([
      fsp.readFile(actualPath, 'utf8'),
      fsp.stat(actualPath)
    ])
    return {
      destPath,
      diskFile: { filePath: actualPath, rawMarkdown, mtimeMs: stat.mtimeMs }
    }
  } catch {
    return { destPath, diskFile: null }
  }
}

/**
 * 加载桌面端「历史版本时光机」全小窝分组索引（合并云端文件 + 本机历史快照 + 本地磁盘存在状态）。
 * 当云端未解锁、会员受限或断网离线时，自动降级展示本机已留存的历史快照。
 */
export async function loadDesktopTimeMachineIndex(): Promise<BaiShouCloudTimeMachineIndexDto> {
  const syncRoot = await pathService.getRootDirectory()
  const cloudAccessible = isCloudVersionsReadable()

  let cloudFiles: BaiShouCloudSyncFileItemDto[] = []
  let cloudError: string | null = null
  if (cloudAccessible) {
    try {
      const client = baishouCloudSessionStore.createIncrementalSyncClient()
      client.setVaultPath(syncRoot)
      if (typeof client.listAllSyncFiles === 'function') {
        const all = await client.listAllSyncFiles()
        cloudFiles = all.filter((item) => isRecoverableCloudDiarySyncFile(item))
      } else {
        const nowIso = new Date().toISOString()
        const basic = await client.listFiles()
        cloudFiles = basic
          .filter((r) =>
            isRecoverableCloudDiarySyncFile({
              filePath: r.filename,
              isDeleted: false
            })
          )
          .map((r) => ({
            filename: r.filename,
            filePath: r.filename,
            size: 0,
            contentSha256: '',
            revision: 1,
            changedAtHeadRevision: 1,
            encryptionIvHex: null,
            isDeleted: false,
            lastModified: nowIso
          }))
      }
    } catch (err: unknown) {
      cloudError = err instanceof Error ? err.message : String(err)
    }
  }

  const registeredVaults = collectRegisteredDesktopVaults(syncRoot)
  const localVaults: LocalVaultDescriptorLike[] = registeredVaults.map((v) => ({
    id: v.id,
    name: v.name,
    dirName: v.dirName
  }))
  const activeVaultName = (() => {
    try {
      return vaultService.getActiveVault()?.name ?? null
    } catch {
      return null
    }
  })()

  const legacyVaultInputs = registeredVaults.map((v) => ({
    vaultKey: sanitizeDiaryHistoryVaultSegment(v.id || v.dirName),
    vaultPath: v.vaultPath
  }))
  const scannedLocalHistoryItems =
    await diaryLocalHistoryService.scanAllVaultSnapshots(legacyVaultInputs)
  const localHistoryItems = scannedLocalHistoryItems.filter((item) =>
    isRealLocalCalendarDate(item.dateKey)
  )

  const existingLocalDiaryKeys = new Set<string>()
  if (localHistoryItems.length > 0) {
    await Promise.all(
      localHistoryItems.map(async (item) => {
        const target = resolveDesktopVaultTarget(syncRoot, { vaultKey: item.vaultKey })
        const journalsDir = path.join(target.vaultPath, 'Journals')
        const resolved = await resolveJournalFilePath(fileSystem, journalsDir, item.dateKey).catch(
          () => null
        )
        const year = item.dateKey.slice(0, 4)
        const month = item.dateKey.slice(5, 7)
        const candidates = [
          resolved,
          path.join(journalsDir, year, month, `${item.dateKey}.md`),
          path.join(journalsDir, `${item.dateKey}.md`)
        ].filter((p): p is string => Boolean(p))
        if (candidates.some((p) => fs.existsSync(p))) {
          const normKey = sanitizeDiaryHistoryVaultSegment(item.vaultKey)
          const canonicalKey = sanitizeDiaryHistoryVaultSegment(target.vaultId)
          existingLocalDiaryKeys.add(`${normKey}::${item.dateKey}`)
          existingLocalDiaryKeys.add(`${canonicalKey}::${item.dateKey}`)
        }
      })
    )
  }

  const groups = buildVaultDiaryHistoryIndex({
    cloudFiles,
    localHistoryItems,
    localVaults,
    activeVaultName,
    existingLocalDiaryKeys,
    restrictLocalHistoryToKnownVaults: true
  })

  return {
    groups,
    cloudAccessible,
    cloudError
  }
}

/**
 * 查询指定日记条目的云端+本机合并版本时间线及当前本地磁盘正文。
 */
export async function listDesktopTimeMachineEntryVersions(
  query: BaiShouCloudTimeMachineEntryQuery
): Promise<BaiShouCloudTimeMachineEntryDetailDto> {
  const safeRelPath = assertSafeSyncRelPath(query.relPath.trim().replace(/\\/g, '/'))
  const dateKey = normalizeStandardDateKey(query.dateKey)
  const syncRoot = await pathService.getRootDirectory()
  const vaultTarget = resolveDesktopVaultTarget(syncRoot, query)
  const [{ diskFile }, maxSnapshots] = await Promise.all([
    resolveEntryDiskJournalInfo({ syncRoot, safeRelPath, vaultTarget, dateKey }),
    diaryLocalHistoryService.getMaxSnapshots()
  ])

  let cloudError: string | null = null
  const cloudCandidates: DiaryHistoryCloudMergeCandidate[] = []
  if (isCloudVersionsReadable()) {
    try {
      const cloudVersions = await listCloudFileVersionsByRelPath(safeRelPath)
      const seenIds = new Set<string>()
      for (const v of cloudVersions) {
        if (seenIds.has(v.versionId)) continue
        seenIds.add(v.versionId)
        const createdAt =
          typeof v.clientMtimeMs === 'number' && Number.isFinite(v.clientMtimeMs)
            ? new Date(v.clientMtimeMs).toISOString()
            : v.createdAt
        const summaryParts = [`r${v.revision}`]
        if (v.modifiedByDevice) summaryParts.push(v.modifiedByDevice.slice(0, 16))
        cloudCandidates.push({
          id: `cloud:${encodeURIComponent(safeRelPath)}::${v.versionId}`,
          createdAt,
          sizeBytes: v.sizeBytes,
          summaryLabel: summaryParts.join(' · '),
          plainHash: v.clientContentHash ?? null,
          clientMtimeMs: v.clientMtimeMs ?? null,
          isCloudHead: isCloudHeadCompositeOrVersionId(v.versionId),
          revision: v.revision
        })
      }
    } catch (err: unknown) {
      cloudError = err instanceof Error ? err.message : String(err)
    }
  }

  let resolvedLocalVaultKey = vaultTarget.vaultId
  let localItems: Awaited<ReturnType<typeof diaryLocalHistoryService.listSnapshots>> = []
  if (dateKey) {
    for (const keyCandidate of vaultTarget.candidateVaultKeys) {
      const items = await diaryLocalHistoryService.listSnapshots({
        vaultId: keyCandidate,
        dateStr: dateKey,
        legacyVaultPath: vaultTarget.vaultPath,
        activeDiskJournal: diskFile
      })
      if (items.length > 0) {
        localItems = items
        resolvedLocalVaultKey = keyCandidate
        break
      }
    }
  }

  let currentDiskContent: string | null = null
  if (diskFile?.rawMarkdown !== undefined) {
    const parsed = parseJournalMarkdown(diskFile.rawMarkdown, dateKey ?? '2000-01-01')
    currentDiskContent = composeDiaryEditorContent(
      parsed ? parsed.content : diskFile.rawMarkdown,
      parsed ? parsed.tags : []
    )
  }

  const versions = dateKey
    ? buildMergedTimelineWithCurrentSavedSnapshot({
        dateKey,
        localItems,
        cloudCandidates,
        savedDiary: null,
        activeDiskJournal: diskFile,
        maxSnapshots
      })
    : mergeDiaryHistoryVersions([], cloudCandidates)

  const hasCloudHead = versions.some(
    (v) =>
      Boolean(v.isCloudHead) ||
      isCloudHeadCompositeOrVersionId(v.id) ||
      Boolean(v.cloudVersionId && isCloudHeadCompositeOrVersionId(v.cloudVersionId))
  )
  const isDeletedEntry = diskFile === null && !hasCloudHead

  return {
    versions,
    isDeletedEntry,
    currentDiskContent,
    resolvedLocalVaultKey,
    cloudError
  }
}
