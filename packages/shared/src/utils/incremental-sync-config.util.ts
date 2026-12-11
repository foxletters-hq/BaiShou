import type { S3SyncConfig } from '../types/version-control.types'
import {
  DEFAULT_INCREMENTAL_SYNC_CLOUD_PATH,
  SYNC_CONFIG_FILENAME,
  SYNC_MANIFEST_FILENAME,
  SYNC_REMOTE_SNAPSHOT_FILENAME,
  SYNC_REMOTE_VAULTS_FILENAME
} from '../constants/incremental-sync.constants'
import { SYNC_STORAGE_ID_FILENAME } from './incremental-sync-storage.util'

/**
 * 规范化自建云同步路径前缀（用于配置保存与界面回显）：
 * - 去首尾空白、反斜杠 `\` 转 `/`、折叠连续斜杠 `//` → `/`
 * - 去掉所有前导与尾随 `/`
 * - 未填或纯空白时回退 `fallback`（默认 `memories_sync`）
 * - 用户显式填写纯斜杠（如 `/`、`///`、`\`）时规范为 `'/'` 表示根目录，避免静默篡改为默认子目录
 */
export function normalizeIncrementalSyncPathPrefix(
  rawPath: string | null | undefined,
  fallback: string = DEFAULT_INCREMENTAL_SYNC_CLOUD_PATH
): string {
  const trimmed = (rawPath ?? '').trim()
  if (!trimmed) return fallback
  const cleaned = trimmed
    .replace(/\\/g, '/')
    .replace(/\/+/g, '/')
    .replace(/^\/+|\/+$/g, '')
  return cleaned || '/'
}

/**
 * 规范化自建云同步远程地址（WebDAV URL / S3 Endpoint，用于配置保存与界面回显）：
 * - 空值保持 `''`（不注入默认 `http://localhost`）
 * - 去首尾空白、反斜杠转 `/`、保留 `http(s)://` 协议并折叠路径多余 `/`、去掉所有末尾 `/`
 */
export function normalizeIncrementalSyncRemoteUrl(rawUrl: string | null | undefined): string {
  const trimmed = (rawUrl ?? '').trim().replace(/\\/g, '/')
  if (!trimmed) return ''
  const schemeMatch = /^(https?:\/\/)(.*)$/i.exec(trimmed)
  if (schemeMatch) {
    const scheme = schemeMatch[1]!.toLowerCase()
    const rest = schemeMatch[2]!.replace(/\/+/g, '/').replace(/^\/+/, '').replace(/\/+$/, '')
    return rest ? `${scheme}${rest}` : ''
  }
  return trimmed.replace(/\/+/g, '/').replace(/^\/+/, '').replace(/\/+$/, '')
}

/**
 * 统一规整增量同步配置中的 URL 与路径前缀字段（桌面端与移动端保存/测试共用）。
 */
export function normalizeIncrementalSyncConfigFields<T extends Partial<S3SyncConfig>>(
  config: T
): T {
  const next: Partial<S3SyncConfig> = { ...config }
  if (typeof next.endpoint === 'string') {
    next.endpoint = normalizeIncrementalSyncRemoteUrl(next.endpoint)
  }
  if (typeof next.webdavUrl === 'string') {
    next.webdavUrl = normalizeIncrementalSyncRemoteUrl(next.webdavUrl)
  }
  if (typeof next.bucket === 'string') {
    next.bucket = next.bucket.trim()
  }
  if (typeof next.region === 'string') {
    next.region = next.region.trim()
  }
  if (typeof next.s3Path === 'string') {
    next.s3Path = normalizeIncrementalSyncPathPrefix(next.s3Path)
  }
  if (typeof next.webdavPath === 'string') {
    next.webdavPath = normalizeIncrementalSyncPathPrefix(next.webdavPath)
  }
  if (next.target === 'baishou-cloud') {
    next.path = ''
  } else if (typeof next.path === 'string') {
    next.path = normalizeIncrementalSyncPathPrefix(next.path)
  }
  return next as T
}

/** 文件同步是否已启用且凭据完整（桌面顶栏 / 移动端日记页入口共用） */
export function isIncrementalSyncReady(config: Partial<S3SyncConfig> | null | undefined): boolean {
  if (!config?.enabled) return false
  if (config.target === 'baishou-cloud') {
    const hasEndpoint = Boolean(config.cloudApiBaseUrl || config.endpoint)
    if (!hasEndpoint) return false
    if (config.cloudReady === true) return true
    return Boolean(
      (config.cloudAccessToken || config.accessKey) && (config.cloudDekHex || config.secretKey)
    )
  }
  if (config.target === 'webdav') {
    return Boolean(config.webdavUrl && config.accessKey)
  }
  return Boolean(config.endpoint && config.bucket && config.accessKey && config.secretKey)
}

/**
 * 持久化 `.baishou-s3.json` 到工作区磁盘前剥离官方云敏感凭证（`cloudAccessToken` / `cloudRefreshToken` / `cloudDekHex`），
 * 并在 `target === 'baishou-cloud'` 时清空运行时投影的 `accessKey` / `secretKey` / `path`，
 * 确保零知识主密钥与 JWT 绝不明文落盘到用户知识库目录。
 */
export function sanitizeIncrementalSyncConfigForDisk<T extends Partial<S3SyncConfig>>(
  config: T
): T {
  const sanitized: Record<string, unknown> = { ...config }
  delete sanitized.cloudAccessToken
  delete sanitized.cloudRefreshToken
  delete sanitized.cloudDekHex
  delete sanitized.cloudReady

  if (config.target === 'baishou-cloud') {
    sanitized.accessKey = ''
    sanitized.secretKey = ''
    sanitized.path = ''
  }

  return sanitized as T
}

export interface IncrementalSyncFileStorage {
  exists(path: string): Promise<boolean> | boolean
  read(path: string): Promise<string>
  write(path: string, content: string): Promise<void>
  unlink(path: string): Promise<void>
}

/** 增量同步配置文件路径（存储根目录） */
export function getRootIncrementalSyncConfigPath(syncRoot: string): string {
  const root = syncRoot.replace(/\\/g, '/').replace(/\/$/, '')
  return `${root}/${SYNC_CONFIG_FILENAME}`
}

/**
 * 将 legacy vault 内 `.baishou-s3.json` 迁移到存储根，并返回最终配置路径。
 */
export async function migrateLegacyIncrementalSyncConfig(
  syncRoot: string,
  activeVaultPath: string | null | undefined,
  storage: IncrementalSyncFileStorage
): Promise<string> {
  const rootConfig = getRootIncrementalSyncConfigPath(syncRoot)
  if (await storage.exists(rootConfig)) {
    return rootConfig
  }

  if (activeVaultPath) {
    const legacyConfig = `${activeVaultPath.replace(/\\/g, '/').replace(/\/$/, '')}/${SYNC_CONFIG_FILENAME}`
    if (await storage.exists(legacyConfig)) {
      const raw = await storage.read(legacyConfig)
      let nextRaw = raw
      try {
        const parsed = JSON.parse(raw) as Partial<S3SyncConfig>
        nextRaw = JSON.stringify(sanitizeIncrementalSyncConfigForDisk(parsed), null, 2)
      } catch {
        // 保留原始文本交由后续容错解析处理
      }
      await storage.write(rootConfig, nextRaw)
      try {
        await storage.unlink(legacyConfig)
      } catch {
        // ignore
      }
    }
  }

  return rootConfig
}

/** 全量备份恢复后应清空的增量同步元数据（保留 device-id 与 sync-log） */
export const INCREMENTAL_SYNC_META_RESET_FILENAMES = [
  SYNC_MANIFEST_FILENAME,
  SYNC_REMOTE_SNAPSHOT_FILENAME,
  SYNC_REMOTE_VAULTS_FILENAME,
  SYNC_STORAGE_ID_FILENAME
] as const

/** 全量 ZIP 备份应排除的存储根条目（增量同步元数据、Git 仓库等） */
export const FULL_BACKUP_EXCLUDED_ROOT_NAMES = new Set([
  '.baishou',
  SYNC_CONFIG_FILENAME,
  '.git',
  '.baishou-git.json'
])

/**
 * 全量备份恢复后重置增量同步状态，避免过期 manifest 污染三向合并。
 */
export async function resetIncrementalSyncMetaAfterFullRestore(
  syncMetaDir: string,
  storage: IncrementalSyncFileStorage
): Promise<void> {
  const meta = syncMetaDir.replace(/\\/g, '/').replace(/\/$/, '')
  for (const name of INCREMENTAL_SYNC_META_RESET_FILENAMES) {
    const filePath = `${meta}/${name}`
    if (await storage.exists(filePath)) {
      try {
        await storage.unlink(filePath)
      } catch {
        // ignore
      }
    }
  }
}
