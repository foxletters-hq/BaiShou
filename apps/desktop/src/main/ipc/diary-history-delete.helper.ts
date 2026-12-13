import {
  DiaryHistoryLatestProtectedError,
  i18n,
  isCloudHeadCompositeOrVersionId,
  isDiaryHistoryVersionProtected,
  type MergedDiaryHistoryTimelineItem
} from '@baishou/shared'
import { diaryLocalHistoryService } from '../services/diary-local-history.service'
import {
  deleteCloudFileVersion,
  parseCloudCompositeVersionId
} from './baishou-cloud-versions.helper'
import { CURRENT_SAVED_LOCAL_SNAPSHOT_ID } from './diary-history-ipc.helper'
import { pathService, resolveActiveVaultId } from './vault.ipc'

export interface DeleteHistoryArgs {
  dateStr: string
  versionId: string
  localVersionId?: string
  cloudVersionId?: string
}

export interface BatchDeleteHistoryItemArg {
  versionId: string
  localVersionId?: string
  cloudVersionId?: string
}

export interface BatchDeleteHistoryResult {
  deletedCount: number
  deletedIds: string[]
  skippedProtectedIds: string[]
}

export function matchesTimelineItemTarget(
  item: MergedDiaryHistoryTimelineItem,
  requestedIds: readonly string[]
): boolean {
  for (const reqId of requestedIds) {
    if (!reqId) continue
    if (item.id === reqId || item.localVersionId === reqId || item.cloudVersionId === reqId) {
      return true
    }
  }
  return false
}

function resolveTargetHistoryIds(
  timeline: readonly MergedDiaryHistoryTimelineItem[],
  item: BatchDeleteHistoryItemArg
) {
  const versionId = String(item?.versionId || '').trim()
  const reqLocalId = String(item?.localVersionId || '').trim()
  const reqCloudId = String(item?.cloudVersionId || '').trim()
  const requestedIds = [versionId, reqLocalId, reqCloudId].filter(Boolean)
  const matchedIdx = timeline.findIndex((t) => matchesTimelineItemTarget(t, requestedIds))
  const matchedItem = matchedIdx >= 0 ? timeline[matchedIdx] : undefined
  const effectiveCloudId =
    reqCloudId ||
    matchedItem?.cloudVersionId ||
    (parseCloudCompositeVersionId(versionId) ? versionId : '')
  const effectiveLocalId =
    reqLocalId ||
    matchedItem?.localVersionId ||
    (!parseCloudCompositeVersionId(versionId) ? versionId : '')
  const displayId = versionId || matchedItem?.id || reqLocalId || reqCloudId

  return { requestedIds, matchedIdx, matchedItem, effectiveCloudId, effectiveLocalId, displayId }
}

function classifyDeleteProtection(
  matchedItem: MergedDiaryHistoryTimelineItem | undefined,
  matchedIdx: number,
  requestedIds: readonly string[],
  effectiveCloudId: string
): 'latest' | 'cloud_head' | null {
  if (
    matchedIdx === 0 ||
    matchedItem?.isLatest ||
    requestedIds.includes(CURRENT_SAVED_LOCAL_SNAPSHOT_ID) ||
    matchedItem?.id === CURRENT_SAVED_LOCAL_SNAPSHOT_ID ||
    matchedItem?.localVersionId === CURRENT_SAVED_LOCAL_SNAPSHOT_ID
  ) {
    return 'latest'
  }
  if (
    matchedItem?.isCloudHead ||
    requestedIds.some((id) => isCloudHeadCompositeOrVersionId(id)) ||
    (effectiveCloudId && isCloudHeadCompositeOrVersionId(effectiveCloudId)) ||
    (matchedItem && isDiaryHistoryVersionProtected(matchedItem))
  ) {
    return 'cloud_head'
  }
  return null
}

async function deleteUnprotectedTargets(params: {
  dateKey: string
  effectiveCloudId: string
  effectiveLocalId: string
  deletedCloudKeys?: Set<string>
  deletedLocalIds?: Set<string>
}): Promise<{
  deletedLocal: boolean
  deletedCloud: boolean
  prunedCount: number
  freedBytes: number
}> {
  const { dateKey, effectiveCloudId, effectiveLocalId, deletedCloudKeys, deletedLocalIds } = params
  let deletedCloud = false
  let prunedCount = 0
  let freedBytes = 0

  if (effectiveCloudId) {
    const cloudTarget = parseCloudCompositeVersionId(effectiveCloudId)
    if (!cloudTarget) {
      throw new Error(i18n.t('diary.history_delete_failed', '删除历史版本失败'))
    }
    const cloudKey = `${cloudTarget.relPath}::${cloudTarget.versionId}`
    if (!deletedCloudKeys?.has(cloudKey)) {
      const pruneRes = await deleteCloudFileVersion({
        relPath: cloudTarget.relPath,
        versionId: cloudTarget.versionId
      })
      deletedCloudKeys?.add(cloudKey)
      deletedCloud = true
      prunedCount = pruneRes.prunedCount
      freedBytes = pruneRes.freedBytes
    }
  }

  let deletedLocal = false
  if (effectiveLocalId && effectiveLocalId !== CURRENT_SAVED_LOCAL_SNAPSHOT_ID) {
    if (!deletedLocalIds?.has(effectiveLocalId)) {
      const vaultId = resolveActiveVaultId()
      const legacyVaultPath = await pathService.getActiveVaultPath().catch(() => null)
      deletedLocal = await diaryLocalHistoryService.deleteSnapshot({
        vaultId,
        dateStr: dateKey,
        id: effectiveLocalId,
        legacyVaultPath
      })
      if (deletedLocal) deletedLocalIds?.add(effectiveLocalId)
    }
  }

  return { deletedLocal, deletedCloud, prunedCount, freedBytes }
}

export async function executeDeleteHistoryVersion(
  args: DeleteHistoryArgs,
  listTimeline: (dateKey: string) => Promise<MergedDiaryHistoryTimelineItem[]>
) {
  const dateKey = String(args?.dateStr || '').split('T')[0]!
  const timeline = /^\d{4}-\d{2}-\d{2}$/.test(dateKey) ? await listTimeline(dateKey) : []
  const target = resolveTargetHistoryIds(timeline, args)
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateKey) || target.requestedIds.length === 0) {
    throw new Error(i18n.t('diary.history_delete_failed', '删除历史版本失败'))
  }

  const protection = classifyDeleteProtection(
    target.matchedItem,
    target.matchedIdx,
    target.requestedIds,
    target.effectiveCloudId
  )
  if (protection === 'latest') {
    throw new DiaryHistoryLatestProtectedError(
      i18n.t('diary.history_err_latest_protected', '当前最新版本不可直接删除')
    )
  }
  if (protection === 'cloud_head') {
    throw new Error(
      i18n.t('diary.history_cloud_head_protected', '当前云端在线主文件不可作为历史快照删除')
    )
  }

  const { deletedLocal, deletedCloud, prunedCount, freedBytes } = await deleteUnprotectedTargets({
    dateKey,
    effectiveCloudId: target.effectiveCloudId,
    effectiveLocalId: target.effectiveLocalId
  })

  return {
    deleted: deletedLocal || deletedCloud,
    source:
      deletedLocal && deletedCloud
        ? ('both' as const)
        : deletedCloud
          ? ('cloud' as const)
          : ('local' as const),
    ...(deletedCloud ? { prunedCount, freedBytes } : {})
  }
}

export async function executeBatchDeleteHistoryVersions(
  args: { dateStr: string; items: readonly BatchDeleteHistoryItemArg[] },
  listTimeline: (dateKey: string) => Promise<MergedDiaryHistoryTimelineItem[]>
): Promise<BatchDeleteHistoryResult> {
  const dateKey = String(args?.dateStr || '').split('T')[0]!
  const rawItems = Array.isArray(args?.items) ? args.items : []
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateKey)) {
    throw new Error(i18n.t('diary.history_delete_failed', '删除历史版本失败'))
  }
  if (rawItems.length === 0) {
    return { deletedCount: 0, deletedIds: [], skippedProtectedIds: [] }
  }

  const timeline = await listTimeline(dateKey)
  const deletedIds: string[] = []
  const skippedProtectedIds: string[] = []
  const deletedCloudKeys = new Set<string>()
  const deletedLocalIds = new Set<string>()

  for (const raw of rawItems) {
    const target = resolveTargetHistoryIds(timeline, raw)
    if (target.requestedIds.length === 0) continue

    if (
      classifyDeleteProtection(
        target.matchedItem,
        target.matchedIdx,
        target.requestedIds,
        target.effectiveCloudId
      )
    ) {
      skippedProtectedIds.push(target.displayId)
      continue
    }

    const res = await deleteUnprotectedTargets({
      dateKey,
      effectiveCloudId: target.effectiveCloudId,
      effectiveLocalId: target.effectiveLocalId,
      deletedCloudKeys,
      deletedLocalIds
    })
    if (res.deletedLocal || res.deletedCloud) {
      deletedIds.push(target.displayId)
    }
  }

  return {
    deletedCount: deletedIds.length,
    deletedIds,
    skippedProtectedIds
  }
}
