/**
 * 增量同步收尾：从本次真实从远端下载的相对路径清单中提取受信任的远端小窝目录名，
 * 并在「全新空默认 Personal 占位小窝首次拉取异名主力小窝」场景下做安全自动切换决策。
 *
 * 设计约束：
 * - 只信任本次远端 `downloaded` 列表，绝不扫描或收编本地磁盘上用户自行放置的无关文件夹，
 *   完整保留 2.0 严格白名单模式（`strictMode`）的防污染能力。
 */

/** 存储根下不作为工作区目录的系统保留文件夹名（@baishou/shared 与 @baishou/core 共用单一来源） */
export const ROOT_VAULT_SKIP_DIR_NAMES: ReadonlySet<string> = new Set([
  'AI',
  'node_modules',
  'snapshots',
  'temp',
  '.snapshots',
  'config',
  'assistant_avatars',
  'database',
  'user-data',
  'Journals',
  'Archives',
  'Summaries',
  'Assistants',
  'Attachments',
  'Sessions',
  'Memory',
  'Graph',
  'Notebooks',
  'Backups',
  'Emojis',
  'avatars',
  '.trash',
  '.git',
  '.obsidian'
])

/** 默认新建占位小窝名称 */
export const DEFAULT_PLACEHOLDER_VAULT_NAME = 'Personal' as const

const RESERVED_SYNC_SCOPES = new Set(['__root__', '__unknown__'])
const INVALID_REMOTE_VAULT_NAME_RE = /[\\/:%#?*\x00-\x1f\x7f]/

export interface DownloadedRemoteVaultStat {
  vaultName: string
  /** 本次 downloaded 中落在该小窝下的总文件数 */
  totalFiles: number
  /** 本次 downloaded 中落在该小窝下的业务文件数（排除 `.baishou/` 等隐藏元数据文件） */
  businessFiles: number
}

export interface SelectAutoSwitchVaultParams {
  /** 当前活跃小窝名称 */
  activeVaultName: string | null | undefined
  /** 本次同步通过 downloaded 新注册的远端小窝名称列表 */
  newlyRegisteredVaults: readonly string[]
  /** 本次同步实际从远端下载的相对路径列表 */
  downloadedPaths: readonly string[]
  /** 调用方确认当前活跃小窝在本地确实处于全新空白占位状态 */
  isActiveVaultEmptyPlaceholder: boolean
}

function normalizeSyncRelPath(rawPath: string): string {
  return rawPath.replace(/\\/g, '/').replace(/^\/+/, '').trim()
}

function isValidRemoteVaultTopDir(topDir: string): boolean {
  if (!topDir) return false
  if (topDir === '.' || topDir === '..') return false
  if (topDir.startsWith('.')) return false
  if (RESERVED_SYNC_SCOPES.has(topDir)) return false
  if (ROOT_VAULT_SKIP_DIR_NAMES.has(topDir)) return false
  if (INVALID_REMOTE_VAULT_NAME_RE.test(topDir)) return false
  return true
}

function isVaultBusinessSubPath(subPath: string): boolean {
  const firstSegment = subPath.split('/')[0]?.trim() ?? ''
  if (!firstSegment) return false
  // 排除小窝内部隐藏元数据与版本控制目录（如 `.baishou/vault.json`、`.git/...`、`.DS_Store`）
  return !firstSegment.startsWith('.')
}

/**
 * 从本次远端 `downloaded` 相对路径列表中提取所有合法顶层小窝及其下载文件统计。
 * 严格过滤根文件、`__root__`、`__unknown__`、`.` 开头隐藏目录、以及 `ROOT_VAULT_SKIP_DIR_NAMES`。
 */
export function extractDownloadedRemoteVaultStats(
  downloadedPaths: readonly string[]
): DownloadedRemoteVaultStat[] {
  const statsByKey = new Map<string, DownloadedRemoteVaultStat>()

  for (const rawPath of downloadedPaths) {
    if (typeof rawPath !== 'string') continue
    const normalized = normalizeSyncRelPath(rawPath)
    if (!normalized) continue
    const slashIdx = normalized.indexOf('/')
    // 根文件（不含 `/`）不属于任何小窝目录
    if (slashIdx <= 0) continue

    const topDir = normalized.slice(0, slashIdx).trim()
    const subPath = normalized.slice(slashIdx + 1).trim()
    if (!subPath || !isValidRemoteVaultTopDir(topDir)) continue

    const key = topDir.toLocaleLowerCase()
    let entry = statsByKey.get(key)
    if (!entry) {
      entry = { vaultName: topDir, totalFiles: 0, businessFiles: 0 }
      statsByKey.set(key, entry)
    }
    entry.totalFiles += 1
    if (isVaultBusinessSubPath(subPath)) {
      entry.businessFiles += 1
    }
  }

  return [...statsByKey.values()].sort((a, b) => {
    if (b.totalFiles !== a.totalFiles) return b.totalFiles - a.totalFiles
    if (b.businessFiles !== a.businessFiles) return b.businessFiles - a.businessFiles
    return a.vaultName.localeCompare(b.vaultName)
  })
}

/**
 * 从本次远端 `downloaded` 相对路径列表中提取去重后的合法顶层小窝目录名。
 */
export function extractDownloadedRemoteVaultNames(downloadedPaths: readonly string[]): string[] {
  return extractDownloadedRemoteVaultStats(downloadedPaths).map((item) => item.vaultName)
}

/**
 * 判断本次 `downloaded` 列表中是否包含归属指定小窝的业务文件（不含 `.baishou/vault.json` 等隐藏元文件）。
 */
export function hasDownloadedBusinessFilesForVault(
  downloadedPaths: readonly string[],
  vaultName: string
): boolean {
  const targetKey = vaultName.trim().toLocaleLowerCase()
  if (!targetKey) return false
  const stats = extractDownloadedRemoteVaultStats(downloadedPaths)
  const hit = stats.find((item) => item.vaultName.toLocaleLowerCase() === targetKey)
  return Boolean(hit && hit.businessFiles > 0)
}

/**
 * 判断是否满足「空默认占位 Personal 小窝首次拉取远端异名主力小窝」的全部严格安全条件，
 * 若满足则返回本次下载文件数最多的新注册小窝名，否则返回 `null`。
 */
export function selectAutoSwitchVaultAfterIncrementalSync(
  params: SelectAutoSwitchVaultParams
): string | null {
  const activeName = params.activeVaultName?.trim() ?? ''
  if (activeName !== DEFAULT_PLACEHOLDER_VAULT_NAME) return null
  if (!params.isActiveVaultEmptyPlaceholder) return null
  if (params.newlyRegisteredVaults.length === 0) return null

  const placeholderKey = DEFAULT_PLACEHOLDER_VAULT_NAME.toLocaleLowerCase()
  const newlyRegisteredByKey = new Map<string, string>()
  for (const rawName of params.newlyRegisteredVaults) {
    const trimmed = rawName.trim()
    if (!trimmed) continue
    const key = trimmed.toLocaleLowerCase()
    if (key === placeholderKey) continue
    if (!newlyRegisteredByKey.has(key)) {
      newlyRegisteredByKey.set(key, trimmed)
    }
  }
  if (newlyRegisteredByKey.size === 0) return null

  const stats = extractDownloadedRemoteVaultStats(params.downloadedPaths)
  const personalStat = stats.find((item) => item.vaultName.toLocaleLowerCase() === placeholderKey)
  if (personalStat && personalStat.businessFiles > 0) {
    return null
  }

  for (const stat of stats) {
    const key = stat.vaultName.toLocaleLowerCase()
    const registeredName = newlyRegisteredByKey.get(key)
    if (!registeredName) continue
    if (stat.businessFiles <= 0) continue
    return registeredName
  }

  return null
}
