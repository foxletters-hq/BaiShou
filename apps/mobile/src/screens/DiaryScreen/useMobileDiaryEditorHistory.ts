import { useCallback, useEffect, useState } from 'react'
import AsyncStorage from '@react-native-async-storage/async-storage'
import { resolveJournalFilePath } from '@baishou/core-mobile'
import {
  buildDiaryListSavedPatch,
  DEFAULT_DIARY_HISTORY_MAX_SNAPSHOTS,
  formatLocalDate,
  logger,
  parseCloudHeadVersionId,
  parseDateStr,
  parseDiaryEditorContent,
  type BaiShouCloudFileVersionItemDto
} from '@baishou/shared'
import { notifyDiaryListAfterSave } from '@baishou/shared/cache'
import type { DiaryHistoryPreviewResult, DiaryHistoryVersionItem } from '@baishou/ui/native'
import type { BaishouContextValue } from '../../providers/BaishouProvider'
import {
  emitMobileCloudAutoSyncTrigger,
  mobileBaiShouCloudSessionStore
} from '../../services/mobile-baishou-cloud-session.store'
import {
  listMobileCloudFileVersionsByRelPath,
  pruneMobileCloudFileVersion,
  restoreMobileCloudFileVersionToLocal,
  syncMobileCloudHistoryMaxVersions,
  type MobileCloudHistoryRetentionSyncStatus
} from '../../services/mobile-baishou-cloud-versions.service'
import {
  downloadMobileCloudVersionsForLocalCache,
  resolveVaultHistoryContext
} from './diary-cloud-history-preview.util'
import { reconcileMobileHistoryMaxSnapshots } from './diary-history-retention-reconcile.util'
import {
  buildMobileMergedDiaryHistoryTimeline,
  deleteMobileHistoryVersionItem,
  deleteMobileHistoryVersionItems,
  previewMobileHistoryVersionItem,
  resolveMobileHistoryTargets
} from './diary-history-timeline.util'
import {
  cacheMobileCloudSnapshots,
  captureMobileDiarySnapshot,
  joinDiaryHistoryPosixPath,
  listMobileDiarySnapshots,
  type MobileLocalSnapshotReason
} from './diary-local-history.util'
import {
  pruneMobileVaultSnapshotsToLimit,
  readDiaryHistoryMaxSnapshotsPreference,
  writeDiaryHistoryMaxSnapshotsPreference,
  writeDiaryHistoryPendingCloudSync
} from './diary-local-history-manage.util'

export interface RestoredDiaryPayload {
  id?: number | null
  date: Date
  content: string
  tags?: string | string[] | null
  tagColors?: string | Record<string, number> | null
  weather?: string | null
  mood?: string | null
  isFavorite?: boolean
}

async function resolveMobileDiaryJournalTarget(
  services: NonNullable<BaishouContextValue['services']>,
  ctx: Awaited<ReturnType<typeof resolveVaultHistoryContext>>,
  dateKey: string
) {
  const year = dateKey.slice(0, 4)
  const month = dateKey.slice(5, 7)
  const defaultRelPath = `${ctx.vaultDirName}/Journals/${year}/${month}/${dateKey}.md`
  const fallbackJournalPath = ctx.syncRoot
    ? joinDiaryHistoryPosixPath(ctx.syncRoot, defaultRelPath)
    : null

  const [savedDiary, journalsBase] = await Promise.all([
    services.diaryService.findByDate(parseDateStr(dateKey)).catch(() => null),
    services.pathService.getJournalsBaseDirectory().catch(() => '')
  ])

  const resolvedDiskPath = journalsBase
    ? await resolveJournalFilePath(services.fileSystem, journalsBase, dateKey).catch(() => null)
    : null
  const journalFilePath = resolvedDiskPath ?? fallbackJournalPath

  let relPath = defaultRelPath
  if (ctx.syncRoot && journalFilePath) {
    const normRoot = ctx.syncRoot.replace(/\\/g, '/').replace(/\/+$/, '')
    const normFile = journalFilePath.replace(/\\/g, '/')
    if (normFile.startsWith(`${normRoot}/`)) {
      relPath = normFile.slice(normRoot.length + 1)
    }
  }

  return { relPath, journalFilePath, savedDiary }
}

export function useMobileDiaryEditorHistory(options: {
  services: BaishouContextValue['services']
  getCurrentDraft: () => {
    content: string
    weather: string
    mood: string
    isFavorite: boolean
  }
  onRestoredDiary: (
    restored: RestoredDiaryPayload | null,
    fallbackPreview: DiaryHistoryPreviewResult,
    date: Date
  ) => void
}) {
  const { services, getCurrentDraft, onRestoredDiary } = options
  const [historyMaxSnapshots, setHistoryMaxSnapshots] = useState<number>(
    DEFAULT_DIARY_HISTORY_MAX_SNAPSHOTS
  )

  useEffect(() => {
    let cancelled = false
    void readDiaryHistoryMaxSnapshotsPreference(AsyncStorage).then((val) => {
      if (!cancelled) setHistoryMaxSnapshots(val)
    })
    return () => {
      cancelled = true
    }
  }, [])

  const captureSnapshot = useCallback(
    async (params: {
      date: Date
      content: string
      tags?: string[] | string | null
      weather?: string | null
      mood?: string | null
      isFavorite?: boolean | null
      reason: MobileLocalSnapshotReason
    }) => {
      if (!services) return
      try {
        const [ctx, maxSnapshots] = await Promise.all([
          resolveVaultHistoryContext(services),
          readDiaryHistoryMaxSnapshotsPreference(AsyncStorage)
        ])
        setHistoryMaxSnapshots(maxSnapshots)
        const dateKey = formatLocalDate(params.date)
        const { journalFilePath } = await resolveMobileDiaryJournalTarget(services, ctx, dateKey)
        await captureMobileDiarySnapshot({
          fileSystem: services.fileSystem,
          baseDir: ctx.baseDir,
          vaultKey: ctx.vaultKey,
          dateStr: dateKey,
          content: params.content,
          tags: params.tags,
          weather: params.weather,
          mood: params.mood,
          isFavorite: params.isFavorite,
          reason: params.reason,
          maxSnapshots,
          journalFilePath
        })
      } catch (err) {
        logger.debug('[MobileDiaryHistory] skip snapshot capture', { error: err })
      }
    },
    [services]
  )

  const handleChangeHistoryMaxSnapshots = useCallback(
    async (
      nextMax: number
    ): Promise<{
      maxSnapshots: number
      cloudSyncStatus: MobileCloudHistoryRetentionSyncStatus
    }> => {
      const normalized = await writeDiaryHistoryMaxSnapshotsPreference(AsyncStorage, nextMax)
      setHistoryMaxSnapshots(normalized)
      const cloudRes = await syncMobileCloudHistoryMaxVersions(normalized)
      await writeDiaryHistoryPendingCloudSync(AsyncStorage, cloudRes.status === 'pending')
      if (services) {
        const ctx = await resolveVaultHistoryContext(services)
        await pruneMobileVaultSnapshotsToLimit({
          fileSystem: services.fileSystem,
          baseDir: ctx.baseDir,
          vaultKey: ctx.vaultKey,
          pruneAllVaults: true,
          syncRoot: ctx.syncRoot,
          maxSnapshots: normalized
        })
      }
      return { maxSnapshots: normalized, cloudSyncStatus: cloudRes.status }
    },
    [services]
  )

  const handleLoadHistoryVersions = useCallback(
    async (date: Date): Promise<DiaryHistoryVersionItem[]> => {
      if (!services) return []
      const dateKey = formatLocalDate(date)
      const [ctx, latestMax] = await Promise.all([
        resolveVaultHistoryContext(services),
        reconcileMobileHistoryMaxSnapshots(services)
      ])
      setHistoryMaxSnapshots(latestMax)

      const { relPath, journalFilePath, savedDiary } = await resolveMobileDiaryJournalTarget(
        services,
        ctx,
        dateKey
      )

      let localItems = await listMobileDiarySnapshots({
        fileSystem: services.fileSystem,
        baseDir: ctx.baseDir,
        vaultKey: ctx.vaultKey,
        dateStr: dateKey,
        syncRoot: ctx.syncRoot,
        journalFilePath,
        savedDiary,
        maxSnapshots: latestMax
      })

      let cloudVersions: BaiShouCloudFileVersionItemDto[] = []
      await mobileBaiShouCloudSessionStore.ensureLoaded()
      const session = mobileBaiShouCloudSessionStore.peekCached()
      const syncReady = Boolean(session.accessToken && session.dekHex.length === 64)
      if (syncReady) {
        try {
          cloudVersions = await listMobileCloudFileVersionsByRelPath(relPath)
        } catch (err) {
          logger.debug('[MobileDiaryHistory] cloud versions lookup skipped', { error: err })
        }
      }

      const preliminaryTimeline = buildMobileMergedDiaryHistoryTimeline({
        localItems,
        cloudVersions,
        relPath
      })

      if (syncReady && cloudVersions.length > 0) {
        const cloudVersionByCompositeId = new Map(
          cloudVersions.map((v) => [`cloud:${encodeURIComponent(relPath)}::${v.versionId}`, v])
        )
        const uncachedTargets = preliminaryTimeline
          .slice(0, latestMax)
          .filter((item) => item.source === 'cloud' && item.cloudVersionId)
          .map((item) => cloudVersionByCompositeId.get(item.cloudVersionId!))
          .filter((v): v is BaiShouCloudFileVersionItemDto => Boolean(v))

        if (uncachedTargets.length > 0) {
          const downloaded = await downloadMobileCloudVersionsForLocalCache(
            uncachedTargets.map((v) => ({
              relPath,
              versionId: v.versionId,
              createdAt:
                typeof v.clientMtimeMs === 'number' && Number.isFinite(v.clientMtimeMs)
                  ? new Date(v.clientMtimeMs).toISOString()
                  : v.createdAt,
              clientMtimeMs: v.clientMtimeMs ?? null,
              plainHash: v.clientContentHash ?? null
            }))
          ).catch(() => [])
          if (downloaded.length > 0) {
            const cachedCount = await cacheMobileCloudSnapshots({
              fileSystem: services.fileSystem,
              baseDir: ctx.baseDir,
              vaultKey: ctx.vaultKey,
              dateStr: dateKey,
              maxSnapshots: latestMax,
              items: downloaded
            }).catch(() => 0)
            if (cachedCount > 0) {
              localItems = await listMobileDiarySnapshots({
                fileSystem: services.fileSystem,
                baseDir: ctx.baseDir,
                vaultKey: ctx.vaultKey,
                dateStr: dateKey,
                syncRoot: ctx.syncRoot,
                journalFilePath,
                savedDiary,
                maxSnapshots: latestMax
              })
              return buildMobileMergedDiaryHistoryTimeline({
                localItems,
                cloudVersions,
                relPath
              })
            }
          }
        }
      }

      return preliminaryTimeline
    },
    [services]
  )

  const handlePreviewHistoryVersion = useCallback(
    async (
      version: DiaryHistoryVersionItem,
      date: Date
    ): Promise<DiaryHistoryPreviewResult | null> => {
      if (!services) return null
      const dateKey = formatLocalDate(date)
      const [ctx, maxSnapshots] = await Promise.all([
        resolveVaultHistoryContext(services),
        readDiaryHistoryMaxSnapshotsPreference(AsyncStorage)
      ])
      const { journalFilePath, savedDiary } = await resolveMobileDiaryJournalTarget(
        services,
        ctx,
        dateKey
      )
      return previewMobileHistoryVersionItem({
        version,
        dateKey,
        fileSystem: services.fileSystem,
        baseDir: ctx.baseDir,
        vaultKey: ctx.vaultKey,
        syncRoot: ctx.syncRoot,
        journalFilePath,
        savedDiary,
        maxSnapshots
      })
    },
    [services]
  )

  const handleRestoreHistoryVersion = useCallback(
    async (
      version: DiaryHistoryVersionItem,
      preview: DiaryHistoryPreviewResult,
      date: Date
    ): Promise<void> => {
      if (!services) return
      const dateKey = formatLocalDate(date)
      const parsedDate = parseDateStr(dateKey)
      const [ctx, maxSnapshots] = await Promise.all([
        resolveVaultHistoryContext(services),
        readDiaryHistoryMaxSnapshotsPreference(AsyncStorage)
      ])
      const { journalFilePath, savedDiary: existing } = await resolveMobileDiaryJournalTarget(
        services,
        ctx,
        dateKey
      )

      if (existing?.content) {
        await captureMobileDiarySnapshot({
          fileSystem: services.fileSystem,
          baseDir: ctx.baseDir,
          vaultKey: ctx.vaultKey,
          dateStr: dateKey,
          content: existing.content,
          tags: existing.tags,
          weather: existing.weather,
          mood: existing.mood,
          isFavorite: existing.isFavorite,
          reason: 'before-restore',
          maxSnapshots,
          journalFilePath
        }).catch(() => null)
      }

      const draft = getCurrentDraft()
      if (draft.content && /\S/.test(draft.content)) {
        const parsedDraft = parseDiaryEditorContent(draft.content)
        await captureMobileDiarySnapshot({
          fileSystem: services.fileSystem,
          baseDir: ctx.baseDir,
          vaultKey: ctx.vaultKey,
          dateStr: dateKey,
          content: parsedDraft.body,
          tags: parsedDraft.tags,
          weather: draft.weather || existing?.weather,
          mood: draft.mood || existing?.mood,
          isFavorite: draft.isFavorite,
          reason: 'before-restore',
          maxSnapshots,
          journalFilePath
        }).catch(() => null)
      }

      const { localVersionId, cloudTarget } = resolveMobileHistoryTargets(version)
      if (!localVersionId && cloudTarget) {
        await restoreMobileCloudFileVersionToLocal({
          relPath: cloudTarget.relPath,
          versionId: cloudTarget.versionId,
          pathService: services.pathService,
          fileSystem: services.fileSystem,
          incrementalSyncService: services.incrementalSyncService,
          resyncVaults: () => services.bootstrapper.resyncFromDisk()
        })
        if (!parseCloudHeadVersionId(cloudTarget.versionId)) {
          emitMobileCloudAutoSyncTrigger('diary-saved')
        }
        const reloadedFromDisk =
          typeof services.diaryService.reloadByDateFromDisk === 'function'
            ? await services.diaryService.reloadByDateFromDisk(parsedDate).catch(() => null)
            : null
        const restoredTarget = await resolveMobileDiaryJournalTarget(services, ctx, dateKey)
        const restored = reloadedFromDisk ?? restoredTarget.savedDiary
        if (restored) {
          const patch = buildDiaryListSavedPatch(restored)
          if (patch) notifyDiaryListAfterSave(patch)
          await captureMobileDiarySnapshot({
            fileSystem: services.fileSystem,
            baseDir: ctx.baseDir,
            vaultKey: ctx.vaultKey,
            dateStr: dateKey,
            content: restored.content,
            tags: restored.tags,
            weather: restored.weather,
            mood: restored.mood,
            isFavorite: restored.isFavorite,
            reason: 'save',
            maxSnapshots,
            journalFilePath: restoredTarget.journalFilePath
          }).catch(() => null)
        }
        onRestoredDiary(restored, preview, parsedDate)
        return
      }

      const parsedPreview = parseDiaryEditorContent(preview.editorContent)
      const saved = await services.diaryService.save(existing?.id ?? null, {
        date: parsedDate,
        content: parsedPreview.body,
        tags: parsedPreview.tags.length > 0 ? parsedPreview.tags.join(',') : undefined,
        weather: preview.weather || undefined,
        mood: preview.mood || undefined,
        isFavorite: Boolean(preview.isFavorite),
        mediaPaths: existing?.mediaPaths ?? []
      })
      const patch = buildDiaryListSavedPatch(saved)
      if (patch) notifyDiaryListAfterSave(patch)
      emitMobileCloudAutoSyncTrigger('diary-saved')

      const savedTarget = await resolveMobileDiaryJournalTarget(services, ctx, dateKey)
      const restoredEntry = savedTarget.savedDiary ?? saved
      await captureMobileDiarySnapshot({
        fileSystem: services.fileSystem,
        baseDir: ctx.baseDir,
        vaultKey: ctx.vaultKey,
        dateStr: dateKey,
        content: restoredEntry.content,
        tags: restoredEntry.tags,
        weather: restoredEntry.weather,
        mood: restoredEntry.mood,
        isFavorite: restoredEntry.isFavorite,
        reason: 'save',
        maxSnapshots,
        journalFilePath: savedTarget.journalFilePath
      }).catch(() => null)

      onRestoredDiary(restoredEntry, preview, parsedDate)
    },
    [getCurrentDraft, onRestoredDiary, services]
  )

  const handleDeleteHistoryVersion = useCallback(
    async (version: DiaryHistoryVersionItem, date: Date): Promise<void> => {
      if (!services) return
      const dateKey = formatLocalDate(date)
      const ctx = await resolveVaultHistoryContext(services)
      await deleteMobileHistoryVersionItem({
        version,
        dateKey,
        fileSystem: services.fileSystem,
        baseDir: ctx.baseDir,
        vaultKey: ctx.vaultKey,
        syncRoot: ctx.syncRoot,
        pruneCloudFn: pruneMobileCloudFileVersion,
        loadCurrentTimeline: () => handleLoadHistoryVersions(date)
      })
    },
    [handleLoadHistoryVersions, services]
  )

  const handleDeleteHistoryVersions = useCallback(
    async (versions: DiaryHistoryVersionItem[], date: Date): Promise<void> => {
      if (!services || versions.length === 0) return
      const dateKey = formatLocalDate(date)
      const ctx = await resolveVaultHistoryContext(services)
      await deleteMobileHistoryVersionItems({
        versions,
        dateKey,
        fileSystem: services.fileSystem,
        baseDir: ctx.baseDir,
        vaultKey: ctx.vaultKey,
        syncRoot: ctx.syncRoot,
        pruneCloudFn: pruneMobileCloudFileVersion,
        loadCurrentTimeline: () => handleLoadHistoryVersions(date)
      })
    },
    [handleLoadHistoryVersions, services]
  )

  return {
    historyMaxSnapshots,
    captureSnapshot,
    handleChangeHistoryMaxSnapshots,
    handleLoadHistoryVersions,
    handlePreviewHistoryVersion,
    handleRestoreHistoryVersion,
    handleDeleteHistoryVersion,
    handleDeleteHistoryVersions
  }
}
