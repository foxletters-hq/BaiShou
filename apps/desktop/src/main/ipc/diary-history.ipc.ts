import { ipcMain } from 'electron'
import {
  DEFAULT_DIARY_HISTORY_MAX_SNAPSHOTS,
  formatLocalDate,
  i18n,
  normalizeDiaryHistoryMaxSnapshots,
  parseDateStr,
  parseDiaryEditorContent,
  type MergedDiaryHistoryTimelineItem
} from '@baishou/shared'
import {
  diaryLocalHistoryService,
  type DiaryLocalHistoryPreview
} from '../services/diary-local-history.service'
import {
  collectCloudHistoryMergeCandidates,
  downloadCloudFileVersionsForLocalCache,
  fetchCloudHistoryMaxVersions,
  parseCloudCompositeVersionId,
  previewCloudFileVersionContent,
  readActiveLocalJournalDiskFile,
  restoreCloudFileVersionToLocal,
  syncCloudHistoryMaxVersions,
  type CloudHistoryRetentionSyncStatus
} from './baishou-cloud-versions.helper'
import {
  executeBatchDeleteHistoryVersions,
  executeDeleteHistoryVersion,
  type BatchDeleteHistoryItemArg,
  type DeleteHistoryArgs
} from './diary-history-delete.helper'
import {
  CURRENT_SAVED_LOCAL_SNAPSHOT_ID,
  buildCurrentSavedPreview,
  buildMergedTimelineWithCurrentSavedSnapshot,
  emitDiaryRestoredSyncEvent,
  type DiaryHistoryDraftInput
} from './diary-history-ipc.helper'
import { getDiaryManager } from './diary.ipc'
import { pathService, resolveActiveVaultId, vaultService } from './vault.ipc'

export type { DiaryHistoryDraftInput }

async function collectAllKnownDesktopVaultPaths(): Promise<string[]> {
  const paths = new Set<string>()
  const activePath = await pathService.getActiveVaultPath().catch(() => null)
  if (activePath?.trim()) paths.add(activePath.trim())
  try {
    if (vaultService && typeof vaultService.getAllVaults === 'function') {
      for (const v of vaultService.getAllVaults()) {
        if (v?.path?.trim()) paths.add(v.path.trim())
      }
    }
  } catch {
    // ignore vault registry lookup errors in isolated tests
  }
  return Array.from(paths)
}

let pendingDesktopReconcilePromise: Promise<{
  maxSnapshots: number
  cloudSyncStatus: CloudHistoryRetentionSyncStatus
}> | null = null

async function reconcileDesktopHistoryMaxSnapshots(): Promise<{
  maxSnapshots: number
  cloudSyncStatus: CloudHistoryRetentionSyncStatus
}> {
  if (pendingDesktopReconcilePromise) return pendingDesktopReconcilePromise
  pendingDesktopReconcilePromise = (async () => {
    const state = await diaryLocalHistoryService.getSettingsState().catch(() => ({
      maxSnapshots: DEFAULT_DIARY_HISTORY_MAX_SNAPSHOTS,
      pendingCloudSync: false
    }))

    if (state.pendingCloudSync && typeof syncCloudHistoryMaxVersions === 'function') {
      const pushed = await syncCloudHistoryMaxVersions(state.maxSnapshots)
      if (pushed.status === 'synced' || pushed.status === 'skipped') {
        await diaryLocalHistoryService.setPendingCloudSync(false).catch(() => undefined)
      }
      return { maxSnapshots: state.maxSnapshots, cloudSyncStatus: pushed.status }
    }

    if (typeof fetchCloudHistoryMaxVersions === 'function') {
      const cloudMax = await fetchCloudHistoryMaxVersions()
      if (cloudMax !== null) {
        if (cloudMax !== state.maxSnapshots) {
          const legacyVaultPaths = await collectAllKnownDesktopVaultPaths()
          await diaryLocalHistoryService
            .setMaxSnapshots({
              maxSnapshots: cloudMax,
              vaultId: resolveActiveVaultId(),
              pruneAllVaults: true,
              legacyVaultPaths,
              pendingCloudSync: false
            })
            .catch(() => undefined)
        }
        return { maxSnapshots: cloudMax, cloudSyncStatus: 'synced' as const }
      }
    }

    return { maxSnapshots: state.maxSnapshots, cloudSyncStatus: 'skipped' as const }
  })().finally(() => {
    pendingDesktopReconcilePromise = null
  })

  return pendingDesktopReconcilePromise
}

async function loadSavedDiaryAndDiskForDate(dateKey: string) {
  return Promise.all([
    Promise.resolve()
      .then(() => getDiaryManager()?.findByDate(parseDateStr(dateKey)))
      .catch(() => null),
    readActiveLocalJournalDiskFile(dateKey).catch(() => null)
  ])
}

export async function listMergedDiaryHistoryForDate(
  dateKey: string
): Promise<MergedDiaryHistoryTimelineItem[]> {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateKey)) return []

  const vaultId = resolveActiveVaultId()
  const [legacyVaultPath, activeDiskJournal, savedDiary, reconciledSettings] = await Promise.all([
    pathService.getActiveVaultPath().catch(() => null),
    readActiveLocalJournalDiskFile(dateKey).catch(() => null),
    Promise.resolve()
      .then(() => getDiaryManager()?.findByDate(parseDateStr(dateKey)))
      .catch(() => null),
    reconcileDesktopHistoryMaxSnapshots().catch(() => ({
      maxSnapshots: DEFAULT_DIARY_HISTORY_MAX_SNAPSHOTS,
      cloudSyncStatus: 'skipped' as const
    }))
  ])
  const maxSnapshots = reconciledSettings.maxSnapshots
  const [cloudCandidates, initialLocalItems] = await Promise.all([
    collectCloudHistoryMergeCandidates(dateKey),
    diaryLocalHistoryService.listSnapshots({
      vaultId,
      dateStr: dateKey,
      legacyVaultPath,
      activeDiskJournal
    })
  ])
  let localItems = initialLocalItems

  const preliminaryMerged = buildMergedTimelineWithCurrentSavedSnapshot({
    dateKey,
    localItems,
    cloudCandidates,
    savedDiary,
    activeDiskJournal,
    maxSnapshots
  })

  if (typeof downloadCloudFileVersionsForLocalCache === 'function' && cloudCandidates.length > 0) {
    const cloudCandidateById = new Map(cloudCandidates.map((c) => [c.id, c]))
    const uncachedCloudTargets = preliminaryMerged
      .slice(0, maxSnapshots)
      .filter((item) => item.source === 'cloud' && item.cloudVersionId)
      .map((item) => cloudCandidateById.get(item.cloudVersionId!))
      .filter((c): c is NonNullable<typeof c> => Boolean(c))

    if (uncachedCloudTargets.length > 0) {
      const fetched = await downloadCloudFileVersionsForLocalCache(
        uncachedCloudTargets.map((c) => ({
          compositeId: c.id,
          createdAt: c.createdAt,
          clientMtimeMs: c.clientMtimeMs ?? null,
          plainHash: c.plainHash ?? null
        }))
      ).catch(() => [])
      if (fetched.length > 0) {
        const cachedCount = await diaryLocalHistoryService
          .cacheCloudSnapshots({
            vaultId,
            dateStr: dateKey,
            items: fetched
          })
          .catch(() => 0)
        if (cachedCount > 0) {
          localItems = await diaryLocalHistoryService.listSnapshots({
            vaultId,
            dateStr: dateKey,
            legacyVaultPath,
            activeDiskJournal
          })
          return buildMergedTimelineWithCurrentSavedSnapshot({
            dateKey,
            localItems,
            cloudCandidates,
            savedDiary,
            activeDiskJournal,
            maxSnapshots
          })
        }
      }
    }
  }

  return preliminaryMerged
}

export function registerDiaryHistoryIPC(): void {
  diaryLocalHistoryService.setDiskJournalProbe(async (_vaultId, dateKey) =>
    readActiveLocalJournalDiskFile(dateKey)
  )

  ipcMain.handle('diary:get-history-settings', async () => {
    const reconciled = await reconcileDesktopHistoryMaxSnapshots()
    return {
      maxSnapshots: reconciled.maxSnapshots,
      cloudSyncStatus: reconciled.cloudSyncStatus
    }
  })

  ipcMain.handle('diary:set-history-settings', async (_, args: { maxSnapshots: number }) => {
    const normalized = normalizeDiaryHistoryMaxSnapshots(args?.maxSnapshots)
    const vaultId = resolveActiveVaultId()
    const [cloudRes, legacyVaultPaths] = await Promise.all([
      typeof syncCloudHistoryMaxVersions === 'function'
        ? syncCloudHistoryMaxVersions(normalized)
        : Promise.resolve({ status: 'skipped' as const }),
      collectAllKnownDesktopVaultPaths()
    ])
    const localRes = await diaryLocalHistoryService.setMaxSnapshots({
      maxSnapshots: normalized,
      vaultId,
      pruneAllVaults: true,
      legacyVaultPaths,
      pendingCloudSync: cloudRes.status === 'pending'
    })
    const cloudPrunedCount = cloudRes.status === 'synced' ? (cloudRes.prunedCount ?? 0) : 0
    return {
      maxSnapshots: localRes.maxSnapshots,
      prunedCount: localRes.prunedCount + cloudPrunedCount,
      localPrunedCount: localRes.prunedCount,
      cloudPrunedCount,
      cloudSyncStatus: cloudRes.status
    }
  })

  ipcMain.handle('diary:list-history', async (_, dateStr: string) => {
    const dateKey = String(dateStr || '').split('T')[0]!
    return await listMergedDiaryHistoryForDate(dateKey)
  })

  ipcMain.handle(
    'diary:preview-history',
    async (
      _,
      args: {
        dateStr: string
        versionId: string
        localVersionId?: string
        cloudVersionId?: string
      }
    ) => {
      const dateKey = String(args?.dateStr || '').split('T')[0]!
      const versionId = String(args?.versionId || '').trim()
      const localId = String(
        args?.localVersionId || (!parseCloudCompositeVersionId(versionId) ? versionId : '')
      ).trim()
      const cloudId = String(
        args?.cloudVersionId || (parseCloudCompositeVersionId(versionId) ? versionId : '')
      ).trim()
      if (!/^\d{4}-\d{2}-\d{2}$/.test(dateKey) || (!localId && !cloudId)) return null

      if (localId === CURRENT_SAVED_LOCAL_SNAPSHOT_ID) {
        const [savedDiary, activeDiskJournal] = await loadSavedDiaryAndDiskForDate(dateKey)
        const currentPreview = buildCurrentSavedPreview(
          dateKey,
          versionId || CURRENT_SAVED_LOCAL_SNAPSHOT_ID,
          savedDiary,
          activeDiskJournal
        )
        if (currentPreview) {
          return {
            id: currentPreview.id,
            source: 'local' as const,
            createdAt: currentPreview.createdAt,
            editorContent: currentPreview.editorContent,
            charCount: currentPreview.charCount,
            weather: currentPreview.weather,
            mood: currentPreview.mood,
            isFavorite: currentPreview.isFavorite
          }
        }
      }

      if (localId && localId !== CURRENT_SAVED_LOCAL_SNAPSHOT_ID) {
        const vaultId = resolveActiveVaultId()
        const legacyVaultPath = await pathService.getActiveVaultPath().catch(() => null)
        const localPreview = await diaryLocalHistoryService.getSnapshotPreview({
          vaultId,
          dateStr: dateKey,
          id: localId,
          legacyVaultPath
        })
        if (localPreview) {
          return {
            id: versionId || localPreview.id,
            source: 'local' as const,
            createdAt: localPreview.createdAt,
            editorContent: localPreview.editorContent,
            charCount: localPreview.charCount,
            weather: localPreview.weather,
            mood: localPreview.mood,
            isFavorite: localPreview.isFavorite
          }
        }
      }

      const cloudTarget = cloudId ? parseCloudCompositeVersionId(cloudId) : null
      if (cloudTarget) {
        const preview = await previewCloudFileVersionContent({
          versionId: cloudTarget.versionId,
          dateStr: dateKey
        })
        if (preview.rawMarkdown && preview.createdAt) {
          await diaryLocalHistoryService
            .cacheCloudSnapshots({
              vaultId: resolveActiveVaultId(),
              dateStr: dateKey,
              items: [
                {
                  rawMarkdown: preview.rawMarkdown,
                  createdAt: preview.createdAt
                }
              ]
            })
            .catch(() => 0)
        }
        return {
          id: versionId || cloudId,
          source: 'cloud' as const,
          createdAt: new Date().toISOString(),
          editorContent: preview.editorContent,
          charCount: preview.charCount,
          weather: preview.weather,
          mood: preview.mood,
          isFavorite: preview.isFavorite
        }
      }

      return null
    }
  )

  ipcMain.handle(
    'diary:restore-history',
    async (
      event,
      args: {
        dateStr: string
        versionId: string
        localVersionId?: string
        cloudVersionId?: string
        currentDraft?: DiaryHistoryDraftInput
      }
    ) => {
      const dateKey = String(args?.dateStr || '').split('T')[0]!
      const versionId = String(args?.versionId || '').trim()
      const localId = String(
        args?.localVersionId || (!parseCloudCompositeVersionId(versionId) ? versionId : '')
      ).trim()
      const cloudId = String(
        args?.cloudVersionId || (parseCloudCompositeVersionId(versionId) ? versionId : '')
      ).trim()
      if (!/^\d{4}-\d{2}-\d{2}$/.test(dateKey) || (!localId && !cloudId)) {
        throw new Error(
          i18n.t('diary.history_err_invalid_restore_params', '无效的历史版本恢复参数')
        )
      }

      const vaultId = resolveActiveVaultId()
      const manager = getDiaryManager()
      const parsedDate = parseDateStr(dateKey)
      const existing = await manager.findByDate(parsedDate).catch(() => null)

      if (existing?.content) {
        await diaryLocalHistoryService
          .captureSnapshot({
            vaultId,
            dateStr: dateKey,
            content: existing.content,
            tags: existing.tags,
            weather: existing.weather,
            mood: existing.mood,
            isFavorite: existing.isFavorite,
            reason: 'before-restore'
          })
          .catch(() => null)
      }

      if (args.currentDraft?.content && /\S/.test(args.currentDraft.content)) {
        const parsedDraft = parseDiaryEditorContent(args.currentDraft.content)
        await diaryLocalHistoryService
          .captureSnapshot({
            vaultId,
            dateStr: dateKey,
            content: parsedDraft.body,
            tags: parsedDraft.tags,
            weather: args.currentDraft.weather ?? existing?.weather,
            mood: args.currentDraft.mood ?? existing?.mood,
            isFavorite: args.currentDraft.isFavorite ?? existing?.isFavorite,
            reason: 'before-restore'
          })
          .catch(() => null)
      }

      if (localId) {
        let snap: DiaryLocalHistoryPreview | null = null
        if (localId === CURRENT_SAVED_LOCAL_SNAPSHOT_ID) {
          const activeDiskJournal = await readActiveLocalJournalDiskFile(dateKey).catch(() => null)
          snap = buildCurrentSavedPreview(
            dateKey,
            versionId || CURRENT_SAVED_LOCAL_SNAPSHOT_ID,
            existing,
            activeDiskJournal
          )
        } else {
          const legacyVaultPath = await pathService.getActiveVaultPath().catch(() => null)
          snap = await diaryLocalHistoryService.getSnapshotPreview({
            vaultId,
            dateStr: dateKey,
            id: localId,
            legacyVaultPath
          })
        }
        if (snap) {
          const saved = await manager.save(existing?.id ?? null, {
            date: parsedDate,
            content: snap.bodyContent,
            tags: snap.tags.length > 0 ? snap.tags.join(',') : undefined,
            weather: snap.weather ?? existing?.weather ?? '',
            mood: snap.mood ?? existing?.mood ?? '',
            isFavorite: snap.isFavorite ?? existing?.isFavorite ?? false,
            mediaPaths: existing?.mediaPaths ?? []
          })
          const restored = (await manager.findByDate(parsedDate).catch(() => null)) ?? saved
          if (restored?.content) {
            await diaryLocalHistoryService
              .captureSnapshot({
                vaultId,
                dateStr: dateKey,
                content: restored.content,
                tags: restored.tags,
                weather: restored.weather,
                mood: restored.mood,
                isFavorite: restored.isFavorite,
                reason: 'save'
              })
              .catch(() => null)
          }
          emitDiaryRestoredSyncEvent(event.sender, restored)
          return restored
        }
        if (!cloudId) {
          throw new Error(
            i18n.t('diary.history_err_snapshot_not_found', '未找到对应的本地历史版本快照')
          )
        }
      }

      const cloudTarget = cloudId ? parseCloudCompositeVersionId(cloudId) : null
      if (!cloudTarget) {
        throw new Error(
          i18n.t('diary.history_err_snapshot_not_found', '未找到对应的本地历史版本快照')
        )
      }

      await restoreCloudFileVersionToLocal({
        relPath: cloudTarget.relPath,
        versionId: cloudTarget.versionId
      })
      const restored =
        typeof manager.reloadByDateFromDisk === 'function'
          ? await manager.reloadByDateFromDisk(parsedDate)
          : await manager.findByDate(parsedDate)
      if (restored?.content) {
        await diaryLocalHistoryService
          .captureSnapshot({
            vaultId,
            dateStr: formatLocalDate(restored.date),
            content: restored.content,
            tags: restored.tags,
            weather: restored.weather,
            mood: restored.mood,
            isFavorite: restored.isFavorite,
            reason: 'save'
          })
          .catch(() => null)
      }
      emitDiaryRestoredSyncEvent(event.sender, restored)
      return restored
    }
  )

  ipcMain.handle('diary:delete-history', async (_, args: DeleteHistoryArgs) => {
    return await executeDeleteHistoryVersion(args, listMergedDiaryHistoryForDate)
  })

  ipcMain.handle(
    'diary:batch-delete-history',
    async (_, args: { dateStr: string; items: BatchDeleteHistoryItemArg[] }) => {
      return await executeBatchDeleteHistoryVersions(args, listMergedDiaryHistoryForDate)
    }
  )

  ipcMain.handle('diary:clear-local-history', async (_, dateStr: string) => {
    const dateKey = String(dateStr || '').split('T')[0]!
    if (!/^\d{4}-\d{2}-\d{2}$/.test(dateKey)) return { clearedCount: 0 }
    const vaultId = resolveActiveVaultId()
    const legacyVaultPath = await pathService.getActiveVaultPath().catch(() => null)
    const clearedCount = await diaryLocalHistoryService.clearSnapshots({
      vaultId,
      dateStr: dateKey,
      legacyVaultPath
    })
    return { clearedCount }
  })
}
