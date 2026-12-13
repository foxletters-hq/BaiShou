import type { IFileSystem } from '@baishou/core-mobile'
import {
  DiaryHistoryLatestProtectedError,
  i18n,
  isCloudHeadCompositeOrVersionId,
  isDiaryHistoryVersionProtected,
  mergeDiaryHistoryVersions,
  type BaiShouCloudFileVersionItemDto,
  type BaiShouCloudPruneVersionsInput,
  type DiaryHistoryCloudMergeCandidate,
  type DiaryHistoryLocalMergeCandidate
} from '@baishou/shared'
import type { DiaryHistoryPreviewResult, DiaryHistoryVersionItem } from '@baishou/ui/native'
import {
  parseCloudCompositeVersionId,
  previewCloudSnapshotReadOnly
} from './diary-cloud-history-preview.util'
import {
  cacheMobileCloudSnapshots,
  CURRENT_SAVED_STATE_SNAPSHOT_ID,
  getMobileDiarySnapshotPreview,
  type MobileDiaryLocalHistoryListItem,
  type SavedDiaryFallbackInput
} from './diary-local-history.util'
import { deleteMobileDiaryLocalSnapshot } from './diary-local-history-manage.util'

export function resolveMobileHistoryTargets(version: DiaryHistoryVersionItem): {
  localVersionId: string | null
  cloudCompositeId: string | null
  cloudTarget: { relPath: string; versionId: string } | null
} {
  const localVersionId =
    version.localVersionId ?? (!version.id.startsWith('cloud:') ? version.id : null)
  const cloudCompositeId =
    version.cloudVersionId ?? (version.id.startsWith('cloud:') ? version.id : null)
  const cloudTarget = cloudCompositeId ? parseCloudCompositeVersionId(cloudCompositeId) : null
  return { localVersionId, cloudCompositeId, cloudTarget }
}

export function buildMobileMergedDiaryHistoryTimeline(params: {
  localItems: readonly MobileDiaryLocalHistoryListItem[]
  cloudVersions?: readonly BaiShouCloudFileVersionItemDto[]
  relPath?: string
}): DiaryHistoryVersionItem[] {
  const localCandidates: DiaryHistoryLocalMergeCandidate[] = params.localItems.map((item) => ({
    id: item.id,
    createdAt: item.createdAt,
    sizeBytes: item.sizeBytes,
    charCount: item.charCount,
    summaryLabel: item.summaryLabel,
    reason: item.reason,
    plainHashes: item.plainHashes,
    diskPlainHash: item.diskPlainHash,
    timestampMs: item.timestampMs,
    ...(item.isCurrentDisk ? { isCurrentDisk: true } : {})
  }))

  const cloudCandidates: DiaryHistoryCloudMergeCandidate[] = []
  if (params.cloudVersions && params.relPath) {
    const seenIds = new Set<string>()
    for (const v of params.cloudVersions) {
      if (seenIds.has(v.versionId)) continue
      seenIds.add(v.versionId)
      const createdAt =
        typeof v.clientMtimeMs === 'number' && Number.isFinite(v.clientMtimeMs)
          ? new Date(v.clientMtimeMs).toISOString()
          : v.createdAt
      const isCloudHead = isCloudHeadCompositeOrVersionId(v.versionId)
      const summaryParts = [`r${v.revision}`]
      if (v.modifiedByDevice) summaryParts.push(v.modifiedByDevice.slice(0, 16))
      cloudCandidates.push({
        id: `cloud:${encodeURIComponent(params.relPath)}::${v.versionId}`,
        createdAt,
        sizeBytes: v.sizeBytes,
        summaryLabel: summaryParts.join(' · '),
        plainHash: v.clientContentHash ?? null,
        clientMtimeMs: v.clientMtimeMs ?? null,
        isCloudHead,
        revision: v.revision
      })
    }
  }

  const merged = mergeDiaryHistoryVersions(localCandidates, cloudCandidates)

  return merged.map((item, idx) => ({
    id: item.id,
    source: item.source,
    sources: item.sources,
    ...(item.localVersionId ? { localVersionId: item.localVersionId } : {}),
    ...(item.cloudVersionId ? { cloudVersionId: item.cloudVersionId } : {}),
    createdAt: item.createdAt,
    sizeBytes: item.sizeBytes,
    ...(item.charCount !== undefined ? { charCount: item.charCount } : {}),
    ...(item.summaryLabel ? { summaryLabel: item.summaryLabel } : {}),
    isLatest: idx === 0,
    ...(item.isCloudHead ? { isCloudHead: true, isProtectedHead: true } : {})
  }))
}

export async function previewMobileHistoryVersionItem(params: {
  version: DiaryHistoryVersionItem
  dateKey: string
  fileSystem: IFileSystem
  baseDir: string
  vaultKey: string
  syncRoot: string | null
  journalFilePath?: string | null
  savedDiary?: SavedDiaryFallbackInput | null
  maxSnapshots?: number
  previewCloudFn?: typeof previewCloudSnapshotReadOnly
}): Promise<DiaryHistoryPreviewResult | null> {
  const { localVersionId, cloudTarget } = resolveMobileHistoryTargets(params.version)

  if (localVersionId) {
    const localPreview = await getMobileDiarySnapshotPreview({
      fileSystem: params.fileSystem,
      baseDir: params.baseDir,
      vaultKey: params.vaultKey,
      dateStr: params.dateKey,
      id: localVersionId,
      syncRoot: params.syncRoot,
      journalFilePath: params.journalFilePath,
      savedDiary: params.savedDiary
    })
    if (localPreview) {
      return {
        id: params.version.id,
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

  if (cloudTarget) {
    const hasValidDateKey = /^\d{4}-\d{2}-\d{2}$/.test(params.dateKey)
    const previewFn = params.previewCloudFn ?? previewCloudSnapshotReadOnly
    const cloudPreview = await previewFn({
      relPath: cloudTarget.relPath,
      versionId: cloudTarget.versionId,
      dateKey: hasValidDateKey ? params.dateKey : '1970-01-01'
    })
    if (cloudPreview.rawMarkdown && /^\d{4}-\d{2}-\d{2}$/.test(params.dateKey)) {
      await cacheMobileCloudSnapshots({
        fileSystem: params.fileSystem,
        baseDir: params.baseDir,
        vaultKey: params.vaultKey,
        dateStr: params.dateKey,
        maxSnapshots: params.maxSnapshots,
        items: [
          {
            rawMarkdown: cloudPreview.rawMarkdown,
            createdAt: cloudPreview.createdAt ?? params.version.createdAt
          }
        ]
      }).catch(() => 0)
    }
    return {
      id: params.version.id,
      source: 'cloud',
      createdAt: params.version.createdAt,
      editorContent: cloudPreview.editorContent,
      charCount: cloudPreview.charCount,
      weather: cloudPreview.weather,
      mood: cloudPreview.mood,
      isFavorite: cloudPreview.isFavorite
    }
  }

  return null
}

export async function deleteMobileHistoryVersionItem(params: {
  version: DiaryHistoryVersionItem
  dateKey: string
  fileSystem: IFileSystem
  baseDir: string
  vaultKey: string
  syncRoot: string | null
  pruneCloudFn: (input: BaiShouCloudPruneVersionsInput) => Promise<unknown>
  loadCurrentTimeline?: () => Promise<readonly DiaryHistoryVersionItem[]>
}): Promise<void> {
  const { version } = params
  if (
    version.isLatest ||
    version.id === CURRENT_SAVED_STATE_SNAPSHOT_ID ||
    version.localVersionId === CURRENT_SAVED_STATE_SNAPSHOT_ID
  ) {
    throw new DiaryHistoryLatestProtectedError(
      i18n.t('diary.history_err_latest_protected', '当前最新版本不可直接删除')
    )
  }

  const { localVersionId, cloudCompositeId, cloudTarget } = resolveMobileHistoryTargets(version)
  const hasCloud = Boolean(cloudCompositeId || version.source === 'cloud')

  if (
    version.isCloudHead ||
    version.isProtectedHead ||
    (cloudTarget && isCloudHeadCompositeOrVersionId(cloudTarget.versionId)) ||
    (hasCloud && !cloudTarget) ||
    isDiaryHistoryVersionProtected(version)
  ) {
    throw new Error(
      i18n.t('diary.history_cloud_head_protected', '当前云端在线主文件不可作为历史快照删除')
    )
  }

  if (version.isLatest === undefined && params.loadCurrentTimeline) {
    const currentTimeline = await params.loadCurrentTimeline()
    const headItem = currentTimeline[0]
    if (
      headItem &&
      (headItem.id === version.id ||
        (localVersionId && headItem.localVersionId === localVersionId) ||
        (cloudCompositeId && headItem.cloudVersionId === cloudCompositeId))
    ) {
      throw new DiaryHistoryLatestProtectedError(
        i18n.t('diary.history_err_latest_protected', '当前最新版本不可直接删除')
      )
    }
  }

  if (cloudTarget) {
    await params.pruneCloudFn({
      versionId: cloudTarget.versionId,
      filePath: cloudTarget.relPath
    })
  }

  if (localVersionId) {
    await deleteMobileDiaryLocalSnapshot({
      fileSystem: params.fileSystem,
      baseDir: params.baseDir,
      vaultKey: params.vaultKey,
      dateStr: params.dateKey,
      id: localVersionId,
      syncRoot: params.syncRoot
    })
  }
}

function isMatchingTimelineEntry(
  candidate: DiaryHistoryVersionItem,
  target: DiaryHistoryVersionItem
): boolean {
  const targetTargets = resolveMobileHistoryTargets(target)
  const candidateTargets = resolveMobileHistoryTargets(candidate)
  if (candidate.id === target.id) return true
  if (
    targetTargets.localVersionId &&
    candidateTargets.localVersionId === targetTargets.localVersionId
  ) {
    return true
  }
  if (
    targetTargets.cloudCompositeId &&
    candidateTargets.cloudCompositeId === targetTargets.cloudCompositeId
  ) {
    return true
  }
  return false
}

export async function deleteMobileHistoryVersionItems(params: {
  versions: readonly DiaryHistoryVersionItem[]
  dateKey: string
  fileSystem: IFileSystem
  baseDir: string
  vaultKey: string
  syncRoot: string | null
  pruneCloudFn: (input: BaiShouCloudPruneVersionsInput) => Promise<unknown>
  loadCurrentTimeline?: () => Promise<readonly DiaryHistoryVersionItem[]>
}): Promise<{ deletedCount: number; skippedProtectedCount: number }> {
  const uniqueVersions: DiaryHistoryVersionItem[] = []
  const seenIds = new Set<string>()
  for (const version of params.versions) {
    if (seenIds.has(version.id)) continue
    seenIds.add(version.id)
    uniqueVersions.push(version)
  }

  if (uniqueVersions.length === 0) {
    return { deletedCount: 0, skippedProtectedCount: 0 }
  }

  const currentTimeline = params.loadCurrentTimeline ? await params.loadCurrentTimeline() : null
  let deletedCount = 0
  let skippedProtectedCount = 0

  for (const version of uniqueVersions) {
    const { localVersionId, cloudCompositeId, cloudTarget } = resolveMobileHistoryTargets(version)
    const hasCloud = Boolean(cloudCompositeId || version.source === 'cloud')
    const timelineIdx = currentTimeline
      ? currentTimeline.findIndex((entry) => isMatchingTimelineEntry(entry, version))
      : -1
    const matchedEntry = timelineIdx >= 0 && currentTimeline ? currentTimeline[timelineIdx] : null

    const isProtected =
      Boolean(version.isLatest) ||
      version.id === CURRENT_SAVED_STATE_SNAPSHOT_ID ||
      version.localVersionId === CURRENT_SAVED_STATE_SNAPSHOT_ID ||
      Boolean(version.isCloudHead) ||
      Boolean(version.isProtectedHead) ||
      (cloudTarget ? isCloudHeadCompositeOrVersionId(cloudTarget.versionId) : false) ||
      (hasCloud && !cloudTarget) ||
      isDiaryHistoryVersionProtected(version) ||
      timelineIdx === 0 ||
      (matchedEntry ? isDiaryHistoryVersionProtected(matchedEntry) : false)

    if (isProtected) {
      skippedProtectedCount += 1
      continue
    }

    if (cloudTarget) {
      await params.pruneCloudFn({
        versionId: cloudTarget.versionId,
        filePath: cloudTarget.relPath
      })
    }

    if (localVersionId) {
      await deleteMobileDiaryLocalSnapshot({
        fileSystem: params.fileSystem,
        baseDir: params.baseDir,
        vaultKey: params.vaultKey,
        dateStr: params.dateKey,
        id: localVersionId,
        syncRoot: params.syncRoot
      })
    }

    deletedCount += 1
  }

  return { deletedCount, skippedProtectedCount }
}
