import { notifySystemSettingsExternalMutation } from '@baishou/database'
import {
  deriveLegacyVaultId,
  logger,
  parseSessionColdShardFileName,
  type ISqlExecutor
} from '@baishou/shared'
import type { DiskResyncOptions } from '../vault/disk-resync.types'

/**
 * 本机已同步会话磁盘水位映射（key: `${vaultName}/${fileId}` -> `[mtimeMs, size?, coldShards?]`）。
 * 解决文件 mtime（备份恢复/迁移复制时间）始终新于 JSON 内部历史 `session.updatedAt`，
 * 导致 `reconcileFromDisks` 每次都全量重读、重删、重插所有历史会话的极端性能问题；
 * 同时纳入冷分片（`.part-NNNN.json`）清单指纹，避免历史冷分片后到但主文件 mtime 未变时被误跳过。
 * 属于本机派生缓存，已纳入 SETTINGS_SYNC_EXCLUDED_KEYS，不参与跨端同步。
 */
export const SESSION_SYNC_MTIME_SETTING_KEY = '__session_sync_mtime_v1'

export interface SessionSyncMtimeEntry {
  mtimeMs: number
  size?: number
  /** 已同步的冷分片规范化清单指纹（按文件名字典序逗号拼接），无冷分片时省略 */
  coldShards?: string
}

export type SessionSyncMtimeMap = Record<string, SessionSyncMtimeEntry>

export function sessionSyncMtimeKey(vaultName: string | null | undefined, fileId: string): string {
  const scope = vaultName?.trim() || '__default__'
  return `${scope}/${fileId.trim()}`
}

export function extractVaultFromSessionSyncMtimeKey(key: string): string {
  const slashIdx = key.indexOf('/')
  return slashIdx > 0 ? key.slice(0, slashIdx) : '__default__'
}

/** 构造规范化的单条会话水位记录（无冷分片时不附带 `coldShards` 保持历史兼容） */
export function buildSessionSyncMtimeEntry(
  mtimeMs: number,
  size?: number,
  coldShards?: string
): SessionSyncMtimeEntry {
  const entry: SessionSyncMtimeEntry = { mtimeMs }
  if (size != null && Number.isFinite(size)) entry.size = size
  const trimmedShards = coldShards?.trim()
  if (trimmedShards) entry.coldShards = trimmedShards
  return entry
}

/**
 * 从原始会话文件列表中提取每个主会话对应的冷分片清单指纹（key = `${vaultName}/${sessionId}`）。
 * 任意冷分片新增、删除或编号变更均会改变指纹，从而失效 mtime 快路径并触发重同步。
 */
export function collectColdShardFingerprintsBySession(
  rawFiles: ReadonlyArray<{ id: string; vaultName?: string }>
): Map<string, string> {
  const shardsByKey = new Map<string, Set<string>>()
  for (const file of rawFiles) {
    const parsed = parseSessionColdShardFileName(`${file.id}.json`)
    if (!parsed) continue
    const key = sessionSyncMtimeKey(file.vaultName, parsed.sessionId)
    let bucket = shardsByKey.get(key)
    if (!bucket) {
      bucket = new Set<string>()
      shardsByKey.set(key, bucket)
    }
    bucket.add(file.id)
  }
  const result = new Map<string, string>()
  for (const [key, shards] of shardsByKey.entries()) {
    const sorted = Array.from(shards).sort()
    if (sorted.length > 0) {
      result.set(key, sorted.join(','))
    }
  }
  return result
}

export function isSessionDiskStatUnchanged(
  recorded: SessionSyncMtimeEntry | undefined,
  diskMtimeMs?: number,
  diskSize?: number,
  diskColdShards?: string
): boolean {
  if (!recorded || diskMtimeMs == null || !Number.isFinite(diskMtimeMs)) return false
  if (Math.abs(diskMtimeMs - recorded.mtimeMs) > 1) return false
  if (recorded.size != null && diskSize != null && recorded.size !== diskSize) return false
  if ((recorded.coldShards ?? '') !== (diskColdShards ?? '')) return false
  return true
}

export function areSessionSyncMtimeMapsEqual(
  a: Readonly<SessionSyncMtimeMap>,
  b: Readonly<SessionSyncMtimeMap>
): boolean {
  const keysA = Object.keys(a)
  const keysB = Object.keys(b)
  if (keysA.length !== keysB.length) return false
  for (const key of keysA) {
    const valA = a[key]
    const valB = b[key]
    if (!valA || !valB) return false
    if (
      valA.mtimeMs !== valB.mtimeMs ||
      (valA.size ?? null) !== (valB.size ?? null) ||
      (valA.coldShards ?? '') !== (valB.coldShards ?? '')
    ) {
      return false
    }
  }
  return true
}

export async function loadSessionSyncMtimes(
  sqlExecutor: ISqlExecutor
): Promise<SessionSyncMtimeMap> {
  try {
    const res = await sqlExecutor.execute({
      sql: `SELECT value FROM system_settings WHERE key = ? LIMIT 1`,
      args: [SESSION_SYNC_MTIME_SETTING_KEY]
    })
    const raw = res.rows[0]?.value
    if (typeof raw !== 'string' || !raw.trim()) return {}
    const parsed = JSON.parse(raw)
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {}
    const result: SessionSyncMtimeMap = {}
    for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
      if (!k.trim()) continue
      if (Array.isArray(v) && typeof v[0] === 'number' && Number.isFinite(v[0])) {
        const size = typeof v[1] === 'number' && Number.isFinite(v[1]) ? v[1] : undefined
        const coldShards = typeof v[2] === 'string' && v[2].trim() ? v[2].trim() : undefined
        result[k] = buildSessionSyncMtimeEntry(v[0], size, coldShards)
      } else if (v && typeof v === 'object') {
        const rec = v as { mtimeMs?: unknown; size?: unknown; coldShards?: unknown }
        if (typeof rec.mtimeMs === 'number' && Number.isFinite(rec.mtimeMs)) {
          const size =
            typeof rec.size === 'number' && Number.isFinite(rec.size) ? rec.size : undefined
          const coldShards =
            typeof rec.coldShards === 'string' && rec.coldShards.trim()
              ? rec.coldShards.trim()
              : undefined
          result[k] = buildSessionSyncMtimeEntry(rec.mtimeMs, size, coldShards)
        }
      }
    }
    return result
  } catch (e: unknown) {
    logger.warn(
      '[SessionSyncMtimes] load failed, treating as empty:',
      e instanceof Error ? e.message : String(e)
    )
    return {}
  }
}

export async function saveSessionSyncMtimes(
  sqlExecutor: ISqlExecutor,
  entries: Readonly<SessionSyncMtimeMap>
): Promise<void> {
  try {
    const compact: Record<string, [number] | [number, number] | [number, number | null, string]> =
      {}
    for (const [k, v] of Object.entries(entries)) {
      if (!k.trim() || !Number.isFinite(v.mtimeMs)) continue
      const mtime = Math.round(v.mtimeMs)
      const size = v.size != null && Number.isFinite(v.size) ? v.size : null
      const coldShards = v.coldShards?.trim()
      if (coldShards) {
        compact[k] = [mtime, size, coldShards]
      } else if (size !== null) {
        compact[k] = [mtime, size]
      } else {
        compact[k] = [mtime]
      }
    }
    await sqlExecutor.execute({
      sql: `
        INSERT INTO system_settings (key, value, updated_at)
        VALUES (?, ?, ?)
        ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at
      `,
      args: [SESSION_SYNC_MTIME_SETTING_KEY, JSON.stringify(compact), Math.floor(Date.now() / 1000)]
    })
    notifySystemSettingsExternalMutation(SESSION_SYNC_MTIME_SETTING_KEY)
  } catch (e: unknown) {
    logger.warn(
      '[SessionSyncMtimes] save failed (non-blocking):',
      e instanceof Error ? e.message : String(e)
    )
  }
}

/** 计算跨仓/单仓扫描后的幽灵会话 ID 列表，供 `SessionSyncService` 安全批量清理 */
export function resolveGhostSessionIdsToDelete(
  allFiles: ReadonlyArray<{ id: string; vaultName?: string }>,
  allDbSessions: ReadonlyArray<{
    id: string
    vaultName?: string | null
    vaultId?: string | null
  }>,
  options?: DiskResyncOptions
): string[] {
  if (allFiles.length === 0 && allDbSessions.length > 0) {
    console.warn('[SessionSyncService] skip ghost cleanup: scan found 0 session files', {
      dbCount: allDbSessions.length,
      activeVaultName: options?.activeVaultName ?? null,
      diskVaultNames: options?.diskVaultNames ?? []
    })
    return []
  }

  const fileIds = new Set(allFiles.map((f) => f.id))
  const preserveIds = new Set(options?.preserveSessionIds ?? [])
  const toDeleteIds: string[] = []
  const activeVaultName = options?.activeVaultName?.trim()
  const activeVaultId = options?.activeVaultId?.trim()
  const vaultNames = [
    ...new Set((options?.diskVaultNames ?? []).map((n) => n.trim()).filter(Boolean))
  ]
  const scannedVaultSet = vaultNames.length > 0 ? new Set(vaultNames) : null
  const vaultsWithFiles = new Set(
    allFiles
      .map((f) => ('vaultName' in f ? f.vaultName?.trim() : ''))
      .filter((name): name is string => Boolean(name))
  )
  const vaultNameById = new Map<string, string>()
  const scannedVaultIds = new Set<string>()
  for (const name of vaultNames) {
    const id = options?.vaultIdByName?.[name]?.trim() || deriveLegacyVaultId(name)
    scannedVaultIds.add(id)
    vaultNameById.set(id, name)
  }
  if (activeVaultId && activeVaultName) {
    vaultNameById.set(activeVaultId, activeVaultName)
  }

  for (const dbRecord of allDbSessions) {
    if (fileIds.has(dbRecord.id) || preserveIds.has(dbRecord.id)) continue
    const legacyVaultName = String(dbRecord.vaultName ?? '').trim()
    const rawVaultId = String(dbRecord.vaultId ?? '').trim()
    const recordVaultName =
      legacyVaultName || (rawVaultId ? (vaultNameById.get(rawVaultId) ?? '') : '')

    if (scannedVaultSet) {
      if (recordVaultName && recordVaultName !== 'default') {
        if (!scannedVaultSet.has(recordVaultName)) continue
        if (vaultsWithFiles.size > 0 && !vaultsWithFiles.has(recordVaultName)) continue
      } else if (rawVaultId && rawVaultId !== activeVaultId) {
        if (!scannedVaultIds.has(rawVaultId)) continue
      }
    } else {
      if (!recordVaultName && !rawVaultId) continue
      if (activeVaultName && recordVaultName && recordVaultName !== activeVaultName) continue
      if (activeVaultId && rawVaultId && rawVaultId !== activeVaultId) continue
      if (!activeVaultName && !activeVaultId) continue
    }
    toDeleteIds.push(dbRecord.id)
  }
  return toDeleteIds
}
