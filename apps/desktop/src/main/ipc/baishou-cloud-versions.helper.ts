import i18n from 'i18next'
import * as fs from 'fs'
import * as path from 'path'
import {
  createNodeFileSystem,
  loadVaultExternalSyncMounts,
  parseJournalMarkdown,
  resolveJournalFilePath,
  resolveShadowJournalAbsolutePath,
  sanitizeVaultDirectoryName
} from '@baishou/core-desktop'
import {
  BaiShouCloudHeadProtectedError,
  assertSafeSyncRelPath,
  composeDiaryEditorContent,
  countDiaryNetWords,
  decryptPayloadWithDekHex,
  isCloudHeadCompositeOrVersionId,
  isRecoverableCloudDiarySyncFile,
  logger,
  mergeCurrentCloudFileIntoVersions,
  normalizeIncrementalSyncAbsPath,
  normalizeIncrementalSyncAbsPathForCompare,
  parseCloudHeadVersionId,
  pruneBaiShouCloudFileVersions,
  resolveIncrementalSyncRelPath,
  sha256HexCrossPlatform,
  type BaiShouCloudFileVersionItemDto,
  type DiaryHistoryCloudMergeCandidate
} from '@baishou/shared'
import { fileSystem, getActiveVaultShadowRepo, pathService, resolveActiveVault } from './vault.ipc'
import { diaryLocalHistoryService } from '../services/diary-local-history.service'
import { getVersionManager } from '../services/raw-data-source.runtime'
import { baishouCloudSessionStore } from '../services/baishou-cloud-session.store'
import { afterIncrementalSync } from './incremental-sync-plan.ipc'

export {
  fetchCloudHistoryMaxVersions,
  syncCloudHistoryMaxVersions,
  type CloudHistoryRetentionSyncStatus,
  type SyncCloudHistoryMaxVersionsResult
} from './baishou-cloud-versions-retention.helper'

/**
 * 列出当前白守云远端支持多版本历史快照的日记类相对路径（含已软删除日记，便于误删找回）。
 */
export async function listCloudDiaryCandidatePaths(): Promise<string[]> {
  if (!baishouCloudSessionStore.isSyncReady()) {
    throw new Error(
      i18n.t(
        'official_cloud.err_unlock_before_versions',
        '请先登录白守云并解锁同步主密码后再查询云端历史版本'
      )
    )
  }
  const syncRoot = await pathService.getRootDirectory()
  const client = baishouCloudSessionStore.createIncrementalSyncClient()
  client.setVaultPath(syncRoot)

  const records =
    typeof client.listAllSyncFiles === 'function'
      ? (await client.listAllSyncFiles())
          .filter((r) => isRecoverableCloudDiarySyncFile(r))
          .map((r) => r.filePath)
      : (await client.listFiles())
          .map((r) => r.filename)
          .filter((relPath) =>
            isRecoverableCloudDiarySyncFile({ filePath: relPath, isDeleted: false })
          )
  return Array.from(new Set(records)).sort((a, b) => b.localeCompare(a))
}

/**
 * 查询指定相对路径在白守云端的加密快照时间线（合并 `sync_files` 当前最新修订版与 `sync_file_versions` 历史归档）。
 */
export async function listCloudFileVersionsByRelPath(
  relPath: string
): Promise<BaiShouCloudFileVersionItemDto[]> {
  if (!baishouCloudSessionStore.isSyncReady()) {
    throw new Error(
      i18n.t(
        'official_cloud.err_unlock_before_snapshots',
        '请先登录白守云并解锁同步主密码后再读取历史快照'
      )
    )
  }
  const safeRelPath = assertSafeSyncRelPath(relPath.trim().replace(/\\/g, '/'))
  const syncRoot = await pathService.getRootDirectory()
  const client = baishouCloudSessionStore.createIncrementalSyncClient()
  client.setVaultPath(syncRoot)
  const apiClient = baishouCloudSessionStore.createApiClient()

  const [versionsRes, currentFile] = await Promise.all([
    client.listFileVersions(safeRelPath),
    apiClient.findActiveSyncFileByPath(safeRelPath).catch(() => null)
  ])
  return mergeCurrentCloudFileIntoVersions(currentFile, versionsRes.versions)
}

async function downloadAndDecryptCurrentCloudHeadBuffer(filePath: string): Promise<Buffer> {
  const dekHex = baishouCloudSessionStore.getDekHex()
  if (dekHex.length !== 64) {
    throw new Error(
      i18n.t(
        'official_cloud.err_unlock_before_snapshots',
        '请先登录白守云并解锁同步主密码后再读取历史快照'
      )
    )
  }
  const apiClient = baishouCloudSessionStore.createApiClient()
  const dlInfo = await apiClient.getSyncFileDownloadUrl(filePath)
  const getRes = await fetch(dlInfo.downloadUrl, { method: 'GET' })
  if (!getRes.ok) {
    throw new Error(`[BaiShouCloud] COS GET head failed (${getRes.status}) for ${filePath}`)
  }
  const cipherBytes = new Uint8Array(await getRes.arrayBuffer())
  if (sha256HexCrossPlatform(cipherBytes).toLowerCase() !== dlInfo.contentSha256.toLowerCase()) {
    throw new Error(`[BaiShouCloud] Ciphertext SHA-256 mismatch for ${filePath}`)
  }
  if (!dlInfo.encryptionIvHex) {
    throw new Error(`[BaiShouCloud] Missing encryptionIvHex for ${filePath}`)
  }
  const plainBytes = await decryptPayloadWithDekHex(cipherBytes, dekHex, dlInfo.encryptionIvHex)
  return Buffer.from(plainBytes)
}

/**
 * 从白守云下载并本地解密指定历史快照版本，写回工作区对应相对路径（覆盖前先创建本地版本备份并触发日记索引刷新）。
 */
export async function restoreCloudFileVersionToLocal(params: {
  relPath: string
  versionId: string
}): Promise<{ restoredRelPath: string; localFilePath: string; sizeBytes: number }> {
  if (!baishouCloudSessionStore.isSyncReady()) {
    throw new Error(
      i18n.t(
        'official_cloud.err_unlock_before_restore',
        '请先登录白守云并解锁同步主密码后再执行历史版本恢复'
      )
    )
  }

  const safeRelPath = assertSafeSyncRelPath(params.relPath.trim().replace(/\\/g, '/'))
  const versionId = (params.versionId || '').trim()
  if (!versionId) {
    throw new Error(i18n.t('official_cloud.err_empty_version_id', '历史快照版本标识不能为空'))
  }

  const syncRoot = await pathService.getRootDirectory()
  const mounts = await loadVaultExternalSyncMounts(createNodeFileSystem(), syncRoot)
  const localDestPath = resolveIncrementalSyncRelPath(syncRoot, safeRelPath, mounts, path.join)

  // 写回前若本地存在同名文件，优先调用本地版本管理器留存一份本地快照防误覆盖（并遵循保留上限）
  if (fs.existsSync(localDestPath)) {
    try {
      const keepLegacy = Math.max(0, (await diaryLocalHistoryService.getMaxSnapshots()) - 1)
      if (keepLegacy > 0) {
        await getVersionManager().backup(safeRelPath)
      }
      await getVersionManager().cleanup(safeRelPath, keepLegacy)
    } catch {
      try {
        const bakDir = path.join(syncRoot, '.baishou', 'cloud-restore-backups')
        await fs.promises.mkdir(bakDir, { recursive: true })
        const safeName = safeRelPath.replace(/[\\/]/g, '__')
        await fs.promises.copyFile(localDestPath, path.join(bakDir, `${Date.now()}_${safeName}`))
      } catch {
        // ignore best-effort backup error
      }
    }
  }

  const client = baishouCloudSessionStore.createIncrementalSyncClient()
  client.setVaultPath(syncRoot)
  const headTarget = parseCloudHeadVersionId(versionId)
  if (headTarget) {
    await client.downloadFile(safeRelPath, localDestPath)
  } else {
    await client.downloadFileVersion(versionId, localDestPath)
  }

  const stat = await fs.promises.stat(localDestPath)
  await afterIncrementalSync({
    downloaded: [safeRelPath],
    deletedLocal: []
  })

  return {
    restoredRelPath: safeRelPath,
    localFilePath: localDestPath,
    sizeBytes: stat.size
  }
}

/**
 * 读取当前活跃小窝指定日期落盘的 `.md` 原文与修改时间戳（用于与云端快照 `clientContentHash` / `clientMtimeMs` 精确配对）。
 */
export async function readActiveLocalJournalDiskFile(
  dateStr: string
): Promise<{ filePath: string; rawMarkdown: string; mtimeMs: number } | null> {
  const dateKey = dateStr.split('T')[0]!
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateKey)) return null
  const journalsBase = await pathService.getJournalsBaseDirectory()
  let absJournalPath: string | null = null
  try {
    const shadowRow = await getActiveVaultShadowRepo().findByDate(dateKey)
    const hintPath = shadowRow?.filePath
      ? resolveShadowJournalAbsolutePath(journalsBase, shadowRow.filePath)
      : undefined
    absJournalPath = await resolveJournalFilePath(fileSystem, journalsBase, dateKey, hintPath)
  } catch {
    absJournalPath = await resolveJournalFilePath(fileSystem, journalsBase, dateKey).catch(
      () => null
    )
  }
  if (!absJournalPath || !fs.existsSync(absJournalPath)) return null
  try {
    const [rawMarkdown, stat] = await Promise.all([
      fs.promises.readFile(absJournalPath, 'utf8'),
      fs.promises.stat(absJournalPath)
    ])
    return { filePath: absJournalPath, rawMarkdown, mtimeMs: stat.mtimeMs }
  } catch {
    return null
  }
}

/**
 * 解析当前活跃小窝某日日记对应的云端同步相对路径候选（兼容默认小窝内路径与外部日记目录挂载）。
 */
export async function resolveCloudDiaryRelPathsForDate(dateStr: string): Promise<string[]> {
  const dateKey = dateStr.split('T')[0]!
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateKey)) return []

  const syncRoot = await pathService.getRootDirectory()
  const activeVault = resolveActiveVault()
  const vaultDirName = sanitizeVaultDirectoryName(activeVault.name)
  const mounts = await loadVaultExternalSyncMounts(createNodeFileSystem(), syncRoot)
  const journalsBase = await pathService.getJournalsBaseDirectory()

  const candidates: string[] = []
  const pushSafe = (rel: string | null | undefined) => {
    if (!rel) return
    try {
      const safe = assertSafeSyncRelPath(rel.trim().replace(/\\/g, '/'))
      if (!candidates.includes(safe)) candidates.push(safe)
    } catch {
      // ignore invalid candidate
    }
  }

  let absJournalPath: string | null = null
  try {
    const shadowRow = await getActiveVaultShadowRepo().findByDate(dateKey)
    const hintPath = shadowRow?.filePath
      ? resolveShadowJournalAbsolutePath(journalsBase, shadowRow.filePath)
      : undefined
    absJournalPath = await resolveJournalFilePath(fileSystem, journalsBase, dateKey, hintPath)
  } catch {
    absJournalPath = await resolveJournalFilePath(fileSystem, journalsBase, dateKey).catch(
      () => null
    )
  }

  if (absJournalPath) {
    const absCmp = normalizeIncrementalSyncAbsPathForCompare(absJournalPath)
    const absNorm = normalizeIncrementalSyncAbsPath(absJournalPath)
    for (const mount of mounts) {
      if (mount.kind !== 'journals') continue
      const baseCmp = normalizeIncrementalSyncAbsPathForCompare(mount.absBase)
      if (absCmp.startsWith(`${baseCmp}/`)) {
        const suffix = absNorm.slice(normalizeIncrementalSyncAbsPath(mount.absBase).length + 1)
        if (suffix) pushSafe(`${mount.syncPrefix}/${suffix}`)
      }
    }

    const rootCmp = normalizeIncrementalSyncAbsPathForCompare(syncRoot)
    if (absCmp.startsWith(`${rootCmp}/`)) {
      const rel = normalizeIncrementalSyncAbsPath(path.relative(syncRoot, absJournalPath))
      pushSafe(rel)
    }
  }

  const year = dateKey.slice(0, 4)
  const month = dateKey.slice(5, 7)
  pushSafe(`${vaultDirName}/Journals/${year}/${month}/${dateKey}.md`)
  return candidates
}

/**
 * 内存拉取并端到端解密某份云端日记历史快照（只读预览，不落盘覆盖本地文件）。
 */
export async function previewCloudFileVersionContent(params: {
  versionId: string
  dateStr: string
}): Promise<{
  editorContent: string
  charCount: number
  weather?: string
  mood?: string
  isFavorite?: boolean
  rawMarkdown?: string
  createdAt?: string
}> {
  if (!baishouCloudSessionStore.isSyncReady()) {
    throw new Error(
      i18n.t(
        'official_cloud.err_unlock_before_snapshots',
        '请先登录白守云并解锁同步主密码后再读取历史快照'
      )
    )
  }
  const dateKey = params.dateStr.split('T')[0]!
  const syncRoot = await pathService.getRootDirectory()
  const client = baishouCloudSessionStore.createIncrementalSyncClient()
  client.setVaultPath(syncRoot)

  const headTarget = parseCloudHeadVersionId(params.versionId)
  const plaintext = headTarget
    ? await downloadAndDecryptCurrentCloudHeadBuffer(headTarget.filePath)
    : await client.downloadFileVersion(params.versionId)
  const rawMarkdown = plaintext.toString('utf8')
  const parsed = parseJournalMarkdown(rawMarkdown, dateKey)
  const body = parsed ? parsed.content : rawMarkdown
  const tags = parsed ? parsed.tags : []
  const editorContent = composeDiaryEditorContent(body, tags)
  const createdAt =
    parsed?.updatedAt instanceof Date && !Number.isNaN(parsed.updatedAt.getTime())
      ? parsed.updatedAt.toISOString()
      : undefined

  return {
    editorContent,
    charCount: countDiaryNetWords(editorContent),
    weather: parsed?.weather,
    mood: parsed?.mood,
    isFavorite: parsed?.isFavorite,
    rawMarkdown,
    createdAt
  }
}

/**
 * 删除白守云端的单份历史快照归档（对当前在线主文件 `cloud-head:` 强制保护拦截）。
 */
export async function deleteCloudFileVersion(params: {
  relPath: string
  versionId: string
}): Promise<{ prunedCount: number; freedBytes: number }> {
  if (!baishouCloudSessionStore.isSyncReady()) {
    throw new Error(
      i18n.t(
        'official_cloud.err_unlock_before_snapshots',
        '请先登录白守云并解锁同步主密码后再读取历史快照'
      )
    )
  }
  const versionId = (params.versionId || '').trim()
  if (!versionId) {
    throw new Error(i18n.t('official_cloud.err_empty_version_id', '历史快照版本标识不能为空'))
  }
  if (isCloudHeadCompositeOrVersionId(versionId)) {
    throw new BaiShouCloudHeadProtectedError(
      i18n.t('diary.history_cloud_head_protected', '当前云端在线主文件不可作为历史快照删除')
    )
  }
  const safeRelPath = assertSafeSyncRelPath(params.relPath.trim().replace(/\\/g, '/'))
  const apiClient = baishouCloudSessionStore.createApiClient()
  return await pruneBaiShouCloudFileVersions(apiClient, {
    filePath: safeRelPath,
    versionId
  })
}

export function parseCloudCompositeVersionId(compositeId: string): {
  relPath: string
  versionId: string
} | null {
  if (!compositeId.startsWith('cloud:')) return null
  const body = compositeId.slice('cloud:'.length)
  const sep = body.indexOf('::')
  if (sep <= 0) return null
  const relPath = decodeURIComponent(body.slice(0, sep))
  const versionId = body.slice(sep + 2).trim()
  if (!relPath || !versionId) return null
  return { relPath, versionId }
}

export async function collectCloudHistoryMergeCandidates(
  dateKey: string
): Promise<DiaryHistoryCloudMergeCandidate[]> {
  if (!baishouCloudSessionStore.isSyncReady()) return []
  const cloudCandidates: DiaryHistoryCloudMergeCandidate[] = []
  try {
    const relPaths = await resolveCloudDiaryRelPathsForDate(dateKey)
    const seenVersionIds = new Set<string>()
    for (const relPath of relPaths) {
      try {
        const cloudVersions = await listCloudFileVersionsByRelPath(relPath)
        for (const v of cloudVersions) {
          if (seenVersionIds.has(v.versionId)) continue
          seenVersionIds.add(v.versionId)
          const createdAt =
            typeof v.clientMtimeMs === 'number' && Number.isFinite(v.clientMtimeMs)
              ? new Date(v.clientMtimeMs).toISOString()
              : v.createdAt
          const summaryParts = [`r${v.revision}`]
          if (v.modifiedByDevice) {
            summaryParts.push(v.modifiedByDevice.slice(0, 16))
          }
          cloudCandidates.push({
            id: `cloud:${encodeURIComponent(relPath)}::${v.versionId}`,
            createdAt,
            sizeBytes: v.sizeBytes,
            summaryLabel: summaryParts.join(' · '),
            plainHash: v.clientContentHash ?? null,
            clientMtimeMs: v.clientMtimeMs ?? null,
            isCloudHead: isCloudHeadCompositeOrVersionId(v.versionId),
            revision: v.revision
          })
        }
      } catch (cloudFileErr) {
        logger.debug('[DiaryHistoryIPC] Skip cloud file versions lookup', {
          relPath,
          error: cloudFileErr
        })
      }
    }
  } catch (cloudErr) {
    logger.warn('[DiaryHistoryIPC] Cloud versions unavailable, falling back to local history', {
      error: cloudErr
    })
  }
  return cloudCandidates
}

/**
 * 尽最大努力从白守云拉取并解密尚未缓存到本地的保留期云端历史快照（仅用于补齐本机离线缓存与 `[本机]` 双标签）。
 * 当未解锁同步、缺失密钥或个别云端对象失败时静默跳过，绝不阻断历史列表展示。
 */
export async function downloadCloudFileVersionsForLocalCache(
  candidates: ReadonlyArray<{
    compositeId: string
    createdAt: string
    clientMtimeMs?: number | null
    plainHash?: string | null
  }>
): Promise<
  Array<{
    rawMarkdown: string
    createdAt: string
    clientMtimeMs?: number | null
    cloudPlainHash?: string | null
  }>
> {
  if (candidates.length === 0) return []
  if (!baishouCloudSessionStore.isSyncReady()) return []
  if (typeof baishouCloudSessionStore.createIncrementalSyncClient !== 'function') return []

  const results: Array<{
    rawMarkdown: string
    createdAt: string
    clientMtimeMs?: number | null
    cloudPlainHash?: string | null
  }> = []

  try {
    const syncRoot = await pathService.getRootDirectory()
    const client = baishouCloudSessionStore.createIncrementalSyncClient()
    client.setVaultPath(syncRoot)

    const CONCURRENCY = 3
    for (let i = 0; i < candidates.length; i += CONCURRENCY) {
      const batch = candidates.slice(i, i + CONCURRENCY)
      const settled = await Promise.all(
        batch.map(async (c) => {
          const parsedId = parseCloudCompositeVersionId(c.compositeId)
          if (!parsedId) return null
          try {
            const headTarget = parseCloudHeadVersionId(parsedId.versionId)
            const plaintext = headTarget
              ? await downloadAndDecryptCurrentCloudHeadBuffer(headTarget.filePath)
              : await client.downloadFileVersion(parsedId.versionId)
            const rawMarkdown = plaintext.toString('utf8')
            if (!/\S/.test(rawMarkdown)) return null
            return {
              rawMarkdown,
              createdAt: c.createdAt,
              clientMtimeMs: c.clientMtimeMs ?? null,
              cloudPlainHash: c.plainHash ?? null
            }
          } catch (err) {
            logger.debug('[DiaryHistoryIPC] Skip local cache backfill for cloud version', {
              compositeId: c.compositeId,
              error: err
            })
            return null
          }
        })
      )
      for (const item of settled) {
        if (item) results.push(item)
      }
    }
  } catch (err) {
    logger.debug('[DiaryHistoryIPC] Cloud history local backfill aborted', { error: err })
  }

  return results
}
