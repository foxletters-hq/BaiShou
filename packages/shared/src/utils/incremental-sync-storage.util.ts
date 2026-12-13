import type { S3SyncConfig } from '../types/version-control.types'
import { normalizeIncrementalSyncRemoteUrl } from './incremental-sync-config.util'
import { normalizeS3BasePath, normalizeS3Endpoint } from './s3-url'

/** 本地 `.baishou/sync-storage-id.txt`：与祖先快照绑定的目标存储标识 */
export const SYNC_STORAGE_ID_FILENAME = 'sync-storage-id.txt'

/** 本机是否曾向当前增量同步目标成功写入过快照 */
export type IncrementalSyncStorageHistory = 'none' | 'mismatch' | 'match'

/**
 * 旧版官方云不含 `cloudUserId` 的遗留存储标识（仅用于同一原号主升级时的平滑兼容）。
 */
export function getLegacyUserlessBaiShouCloudStorageId(config: S3SyncConfig): string | null {
  if (config.target !== 'baishou-cloud') return null
  const pathPrefix = normalizeS3BasePath(config.path)
  const apiBase = normalizeIncrementalSyncRemoteUrl(
    config.cloudApiBaseUrl || config.endpoint || ''
  ).toLowerCase()
  return `baishou-cloud:${apiBase}:${pathPrefix}`
}

/**
 * 从已持久化的官方云 `sync-storage-id.txt` 提取绑定的 `cloudUserId`；
 * 若为旧版无 `cloudUserId` 标识或非官方云标识则返回 `null`。
 */
export function extractCloudUserIdFromStorageId(
  savedStorageId: string | null | undefined,
  apiBaseUrl?: string | null,
  rawPath?: string | null
): string | null {
  const trimmed = savedStorageId?.trim()
  if (!trimmed || !trimmed.startsWith('baishou-cloud:')) return null

  const pathPrefix = normalizeS3BasePath(rawPath ?? '')
  const suffix = `:${pathPrefix}`
  if (!trimmed.endsWith(suffix)) return null

  if (apiBaseUrl) {
    const apiBase = normalizeIncrementalSyncRemoteUrl(apiBaseUrl).toLowerCase()
    const prefix = `baishou-cloud:${apiBase}:`
    if (trimmed.startsWith(prefix)) {
      const rest = trimmed.slice(prefix.length)
      if (!rest.endsWith(suffix)) return null
      const uid = rest.slice(0, rest.length - suffix.length).trim()
      return uid && !uid.includes('/') && !uid.includes(':') ? uid : null
    }
  }

  const withoutHead = trimmed.slice('baishou-cloud:'.length)
  const withoutTail = withoutHead.slice(0, withoutHead.length - suffix.length)
  const lastColon = withoutTail.lastIndexOf(':')
  if (lastColon <= 0) return null
  const maybeApiBase = withoutTail.slice(0, lastColon)
  const maybeUid = withoutTail.slice(lastColon + 1).trim()
  if (!/^https?:\/\/.+/i.test(maybeApiBase)) return null
  if (!maybeUid || /^\d+$/.test(maybeUid) || maybeUid.includes('/')) return null
  return maybeUid
}

/**
 * 判断磁盘已保存的 `sync-storage-id.txt` 是否与当前配置兼容：
 * - 完全一致时返回 `true`；
 * - 官方云带 `cloudUserId` 时，若磁盘仍为旧版无 `cloudUserId` 的同节点遗留标识，允许原号主平滑升级兼容（跨账号已有旧 `userA` 时严格返回 `false`）。
 */
export function isCompatibleIncrementalSyncStorageId(
  savedStorageId: string | null | undefined,
  config: S3SyncConfig
): boolean {
  const trimmed = savedStorageId?.trim()
  if (!trimmed) return false
  if (trimmed === getIncrementalSyncStorageId(config)) return true
  if (config.target === 'baishou-cloud' && (config.cloudUserId ?? '').trim()) {
    const legacyId = getLegacyUserlessBaiShouCloudStorageId(config)
    if (legacyId && trimmed === legacyId) {
      return true
    }
  }
  return false
}

export function resolveIncrementalSyncStorageHistory(
  savedStorageId: string | null | undefined,
  config: S3SyncConfig
): IncrementalSyncStorageHistory {
  const trimmed = savedStorageId?.trim()
  if (!trimmed) return 'none'
  return isCompatibleIncrementalSyncStorageId(trimmed, config) ? 'match' : 'mismatch'
}

/**
 * 增量同步目标存储的唯一标识（S3、WebDAV 与官方云不同账号互不混用）。
 * 不含敏感凭据；官方云存在 `cloudUserId` 时编码为 `baishou-cloud:${apiBase}:${cloudUserId}:${pathPrefix}`。
 */
export function getIncrementalSyncStorageId(config: S3SyncConfig): string {
  const pathPrefix = normalizeS3BasePath(config.path)
  if (config.target === 'baishou-cloud') {
    const apiBase = normalizeIncrementalSyncRemoteUrl(
      config.cloudApiBaseUrl || config.endpoint || ''
    ).toLowerCase()
    const cloudUserId = (config.cloudUserId ?? '').trim()
    if (cloudUserId) {
      return `baishou-cloud:${apiBase}:${cloudUserId}:${pathPrefix}`
    }
    return `baishou-cloud:${apiBase}:${pathPrefix}`
  }
  if (config.target === 'webdav') {
    const url = normalizeIncrementalSyncRemoteUrl(config.webdavUrl || '').toLowerCase()
    return `webdav:${url}:${pathPrefix}`
  }
  const endpoint = normalizeS3Endpoint(config.endpoint || '')
    .replace(/\/+$/, '')
    .toLowerCase()
  const bucket = (config.bucket || '').trim().toLowerCase()
  return `s3:${endpoint}:${bucket}:${pathPrefix}`
}
