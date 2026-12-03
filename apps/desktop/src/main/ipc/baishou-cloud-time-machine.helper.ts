import i18n from 'i18next'
import * as fs from 'node:fs'
import * as fsp from 'node:fs/promises'
import * as path from 'node:path'
import type { WebContents } from 'electron'
import {
  DiaryHistoryLatestProtectedError,
  assertSafeSyncRelPath,
  isCloudHeadCompositeOrVersionId,
  isDiaryHistoryVersionProtected,
  parseCloudHeadVersionId,
  parseDateStr,
  pruneBaiShouCloudFileVersions
} from '@baishou/shared'
import { afterIncrementalSync } from './incremental-sync-plan.ipc'
import {
  listDesktopTimeMachineEntryVersions,
  loadDesktopTimeMachineIndex,
  normalizeStandardDateKey,
  resolveDesktopVaultTarget,
  resolveEntryDiskJournalInfo,
  type BaiShouCloudTimeMachineEntryDetailDto,
  type BaiShouCloudTimeMachineEntryQuery,
  type BaiShouCloudTimeMachineIndexDto
} from './baishou-cloud-time-machine-index.helper'
import {
  deleteCloudFileVersion,
  parseCloudCompositeVersionId,
  previewCloudFileVersionContent,
  restoreCloudFileVersionToLocal
} from './baishou-cloud-versions.helper'
import {
  CURRENT_SAVED_LOCAL_SNAPSHOT_ID,
  buildCurrentSavedPreview,
  emitDiaryRestoredSyncEvent
} from './diary-history-ipc.helper'
import { getDiaryManager } from './diary.ipc'
import { notifyVaultRegistryUpdated, pathService, vaultService } from './vault.ipc'
import { baishouCloudSessionStore } from '../services/baishou-cloud-session.store'
import { composeStandardJournalMarkdown } from '../services/diary-local-history.helper'
import { diaryLocalHistoryService } from '../services/diary-local-history.service'

export {
  listDesktopTimeMachineEntryVersions,
  loadDesktopTimeMachineIndex,
  type BaiShouCloudTimeMachineEntryDetailDto,
  type BaiShouCloudTimeMachineEntryQuery,
  type BaiShouCloudTimeMachineIndexDto
}

export interface BaiShouCloudTimeMachineVersionTargetInput extends BaiShouCloudTimeMachineEntryQuery {
  versionId: string
  localVersionId?: string
  cloudVersionId?: string
  isDeletedEntry?: boolean
}

export interface BaiShouCloudTimeMachinePreviewDto {
  id: string
  source: 'local' | 'cloud'
  createdAt: string
  editorContent: string
  charCount: number
  weather?: string
  mood?: string
  isFavorite?: boolean
}

export interface BaiShouCloudTimeMachinePurgeInput extends BaiShouCloudTimeMachineEntryQuery {
  archivedCloudVersionIds?: readonly string[]
}

function resolveVersionIds(input: {
  relPath: string
  versionId: string
  localVersionId?: string
  cloudVersionId?: string
}) {
  const versionId = String(input.versionId || '').trim()
  const reqLocal = String(input.localVersionId || '').trim()
  const reqCloud = String(input.cloudVersionId || '').trim()
  const parsedFromVersion = parseCloudCompositeVersionId(versionId)
  const localId =
    reqLocal || (!parsedFromVersion && !versionId.startsWith('cloud:') ? versionId : '')
  const cloudCompositeId = reqCloud || (parsedFromVersion ? versionId : '')
  const cloudTarget = cloudCompositeId
    ? parseCloudCompositeVersionId(cloudCompositeId)
    : !localId && versionId
      ? { relPath: input.relPath, versionId }
      : null
  return { versionId, localId, cloudCompositeId, cloudTarget }
}

/**
 * 预览指定历史版本正文（优先本地 0ms 读取，否则云端解密预览；非标准 YYYY-MM-DD 绝不写本机快照缓存）。
 */
export async function previewDesktopTimeMachineVersion(
  input: BaiShouCloudTimeMachineVersionTargetInput
): Promise<BaiShouCloudTimeMachinePreviewDto | null> {
  const safeRelPath = assertSafeSyncRelPath(input.relPath.trim().replace(/\\/g, '/'))
  const dateKey = normalizeStandardDateKey(input.dateKey)
  const syncRoot = await pathService.getRootDirectory()
  const vaultTarget = resolveDesktopVaultTarget(syncRoot, input)
  const { versionId, localId, cloudTarget } = resolveVersionIds({
    ...input,
    relPath: safeRelPath
  })

  if (localId && dateKey) {
    if (localId === CURRENT_SAVED_LOCAL_SNAPSHOT_ID) {
      const { diskFile } = await resolveEntryDiskJournalInfo({
        syncRoot,
        safeRelPath,
        vaultTarget,
        dateKey
      })
      const cur = buildCurrentSavedPreview(
        dateKey,
        versionId || CURRENT_SAVED_LOCAL_SNAPSHOT_ID,
        null,
        diskFile
      )
      if (cur) {
        return {
          id: cur.id,
          source: 'local',
          createdAt: cur.createdAt,
          editorContent: cur.editorContent,
          charCount: cur.charCount,
          weather: cur.weather,
          mood: cur.mood,
          isFavorite: cur.isFavorite
        }
      }
    } else {
      for (const keyCandidate of vaultTarget.candidateVaultKeys) {
        const localPreview = await diaryLocalHistoryService.getSnapshotPreview({
          vaultId: keyCandidate,
          dateStr: dateKey,
          id: localId,
          legacyVaultPath: vaultTarget.vaultPath
        })
        if (localPreview) {
          return {
            id: versionId || localPreview.id,
            source: 'local',
            createdAt: localPreview.createdAt,
            editorContent: localPreview.editorContent,
            charCount: localPreview.charCount,
            weather: localPreview.weather,
            mood: localPreview.mood,
            isFavorite: localPreview.isFavorite
          }
        }
      }
    }
  }

  if (cloudTarget) {
    const preview = await previewCloudFileVersionContent({
      versionId: cloudTarget.versionId,
      dateStr: dateKey ?? '2000-01-01'
    })
    if (dateKey && preview.rawMarkdown && preview.createdAt) {
      await diaryLocalHistoryService
        .cacheCloudSnapshots({
          vaultId: vaultTarget.vaultId,
          dateStr: dateKey,
          items: [{ rawMarkdown: preview.rawMarkdown, createdAt: preview.createdAt }]
        })
        .catch(() => 0)
    }
    return {
      id: versionId || `${cloudTarget.relPath}::${cloudTarget.versionId}`,
      source: 'cloud',
      createdAt: preview.createdAt ?? new Date().toISOString(),
      editorContent: preview.editorContent,
      charCount: preview.charCount,
      weather: preview.weather,
      mood: preview.mood,
      isFavorite: preview.isFavorite
    }
  }

  return null
}

async function ensureRestoredVaultRegisteredIfNeeded(): Promise<void> {
  try {
    if (vaultService && typeof vaultService.syncRegistryWithDisk === 'function') {
      const added = await vaultService.syncRegistryWithDisk()
      if (added.length > 0) {
        notifyVaultRegistryUpdated()
      }
    }
  } catch {
    // ignore registry sync failure in isolated tests
  }
}

/**
 * 恢复指定历史版本至对应小窝磁盘路径（覆盖前自动留存保护快照，并水合日记索引）。
 */
export async function restoreDesktopTimeMachineVersion(
  input: BaiShouCloudTimeMachineVersionTargetInput,
  sender?: WebContents
): Promise<{ restoredRelPath: string; localFilePath: string; sizeBytes: number }> {
  const safeRelPath = assertSafeSyncRelPath(input.relPath.trim().replace(/\\/g, '/'))
  const dateKey = normalizeStandardDateKey(input.dateKey)
  const syncRoot = await pathService.getRootDirectory()
  const vaultTarget = resolveDesktopVaultTarget(syncRoot, input)
  const { destPath, diskFile } = await resolveEntryDiskJournalInfo({
    syncRoot,
    safeRelPath,
    vaultTarget,
    dateKey
  })
  const { localId, cloudTarget } = resolveVersionIds({ ...input, relPath: safeRelPath })

  if (diskFile?.rawMarkdown && dateKey) {
    await diaryLocalHistoryService
      .captureRawMarkdownSnapshot({
        vaultId: vaultTarget.vaultId,
        dateStr: dateKey,
        rawMarkdown: diskFile.rawMarkdown,
        reason: 'before-restore',
        fileMtimeMs: diskFile.mtimeMs
      })
      .catch(() => null)
  }

  let restoredResult: { restoredRelPath: string; localFilePath: string; sizeBytes: number } | null =
    null

  if (localId && dateKey) {
    let localSnap: Awaited<ReturnType<typeof diaryLocalHistoryService.getSnapshotPreview>> = null
    for (const keyCandidate of vaultTarget.candidateVaultKeys) {
      localSnap = await diaryLocalHistoryService.getSnapshotPreview({
        vaultId: keyCandidate,
        dateStr: dateKey,
        id: localId,
        legacyVaultPath: vaultTarget.vaultPath
      })
      if (localSnap) break
    }
    if (!localSnap && !cloudTarget) {
      throw new Error(
        i18n.t('diary.history_err_snapshot_not_found', '未找到对应的本地历史版本快照')
      )
    }
    if (localSnap) {
      if (fs.existsSync(destPath)) {
        try {
          const bakDir = path.join(syncRoot, '.baishou', 'cloud-restore-backups')
          await fsp.mkdir(bakDir, { recursive: true })
          const safeName = safeRelPath.replace(/[\\/]/g, '__')
          await fsp.copyFile(destPath, path.join(bakDir, `${Date.now()}_${safeName}`))
        } catch {
          // best-effort backup
        }
      }

      const markdown = composeStandardJournalMarkdown({
        dateKey,
        bodyContent: localSnap.bodyContent,
        tags: localSnap.tags,
        weather: localSnap.weather,
        mood: localSnap.mood,
        isFavorite: localSnap.isFavorite
      })
      await fsp.mkdir(path.dirname(destPath), { recursive: true })
      await fsp.writeFile(destPath, markdown, 'utf8')
      const stat = await fsp.stat(destPath)

      await diaryLocalHistoryService
        .captureRawMarkdownSnapshot({
          vaultId: vaultTarget.vaultId,
          dateStr: dateKey,
          rawMarkdown: markdown,
          reason: 'save',
          fileMtimeMs: stat.mtimeMs
        })
        .catch(() => null)

      await ensureRestoredVaultRegisteredIfNeeded()
      await afterIncrementalSync({ downloaded: [safeRelPath], deletedLocal: [] })
      restoredResult = {
        restoredRelPath: safeRelPath,
        localFilePath: destPath,
        sizeBytes: stat.size
      }
    }
  }

  if (!restoredResult && cloudTarget) {
    restoredResult = await restoreCloudFileVersionToLocal({
      relPath: cloudTarget.relPath,
      versionId: cloudTarget.versionId
    })
    await ensureRestoredVaultRegisteredIfNeeded()
    if (dateKey && fs.existsSync(restoredResult.localFilePath)) {
      const writtenRaw = await fsp.readFile(restoredResult.localFilePath, 'utf8').catch(() => '')
      if (writtenRaw) {
        await diaryLocalHistoryService
          .captureRawMarkdownSnapshot({
            vaultId: vaultTarget.vaultId,
            dateStr: dateKey,
            rawMarkdown: writtenRaw,
            reason: 'save'
          })
          .catch(() => null)
      }
    }
  }

  if (!restoredResult) {
    throw new Error(
      i18n.t('official_cloud.err_versions_restore_failed', '恢复历史版本失败，请稍后重试')
    )
  }

  if (vaultTarget.isActiveVault && dateKey && sender) {
    try {
      const manager = getDiaryManager()
      const parsedDate = parseDateStr(dateKey)
      const reloaded =
        typeof manager?.reloadByDateFromDisk === 'function'
          ? await manager.reloadByDateFromDisk(parsedDate)
          : await manager?.findByDate(parsedDate)
      emitDiaryRestoredSyncEvent(sender, reloaded)
    } catch {
      // ignore active diary reload error when shadow db is unavailable in isolated tests
    }
  }

  return restoredResult
}

/**
 * 删除单条非受保护的历史版本（同时覆盖云端归档与本机快照）。
 */
export async function deleteDesktopTimeMachineVersion(
  input: BaiShouCloudTimeMachineVersionTargetInput
): Promise<{
  deletedLocal: boolean
  deletedCloud: boolean
  prunedCount: number
  freedBytes: number
}> {
  const safeRelPath = assertSafeSyncRelPath(input.relPath.trim().replace(/\\/g, '/'))
  const dateKey = normalizeStandardDateKey(input.dateKey)
  const syncRoot = await pathService.getRootDirectory()
  const vaultTarget = resolveDesktopVaultTarget(syncRoot, input)
  const { versionId, localId, cloudCompositeId, cloudTarget } = resolveVersionIds({
    ...input,
    relPath: safeRelPath
  })

  if (
    versionId === CURRENT_SAVED_LOCAL_SNAPSHOT_ID ||
    localId === CURRENT_SAVED_LOCAL_SNAPSHOT_ID
  ) {
    throw new DiaryHistoryLatestProtectedError(
      i18n.t('diary.history_err_latest_protected', '当前最新版本不可直接删除')
    )
  }
  if (
    isCloudHeadCompositeOrVersionId(versionId) ||
    (cloudCompositeId && isCloudHeadCompositeOrVersionId(cloudCompositeId)) ||
    (cloudTarget && isCloudHeadCompositeOrVersionId(cloudTarget.versionId))
  ) {
    throw new Error(
      i18n.t('diary.history_cloud_head_protected', '当前云端在线主文件不可作为历史快照删除')
    )
  }

  const detail = await listDesktopTimeMachineEntryVersions(input)
  if (!detail.isDeletedEntry && detail.versions.length > 0) {
    const head = detail.versions[0]!
    const hitsLatest =
      head.id === versionId ||
      (Boolean(localId) && head.localVersionId === localId) ||
      (Boolean(cloudCompositeId) && head.cloudVersionId === cloudCompositeId)
    if (hitsLatest || (hitsLatest && isDiaryHistoryVersionProtected(head))) {
      throw new DiaryHistoryLatestProtectedError(
        i18n.t('diary.history_err_latest_protected', '当前最新版本不可直接删除')
      )
    }
  }

  let deletedCloud = false
  let prunedCount = 0
  let freedBytes = 0
  if (cloudTarget && !isCloudHeadCompositeOrVersionId(cloudTarget.versionId)) {
    const res = await deleteCloudFileVersion({
      relPath: cloudTarget.relPath,
      versionId: cloudTarget.versionId
    })
    deletedCloud = true
    prunedCount = res.prunedCount
    freedBytes = res.prunedCount > 0 ? res.freedBytes : 0
  }

  let deletedLocal = false
  if (localId && dateKey) {
    for (const keyCandidate of vaultTarget.candidateVaultKeys) {
      const ok = await diaryLocalHistoryService.deleteSnapshot({
        vaultId: keyCandidate,
        dateStr: dateKey,
        id: localId,
        legacyVaultPath: vaultTarget.vaultPath
      })
      if (ok) deletedLocal = true
    }
  }

  return { deletedLocal, deletedCloud, prunedCount, freedBytes }
}

/**
 * 彻底清除某篇日记在白守云与本机的全部历史归档快照（保留在线正常日记正文不受影响）。
 */
export async function purgeDesktopTimeMachineHistory(
  input: BaiShouCloudTimeMachinePurgeInput
): Promise<{ prunedCount: number; freedBytes: number; localClearedCount: number }> {
  const safeRelPath = assertSafeSyncRelPath(input.relPath.trim().replace(/\\/g, '/'))
  const dateKey = normalizeStandardDateKey(input.dateKey)
  const syncRoot = await pathService.getRootDirectory()
  const vaultTarget = resolveDesktopVaultTarget(syncRoot, input)

  let prunedCount = 0
  let freedBytes = 0
  const archivedIds = (input.archivedCloudVersionIds ?? [])
    .map((id) => id.trim())
    .filter(
      (id) => id.length > 0 && !parseCloudHeadVersionId(id) && !isCloudHeadCompositeOrVersionId(id)
    )

  if (baishouCloudSessionStore.getSessionState().loggedIn) {
    try {
      const apiClient = baishouCloudSessionStore.createApiClient()
      const bulk = await pruneBaiShouCloudFileVersions(apiClient, {
        filePath: safeRelPath,
        keepLatestOne: false,
        keepCount: 0
      })
      prunedCount += bulk.prunedCount ?? 0
      freedBytes += bulk.freedBytes ?? 0

      if (prunedCount === 0 && archivedIds.length > 0) {
        for (const versionId of archivedIds) {
          try {
            const single = await pruneBaiShouCloudFileVersions(apiClient, {
              filePath: safeRelPath,
              versionId
            })
            prunedCount += single.prunedCount ?? 0
            freedBytes += single.freedBytes ?? 0
          } catch {
            // ignore already-pruned individual version
          }
        }
      }
    } catch (err) {
      if (archivedIds.length > 0) throw err
    }
  }

  let localClearedCount = 0
  if (dateKey) {
    for (const keyCandidate of vaultTarget.candidateVaultKeys) {
      localClearedCount += await diaryLocalHistoryService.clearSnapshots({
        vaultId: keyCandidate,
        dateStr: dateKey,
        legacyVaultPath: vaultTarget.vaultPath
      })
    }
    const bakDir = path.join(syncRoot, '.baishou', 'cloud-restore-backups')
    const bakFiles = await fsp.readdir(bakDir).catch(() => [] as string[])
    const safePrefix = safeRelPath.replace(/[\\/]/g, '__')
    for (const name of bakFiles) {
      if (name.endsWith(`_${safePrefix}`)) {
        const ok = await fsp
          .unlink(path.join(bakDir, name))
          .then(() => true)
          .catch(() => false)
        if (ok) localClearedCount += 1
      }
    }
  }

  return { prunedCount, freedBytes, localClearedCount }
}
