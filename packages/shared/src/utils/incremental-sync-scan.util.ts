import { SYNC_MANIFEST_FILENAME } from '../constants/incremental-sync.constants'
import {
  sanitizeVaultRegistryDirName,
  VAULT_REGISTRY_FILENAME
} from '../sync/vault-registry-merge.util'
import { VAULT_SETTINGS_OVERRIDES_FILENAME } from './vault-settings-override.util'

/** 增量同步在 `.baishou/settings/` 下纳入扫描的文件前缀（相对同步根路径） */
export const INCREMENTAL_SYNC_BAISHOU_SETTINGS_PREFIX = '.baishou/settings/' as const

/** 根目录小窝覆写设置相对同步路径 */
export const VAULT_SETTINGS_OVERRIDES_SYNC_REL_PATH =
  `${INCREMENTAL_SYNC_BAISHOU_SETTINGS_PREFIX}${VAULT_SETTINGS_OVERRIDES_FILENAME}` as const

/** 仓内身份元数据文件名（必须跨设备同步；勿与 external_paths 一并排除） */
export const VAULT_IDENTITY_META_SYNC_FILENAME = 'vault.json' as const

/** 存储根下用户技能目录（跨端共享；桌面端不再只写 home） */
export const INCREMENTAL_SYNC_ROOT_AGENTS_SKILLS_PREFIX = '.agents/skills/' as const

/** @deprecated 使用 INCREMENTAL_SYNC_BAISHOU_SETTINGS_PREFIX */
export const INCREMENTAL_SYNC_BAISHOU_ALLOWLIST = [
  INCREMENTAL_SYNC_BAISHOU_SETTINGS_PREFIX
] as const

const SYNC_SKIP_DIR_NAMES = new Set(['node_modules', 'snapshots', 'temp', '.snapshots'])
const SYNC_SCAN_CONTROL_CHAR_RE = /[\x00-\x1f\x7f]/
const SYNC_SCAN_MAX_VIRTUAL_PATH_LENGTH = 1024

function normalizeRel(relativePath: string): string {
  return relativePath.replace(/\\/g, '/').replace(/^\//, '')
}

function getUnsafeScanVirtualPathReason(entryName: string, rel: string): string | null {
  if (!entryName || !rel) {
    return 'empty path'
  }
  if (rel.length > SYNC_SCAN_MAX_VIRTUAL_PATH_LENGTH) {
    return `path length ${rel.length} exceeds ${SYNC_SCAN_MAX_VIRTUAL_PATH_LENGTH}`
  }
  if (SYNC_SCAN_CONTROL_CHAR_RE.test(entryName) || SYNC_SCAN_CONTROL_CHAR_RE.test(rel)) {
    return 'contains control characters'
  }
  if (entryName !== entryName.trim() || rel !== rel.trim()) {
    return 'contains leading or trailing whitespace'
  }
  if (rel.endsWith('/') || rel.includes('//')) {
    return 'contains empty slash segment'
  }
  const segments = rel.split('/')
  for (const seg of segments) {
    if (!seg || seg === '.' || seg === '..' || seg !== seg.trim()) {
      return 'contains invalid or untrimmed path segment'
    }
  }
  return null
}

/** `<vault>/.baishou/vault.json` — 仓库稳定 ID 锚点，须纳入增量同步 */
export function isVaultIdentityMetaRelPath(relativePath: string): boolean {
  const rel = normalizeRel(relativePath)
  return rel.endsWith(`/.baishou/${VAULT_IDENTITY_META_SYNC_FILENAME}`)
}

/** `<vault>/Assistants/latte.json` — 空目录/新切兄弟目录冷启动默认生成的内置伙伴引导文件 */
export function isDefaultAssistantBootstrapRelPath(relativePath: string): boolean {
  const rel = normalizeRel(relativePath)
  const segments = rel.split('/')
  return (
    segments.length === 3 &&
    segments[0]!.length > 0 &&
    segments[1] === 'Assistants' &&
    segments[2]!.toLowerCase() === 'latte.json'
  )
}

function basenameFromRel(relativePath: string): string {
  const rel = normalizeRel(relativePath)
  return rel.split('/').pop() ?? rel
}

/** 存储根 `.agents/skills/`（用户技能，允许点目录例外） */
export function isRootAgentsSkillsTree(relativePath: string): boolean {
  const rel = normalizeRel(relativePath)
  return rel === '.agents/skills' || rel.startsWith(INCREMENTAL_SYNC_ROOT_AGENTS_SKILLS_PREFIX)
}

/** 旧版仓内设置：`<Vault>/.baishou/settings/*.json`（V1.5 已迁到根 `.baishou/settings/`） */
export function isLegacyVaultSettingsSyncPath(relativePath: string): boolean {
  const rel = normalizeRel(relativePath)
  return rel.includes('/.baishou/settings/') && rel.endsWith('.json')
}

/**
 * 旧端扫描不到、但新端必须保护的路径。
 * 用于：远端 manifest 漏掉这些条目时从实际远端对象恢复；首次同步无祖先时让远端优先。
 */
export function isIncrementalSyncProtectedRemotePath(relativePath: string): boolean {
  const rel = normalizeRel(relativePath)
  if (rel === 'vault_registry.json') return true
  if (isVaultIdentityMetaRelPath(rel)) return true
  if (isDefaultAssistantBootstrapRelPath(rel)) return true
  if (isLegacyVaultSettingsSyncPath(rel)) return true
  if (rel === '.baishou/settings' || rel.startsWith(INCREMENTAL_SYNC_BAISHOU_SETTINGS_PREFIX)) {
    const base = basenameFromRel(rel)
    return rel.endsWith('.json') && !base.endsWith('.tmp')
  }
  if (isRootAgentsSkillsTree(rel)) {
    const base = basenameFromRel(rel)
    if (base.startsWith('.')) return false
    if (
      isSqliteRuntimeSyncPath(rel) ||
      isJsonlShardsManifestSyncPath(rel) ||
      isIncrementalSyncConflictBackupPath(rel) ||
      isIncrementalSyncTempFilePath(rel)
    ) {
      return false
    }
    return true
  }
  return false
}

/** 增量同步冲突备份（*.conflict-<timestamp>.*），仅作本地删除前快照，不参与扫描与上传 */
export function isIncrementalSyncConflictBackupPath(relativePath: string): boolean {
  const base = basenameFromRel(relativePath)
  return /\.conflict-\d+/.test(base)
}

/** 原子写盘临时文件与分片下载临时文件（*.tmp），禁止参与增量同步扫描与合并 */
export function isIncrementalSyncTempFilePath(relativePath: string): boolean {
  const base = basenameFromRel(relativePath).toLowerCase()
  return base.endsWith('.tmp')
}

/** JSONL 分片的本机 pending-index 清单与已退役图谱 idmap 索引，禁止参与增量同步 */
export function isJsonlShardsManifestSyncPath(relativePath: string): boolean {
  const base = basenameFromRel(relativePath)
  return base === 'shards.manifest.json' || base === 'nodes.idmap.json'
}

/** 远端同步根 manifest 相对路径（仅精确匹配 `.baishou/manifest.json` 或根级历史 `manifest.json`，排除工作区/技能同名文件） */
export function isRemoteSyncManifestRelPath(relativePath: string): boolean {
  const rel = normalizeRel(relativePath)
  return rel === `.baishou/${SYNC_MANIFEST_FILENAME}` || rel === SYNC_MANIFEST_FILENAME
}

/** 从远端列举结果中选取同步根 manifest（优先 `.baishou/manifest.json`，回退根级 `manifest.json`） */
export function pickRemoteSyncManifestRecord<T extends { filename: string }>(
  files: readonly T[]
): T | undefined {
  let rootFallback: T | undefined
  for (const file of files) {
    const rel = normalizeRel(file.filename)
    if (rel === `.baishou/${SYNC_MANIFEST_FILENAME}`) {
      return file
    }
    if (rel === SYNC_MANIFEST_FILENAME && !rootFallback) {
      rootFallback = file
    }
  }
  return rootFallback
}

/** 已知运行时 SQLite 主库文件名（旧版 per-vault shadow 库也在此列） */
const KNOWN_RUNTIME_SQLITE_DB_NAMES = new Set([
  'baishou_agent.db',
  'knowledge.db',
  'shadow_index.db',
  'shadow_index_v2.db',
  'agent.db',
  'baishou.db'
])

/** 用户导入原文目录：这里的 `.db` 是用户资料，不是运行时库 */
const USER_CONTENT_SYNC_DIR_RE = /(?:^|\/)(Notebooks|Attachments)\//i

/**
 * SQLite 运行时附属文件与主库文件，禁止参与增量同步。
 * 主库只排除已知运行时库（含旧版 per-vault shadow 库）和 .baishou 内的库；
 * Notebooks/Attachments 里的用户 `.db` 源文件应正常同步。
 * WAL/SHM 等运行时附属文件仍全局排除。
 */
export function isSqliteRuntimeSyncPath(relativePath: string): boolean {
  const rel = normalizeRel(relativePath)
  const base = basenameFromRel(rel).toLowerCase()
  if (
    base.endsWith('.db-shm') ||
    base.endsWith('.db-wal') ||
    base.endsWith('.db-journal') ||
    base.endsWith('.probe')
  ) {
    return true
  }
  if (!base.endsWith('.db')) return false
  if (USER_CONTENT_SYNC_DIR_RE.test(rel)) return false
  if (rel.includes('/.baishou/') || rel.startsWith('.baishou/')) return true
  return KNOWN_RUNTIME_SQLITE_DB_NAMES.has(base)
}

function isBaishouSettingsTree(rel: string): boolean {
  return (
    rel === '.baishou/settings' ||
    rel.endsWith('/.baishou/settings') ||
    rel.includes('/.baishou/settings/') ||
    rel.startsWith(INCREMENTAL_SYNC_BAISHOU_SETTINGS_PREFIX)
  )
}

/**
 * 存储根下的 `.baishou/`：允许下降以扫描 `.baishou/settings/`（global scope），
 * 其它子树（manifest、sync-log）仍由后续规则排除。
 */
function isRootBaishouDirectory(rel: string, entryName: string): boolean {
  return entryName === '.baishou' && (rel === '.baishou' || rel === '')
}

/** 聊天背景图目录（设备本地偏好，不参与增量同步） */
export function isIncrementalSyncChatBackgroundPath(relativePath: string): boolean {
  const rel = normalizeRel(relativePath)
  return (
    rel === 'Attachments/backgrounds' ||
    rel.endsWith('/Attachments/backgrounds') ||
    rel.startsWith('Attachments/backgrounds/') ||
    rel.includes('/Attachments/backgrounds/')
  )
}

export function shouldScanIncrementalSyncDirectory(
  entryName: string,
  relativePath: string
): boolean {
  if (SYNC_SKIP_DIR_NAMES.has(entryName)) return false
  const rel = normalizeRel(relativePath)

  if (isIncrementalSyncChatBackgroundPath(rel)) {
    return false
  }

  // 根级 `.agents/skills/` 是用户技能的跨端共享目录，仅放行这一棵子树
  if (isRootAgentsSkillsTree(rel)) {
    if (entryName.startsWith('.')) return false
    const unsafeReason = getUnsafeScanVirtualPathReason(entryName, rel)
    if (unsafeReason) {
      console.warn(
        `[IncrementalSyncScan] Skipping unsafe directory (${unsafeReason}): ${JSON.stringify(rel)}`
      )
      return false
    }
    return true
  }
  if (entryName === '.agents' && (rel === '.agents' || rel === '')) {
    return true
  }
  if (rel.startsWith('.agents/') && !isRootAgentsSkillsTree(rel)) {
    return false
  }

  // V1.5：根级 `.baishou` 需可扫，否则 `.baishou/settings/` 进不了 manifest
  if (isRootBaishouDirectory(rel, entryName)) {
    return true
  }

  if (isBaishouSettingsTree(rel)) {
    if (SYNC_SKIP_DIR_NAMES.has(entryName)) return false
    const unsafeReason = getUnsafeScanVirtualPathReason(entryName, rel)
    if (unsafeReason) {
      console.warn(
        `[IncrementalSyncScan] Skipping unsafe directory (${unsafeReason}): ${JSON.stringify(rel)}`
      )
      return false
    }
    return true
  }

  if (entryName === '.baishou' && rel.endsWith('/.baishou')) {
    const unsafeReason = getUnsafeScanVirtualPathReason(entryName, rel)
    if (unsafeReason) {
      console.warn(
        `[IncrementalSyncScan] Skipping unsafe directory (${unsafeReason}): ${JSON.stringify(rel)}`
      )
      return false
    }
    return true
  }

  if (rel.includes('/.baishou/') && !isBaishouSettingsTree(rel)) {
    return false
  }

  if (rel.startsWith('.baishou/') && !isBaishouSettingsTree(rel)) {
    return false
  }

  if (entryName.startsWith('.')) {
    return false
  }

  const unsafeReason = getUnsafeScanVirtualPathReason(entryName, rel)
  if (unsafeReason) {
    console.warn(
      `[IncrementalSyncScan] Skipping unsafe directory (${unsafeReason}): ${JSON.stringify(rel)}`
    )
    return false
  }

  return true
}

export function shouldIncludeIncrementalSyncFile(entryName: string, relativePath: string): boolean {
  const rel = normalizeRel(relativePath)
  if (isIncrementalSyncChatBackgroundPath(rel) || isIncrementalSyncChatBackgroundPath(entryName)) {
    return false
  }
  if (isSqliteRuntimeSyncPath(rel)) {
    return false
  }
  if (isJsonlShardsManifestSyncPath(rel) || isJsonlShardsManifestSyncPath(entryName)) {
    return false
  }
  if (isIncrementalSyncConflictBackupPath(rel) || isIncrementalSyncConflictBackupPath(entryName)) {
    return false
  }
  if (isIncrementalSyncTempFilePath(rel) || isIncrementalSyncTempFilePath(entryName)) {
    return false
  }
  if (isRootAgentsSkillsTree(rel)) {
    if (entryName.startsWith('.')) return false
    const unsafeReason = getUnsafeScanVirtualPathReason(entryName, rel)
    if (unsafeReason) {
      console.warn(
        `[IncrementalSyncScan] Skipping unsafe file (${unsafeReason}): ${JSON.stringify(rel)}`
      )
      return false
    }
    return true
  }
  if (rel.startsWith('.agents/') || rel.includes('/.agents/')) return false
  if (isBaishouSettingsTree(rel)) {
    const allowed =
      rel.includes('/.baishou/settings/') ||
      rel.startsWith(INCREMENTAL_SYNC_BAISHOU_SETTINGS_PREFIX)
        ? rel.endsWith('.json') && !entryName.endsWith('.tmp')
        : false
    if (!allowed) return false
    const unsafeReason = getUnsafeScanVirtualPathReason(entryName, rel)
    if (unsafeReason) {
      console.warn(
        `[IncrementalSyncScan] Skipping unsafe file (${unsafeReason}): ${JSON.stringify(rel)}`
      )
      return false
    }
    return true
  }
  // 仓内 vault.json 必须同步（稳定 ID）；与设备本地的 external_paths.json 区分
  if (isVaultIdentityMetaRelPath(rel)) {
    const unsafeReason = getUnsafeScanVirtualPathReason(entryName, rel)
    if (unsafeReason) {
      console.warn(
        `[IncrementalSyncScan] Skipping unsafe file (${unsafeReason}): ${JSON.stringify(rel)}`
      )
      return false
    }
    return true
  }
  // external_paths.json 等其它 `.baishou/` 内容为设备本地或运行时数据，不参与跨设备增量同步
  if (rel.includes('/.baishou/') || rel.startsWith('.baishou/')) return false
  if (entryName.startsWith('.')) return false

  const unsafeReason = getUnsafeScanVirtualPathReason(entryName, rel)
  if (unsafeReason) {
    console.warn(
      `[IncrementalSyncScan] Skipping unsafe file (${unsafeReason}): ${JSON.stringify(rel)}`
    )
    return false
  }
  return true
}

/**
 * 规整同步顶层白名单工作区目录集合（大小写不敏感，兼容原始名与消毒名）。
 */
export function normalizeSyncWhitelistVaultDirSet(
  allowedVaultDirNames: ReadonlySet<string> | readonly string[]
): Set<string> {
  const out = new Set<string>()
  for (const raw of allowedVaultDirNames) {
    const trimmed = typeof raw === 'string' ? raw.trim() : ''
    if (!trimmed) continue
    out.add(trimmed.toLocaleLowerCase())
    out.add(sanitizeVaultRegistryDirName(trimmed).toLocaleLowerCase())
  }
  return out
}

/**
 * 严格白名单模式下的顶层路径守卫：
 * 存储根目录第一层仅放行 4 类内容，彻底隔离用户自行放置在根目录下的无关文件与文件夹：
 * 1. `vault_registry.json`（根目录唯一放行的散落文件）
 * 2. `.baishou/`（具体子项仍由 `.baishou/settings/*.json` 规则收口）
 * 3. `.agents/`（具体子项仍由 `.agents/skills/**` 规则收口）
 * 4. 注册表登记的小窝目录（`allowedVaultDirNames`）
 */
export function isPathAllowedBySyncVaultWhitelist(
  relativePath: string,
  isDirectory: boolean,
  allowedVaultDirNames: ReadonlySet<string> | readonly string[]
): boolean {
  const rel = normalizeRel(relativePath)
  if (!rel) return false
  const slashIdx = rel.indexOf('/')
  if (slashIdx === -1) {
    if (!isDirectory) {
      return rel === VAULT_REGISTRY_FILENAME
    }
    if (rel === '.baishou' || rel === '.agents') return true
    const allowedSet = normalizeSyncWhitelistVaultDirSet(allowedVaultDirNames)
    return allowedSet.has(rel.toLocaleLowerCase())
  }
  const topSegment = rel.slice(0, slashIdx)
  if (topSegment === '.baishou' || topSegment === '.agents') return true
  const allowedSet = normalizeSyncWhitelistVaultDirSet(allowedVaultDirNames)
  return allowedSet.has(topSegment.toLocaleLowerCase())
}

/** 带注册表白名单的目录扫描判定（未传白名单时兼容旧行为） */
export function shouldScanIncrementalSyncDirectoryWithWhitelist(
  entryName: string,
  relativePath: string,
  allowedVaultDirNames?: ReadonlySet<string> | readonly string[] | null
): boolean {
  if (
    allowedVaultDirNames != null &&
    !isPathAllowedBySyncVaultWhitelist(relativePath, true, allowedVaultDirNames)
  ) {
    return false
  }
  return shouldScanIncrementalSyncDirectory(entryName, relativePath)
}

/** 带注册表白名单的文件纳入判定（未传白名单时兼容旧行为） */
export function shouldIncludeIncrementalSyncFileWithWhitelist(
  entryName: string,
  relativePath: string,
  allowedVaultDirNames?: ReadonlySet<string> | readonly string[] | null
): boolean {
  if (
    allowedVaultDirNames != null &&
    !isPathAllowedBySyncVaultWhitelist(relativePath, false, allowedVaultDirNames)
  ) {
    return false
  }
  return shouldIncludeIncrementalSyncFile(entryName, relativePath)
}

/**
 * 从远端 manifest 的 `<Vault>/.baishou/vault.json` 条目兜底提取有效小窝目录名。
 * 当远端暂无法直接读取 `vault_registry.json` 时，可用于补齐合法远端小窝白名单。
 */
export function extractVaultDirNamesFromManifestVaultMeta(
  files: Record<string, unknown> | null | undefined
): Set<string> {
  const result = new Set<string>()
  if (!files) return result
  const suffix = `/.baishou/${VAULT_IDENTITY_META_SYNC_FILENAME}`
  for (const rawPath of Object.keys(files)) {
    const rel = normalizeRel(rawPath)
    if (!rel.endsWith(suffix)) continue
    const vaultDir = rel.slice(0, rel.length - suffix.length)
    if (!vaultDir || vaultDir.includes('/')) continue
    result.add(vaultDir)
  }
  return result
}

/** 判断相对路径是否为支持三向结构化 JSON 合并的系统元文件 */
export function isStructuredJsonMergeSyncPath(
  relativePath: string
): 'vault_registry' | 'vault_overrides' | null {
  const rel = normalizeRel(relativePath)
  if (rel === VAULT_REGISTRY_FILENAME) return 'vault_registry'
  if (rel === VAULT_SETTINGS_OVERRIDES_SYNC_REL_PATH) return 'vault_overrides'
  return null
}
