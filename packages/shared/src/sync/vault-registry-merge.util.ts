import { isVaultId } from '../utils/vault-id.util'

export const VAULT_REGISTRY_FILENAME = 'vault_registry.json' as const

export interface VaultRegistryFileEntry {
  id?: string
  name: string
  path?: string
  createdAt?: string
  lastAccessedAt?: string
}

const INVALID_DIR_CHARS_RE = /[\\/:%#?*\x00-\x1f\x7f]/g

/** 与 core vault-name.util 保持一致的磁盘目录名消毒逻辑 */
export function sanitizeVaultRegistryDirName(vaultName: string): string {
  const sanitized = vaultName.replace(INVALID_DIR_CHARS_RE, '_').trim()
  return sanitized || 'vault'
}

function normalizeNameKey(name: string): string {
  return name.trim().toLocaleLowerCase()
}

function parseTimestampMs(raw: unknown): number {
  if (typeof raw === 'number' && Number.isFinite(raw)) return raw
  if (typeof raw === 'string' && raw.trim()) {
    const parsed = Date.parse(raw)
    if (!Number.isNaN(parsed)) return parsed
  }
  return 0
}

function formatTimestampIso(ms: number, fallback?: string): string | undefined {
  if (ms > 0) return new Date(ms).toISOString()
  if (fallback && fallback.trim()) return fallback
  return undefined
}

function normalizeEntry(raw: unknown): VaultRegistryFileEntry | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
  const obj = raw as Record<string, unknown>
  const name = typeof obj.name === 'string' ? obj.name.trim() : ''
  if (!name) return null
  const id = typeof obj.id === 'string' && obj.id.trim() ? obj.id.trim() : undefined
  const path = typeof obj.path === 'string' && obj.path.trim() ? obj.path.trim() : undefined
  const createdAt =
    typeof obj.createdAt === 'string' && obj.createdAt.trim() ? obj.createdAt.trim() : undefined
  const lastAccessedAt =
    typeof obj.lastAccessedAt === 'string' && obj.lastAccessedAt.trim()
      ? obj.lastAccessedAt.trim()
      : undefined
  return {
    ...(id ? { id } : {}),
    name,
    ...(path ? { path } : {}),
    ...(createdAt ? { createdAt } : {}),
    ...(lastAccessedAt ? { lastAccessedAt } : {})
  }
}

export function parseVaultRegistryEntries(raw: unknown): VaultRegistryFileEntry[] {
  if (!Array.isArray(raw)) return []
  const result: VaultRegistryFileEntry[] = []
  for (const item of raw) {
    const entry = normalizeEntry(item)
    if (entry) result.push(entry)
  }
  return result
}

/** 从解析后的 `vault_registry.json` 数组提取已登记工作区目录名集合（原始名 + 消毒名） */
export function extractVaultDirNamesFromRegistryRaw(raw: unknown): Set<string> {
  const dirs = new Set<string>()
  for (const entry of parseVaultRegistryEntries(raw)) {
    const trimmed = entry.name.trim()
    if (!trimmed) continue
    dirs.add(trimmed)
    dirs.add(sanitizeVaultRegistryDirName(trimmed))
  }
  return dirs
}

function entryStableKey(entry: VaultRegistryFileEntry): string {
  if (entry.id && isVaultId(entry.id)) {
    return `id:${entry.id}`
  }
  return `name:${normalizeNameKey(sanitizeVaultRegistryDirName(entry.name))}`
}

function pickMergedName(
  local: VaultRegistryFileEntry,
  remote: VaultRegistryFileEntry,
  ancestor: VaultRegistryFileEntry | undefined
): string {
  if (local.name === remote.name) return local.name
  if (ancestor) {
    const localChanged = local.name !== ancestor.name
    const remoteChanged = remote.name !== ancestor.name
    if (localChanged && !remoteChanged) return local.name
    if (remoteChanged && !localChanged) return remote.name
  }
  const localTs = parseTimestampMs(local.lastAccessedAt)
  const remoteTs = parseTimestampMs(remote.lastAccessedAt)
  if (localTs !== remoteTs) {
    return localTs > remoteTs ? local.name : remote.name
  }
  // 时间戳完全相同时按字典序确定性裁决，保证 merge(A, B, C) === merge(B, A, C)
  return local.name.localeCompare(remote.name) <= 0 ? local.name : remote.name
}

function mergeSingleEntry(
  local: VaultRegistryFileEntry,
  remote: VaultRegistryFileEntry,
  ancestor: VaultRegistryFileEntry | undefined
): VaultRegistryFileEntry {
  const name = pickMergedName(local, remote, ancestor)
  const id =
    (local.id && isVaultId(local.id) ? local.id : undefined) ??
    (remote.id && isVaultId(remote.id) ? remote.id : undefined) ??
    local.id ??
    remote.id

  const localCreated = parseTimestampMs(local.createdAt)
  const remoteCreated = parseTimestampMs(remote.createdAt)
  const minCreated =
    localCreated > 0 && remoteCreated > 0
      ? Math.min(localCreated, remoteCreated)
      : localCreated || remoteCreated

  const localAccessed = parseTimestampMs(local.lastAccessedAt)
  const remoteAccessed = parseTimestampMs(remote.lastAccessedAt)
  const maxAccessed = Math.max(localAccessed, remoteAccessed)

  const createdAt = formatTimestampIso(minCreated, local.createdAt ?? remote.createdAt)
  const lastAccessedAt = formatTimestampIso(
    maxAccessed,
    local.lastAccessedAt ?? remote.lastAccessedAt
  )

  return {
    ...(id ? { id } : {}),
    name,
    path: sanitizeVaultRegistryDirName(name),
    ...(createdAt ? { createdAt } : {}),
    ...(lastAccessedAt ? { lastAccessedAt } : {})
  }
}

function normalizeSurvivingEntry(entry: VaultRegistryFileEntry): VaultRegistryFileEntry {
  return {
    ...(entry.id ? { id: entry.id } : {}),
    name: entry.name,
    path: sanitizeVaultRegistryDirName(entry.name),
    ...(entry.createdAt ? { createdAt: entry.createdAt } : {}),
    ...(entry.lastAccessedAt ? { lastAccessedAt: entry.lastAccessedAt } : {})
  }
}

function compareEntriesForSort(a: VaultRegistryFileEntry, b: VaultRegistryFileEntry): number {
  const aHasValidId = Boolean(a.id && isVaultId(a.id))
  const bHasValidId = Boolean(b.id && isVaultId(b.id))
  if (aHasValidId !== bHasValidId) return aHasValidId ? -1 : 1
  const aHasAnyId = Boolean(a.id)
  const bHasAnyId = Boolean(b.id)
  if (aHasAnyId !== bHasAnyId) return aHasAnyId ? -1 : 1

  const aCreated = parseTimestampMs(a.createdAt)
  const bCreated = parseTimestampMs(b.createdAt)
  if (aCreated > 0 && bCreated > 0 && aCreated !== bCreated) return aCreated - bCreated
  if (aCreated > 0 !== bCreated > 0) return aCreated > 0 ? -1 : 1

  const idCmp = (a.id ?? '').localeCompare(b.id ?? '')
  if (idCmp !== 0) return idCmp
  return a.name.localeCompare(b.name)
}

/**
 * 三向合并 `vault_registry.json` 条目列表：
 * - 按稳定 `vault.id` 对齐（无 id 时回落到消毒后小写目录名）
 * - 双端各自离线新建的小窝全部保留（不互相覆盖）
 * - 祖先存在且仅一端删除、另一端未改名 → 传播删除；另一端改名过则保护保留
 * - 双端若撞同一目录名，按最早 createdAt / 字典序最小 id 去重，杜绝同盘撞目录
 * - 输出顺序与相对 `path` 完全确定，满足交换律与幂等律
 */
export function mergeVaultRegistryEntries(
  localEntries: readonly VaultRegistryFileEntry[],
  remoteEntries: readonly VaultRegistryFileEntry[],
  ancestorEntries: readonly VaultRegistryFileEntry[] = []
): VaultRegistryFileEntry[] {
  const localMap = new Map<string, VaultRegistryFileEntry>()
  const remoteMap = new Map<string, VaultRegistryFileEntry>()
  const ancestorMap = new Map<string, VaultRegistryFileEntry>()

  for (const e of localEntries) {
    const n = normalizeEntry(e)
    if (n) localMap.set(entryStableKey(n), n)
  }
  for (const e of remoteEntries) {
    const n = normalizeEntry(e)
    if (n) remoteMap.set(entryStableKey(n), n)
  }
  for (const e of ancestorEntries) {
    const n = normalizeEntry(e)
    if (n) ancestorMap.set(entryStableKey(n), n)
  }

  const allKeys = new Set<string>([...localMap.keys(), ...remoteMap.keys()])
  const mergedCandidates: VaultRegistryFileEntry[] = []

  for (const key of allKeys) {
    const local = localMap.get(key)
    const remote = remoteMap.get(key)
    const ancestor = ancestorMap.get(key)

    if (local && remote) {
      mergedCandidates.push(mergeSingleEntry(local, remote, ancestor))
      continue
    }

    if (local && !remote) {
      if (!ancestor || local.name !== ancestor.name) {
        mergedCandidates.push(normalizeSurvivingEntry(local))
      }
      continue
    }

    if (!local && remote) {
      if (!ancestor || remote.name !== ancestor.name) {
        mergedCandidates.push(normalizeSurvivingEntry(remote))
      }
    }
  }

  // 先按确定序排列，再按消毒后小写目录名去重（保护最先创建 / 稳定 ID 条目）
  mergedCandidates.sort(compareEntriesForSort)
  const seenDirKeys = new Set<string>()
  const deduped: VaultRegistryFileEntry[] = []
  for (const entry of mergedCandidates) {
    const dirKey = normalizeNameKey(sanitizeVaultRegistryDirName(entry.name))
    if (seenDirKeys.has(dirKey)) continue
    seenDirKeys.add(dirKey)
    deduped.push(entry)
  }

  return deduped
}

/**
 * 尝试对冲突中的 `vault_registry.json` 文本执行结构化三向合并。
 * 任一侧 JSON 非法或非数组时返回 `null`，由调用方回退整文件覆盖。
 */
export function mergeVaultRegistryJsonText(
  localRaw: string,
  remoteRaw: string,
  ancestorRaw?: string | null
): string | null {
  try {
    const localParsed = JSON.parse(localRaw)
    const remoteParsed = JSON.parse(remoteRaw)
    if (!Array.isArray(localParsed) || !Array.isArray(remoteParsed)) {
      return null
    }
    let ancestorParsed: unknown = []
    if (ancestorRaw && ancestorRaw.trim()) {
      try {
        const parsed = JSON.parse(ancestorRaw)
        if (Array.isArray(parsed)) ancestorParsed = parsed
      } catch {
        ancestorParsed = []
      }
    }
    const merged = mergeVaultRegistryEntries(
      parseVaultRegistryEntries(localParsed),
      parseVaultRegistryEntries(remoteParsed),
      parseVaultRegistryEntries(ancestorParsed)
    )
    return JSON.stringify(merged)
  } catch {
    return null
  }
}
