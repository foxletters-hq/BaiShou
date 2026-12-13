import { BaiShouCloudApiError, logger, normalizeDiaryHistoryMaxSnapshots } from '@baishou/shared'
import { baishouCloudSessionStore } from '../services/baishou-cloud-session.store'

export type CloudHistoryRetentionSyncStatus = 'synced' | 'skipped' | 'pending'

export interface SyncCloudHistoryMaxVersionsResult {
  status: CloudHistoryRetentionSyncStatus
  maxVersions?: number
  prunedCount?: number
  freedBytes?: number
  historyUsedBytes?: number
}

function isDesktopCloudLoggedIn(): boolean {
  if (typeof baishouCloudSessionStore.getSessionState === 'function') {
    return Boolean(baishouCloudSessionStore.getSessionState().loggedIn)
  }
  return Boolean(baishouCloudSessionStore.isSyncReady())
}

function isDesktopCloudWriteEligibleSubscription(): boolean {
  if (typeof baishouCloudSessionStore.getSubscriptionStatus !== 'function') {
    return true
  }
  const status = baishouCloudSessionStore.getSubscriptionStatus()
  return status === null || status === 'active'
}

/**
 * 读取白守云端保存的账号级历史版本共用保留上限（用于多端同步对齐）。
 * 未登录、离线或服务端不支持该字段时静默返回 `null`。
 */
export async function fetchCloudHistoryMaxVersions(): Promise<number | null> {
  if (!isDesktopCloudLoggedIn()) return null
  if (typeof baishouCloudSessionStore.createApiClient !== 'function') return null
  try {
    const apiClient = baishouCloudSessionStore.createApiClient()
    const head = await apiClient.getSyncHead()
    if (
      typeof head?.historyMaxVersions === 'number' &&
      Number.isInteger(head.historyMaxVersions) &&
      head.historyMaxVersions >= 1
    ) {
      return normalizeDiaryHistoryMaxSnapshots(head.historyMaxVersions)
    }
    return null
  } catch (err) {
    logger.debug('[DiaryHistoryIPC] Fetch cloud historyMaxVersions skipped', { error: err })
    return null
  }
}

/**
 * 将用户调整后的历史版本保留上限同步至白守云（`PUT /v1/sync/versions/settings`），
 * 由服务端在同一事务内立即裁剪全库超限云端归档并释放历史空间配额。
 */
export async function syncCloudHistoryMaxVersions(
  maxSnapshots: number
): Promise<SyncCloudHistoryMaxVersionsResult> {
  const normalized = normalizeDiaryHistoryMaxSnapshots(maxSnapshots)
  if (!isDesktopCloudLoggedIn() || !isDesktopCloudWriteEligibleSubscription()) {
    return { status: 'skipped' }
  }
  if (typeof baishouCloudSessionStore.createApiClient !== 'function') {
    return { status: 'skipped' }
  }
  try {
    const apiClient = baishouCloudSessionStore.createApiClient()
    const res = await apiClient.updateSyncHistorySettings(normalized)
    return {
      status: 'synced',
      maxVersions: res.maxVersions,
      prunedCount: res.prunedCount,
      freedBytes: res.freedBytes,
      historyUsedBytes: res.historyUsedBytes
    }
  } catch (err) {
    if (err instanceof BaiShouCloudApiError && err.status === 403) {
      return { status: 'skipped' }
    }
    logger.warn('[DiaryHistoryIPC] Failed to sync historyMaxVersions to cloud, queued for retry', {
      maxSnapshots: normalized,
      error: err instanceof Error ? err.message : String(err)
    })
    return { status: 'pending' }
  }
}
