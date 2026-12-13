import { constants as fsConstants } from 'node:fs'
import * as fs from 'node:fs/promises'
import * as path from 'node:path'
import { VAULT_EXTERNAL_PATHS_FILE } from '@baishou/core/shared'

interface StatValidatedJsonCache<T> {
  filePath: string
  mtimeMs: number
  size: number
  value: T
}

interface VerifiedRootCacheEntry {
  key: string
  resolvedRoot: string
  expiresAt: number
}

const VERIFIED_ROOT_TTL_MS = 5_000
export const ENSURED_DIR_TTL_MS = 5_000
const MAX_ENSURED_DIRS = 256
const MAX_EXTERNAL_PATHS_CACHE = 32

export interface CachedVaultRegistryEntry {
  id?: string
  name?: string
  lastAccessedAt?: string | number | Date
}

let settingsJsonCache: StatValidatedJsonCache<Record<string, unknown>> | null = null
let registryJsonCache: StatValidatedJsonCache<CachedVaultRegistryEntry[]> | null = null
let verifiedRootCache: VerifiedRootCacheEntry | null = null
const ensuredDirs = new Map<string, number>()
const externalPathsCache = new Map<string, StatValidatedJsonCache<object>>()
const extraInvalidators = new Set<() => void>()

export function registerDesktopPathCacheInvalidator(fn: () => void): void {
  extraInvalidators.add(fn)
}

/** 清空全部桌面路径与目录存在性缓存（切换/增删改小窝、更换存储根、同步完成或测试隔离时调用） */
export function invalidateDesktopPathCaches(): void {
  settingsJsonCache = null
  registryJsonCache = null
  verifiedRootCache = null
  ensuredDirs.clear()
  externalPathsCache.clear()
  for (const fn of extraInvalidators) {
    fn()
  }
}

export function invalidateDesktopExternalPathsCache(sysDir?: string): void {
  if (!sysDir) {
    externalPathsCache.clear()
    return
  }
  externalPathsCache.delete(path.normalize(sysDir))
}

/**
 * 读取并解析 JSON 对象文件：通过 `stat(mtimeMs, size)` 校验缓存一致性。
 * - 热路径免 `open/readFile + JSON.parse`；
 * - 任何外部或测试进程改写文件都会改变 `mtimeMs/size`，保证零脏读。
 */
export async function readCachedSettingsJson(filePath: string): Promise<Record<string, unknown>> {
  const norm = path.normalize(filePath)
  try {
    const st = await fs.stat(norm)
    if (
      settingsJsonCache &&
      settingsJsonCache.filePath === norm &&
      settingsJsonCache.mtimeMs === st.mtimeMs &&
      settingsJsonCache.size === st.size
    ) {
      return { ...settingsJsonCache.value }
    }
    const raw = await fs.readFile(norm, 'utf-8')
    const parsed = JSON.parse(raw)
    const obj =
      parsed && typeof parsed === 'object' && !Array.isArray(parsed)
        ? (parsed as Record<string, unknown>)
        : {}
    settingsJsonCache = {
      filePath: norm,
      mtimeMs: st.mtimeMs,
      size: st.size,
      value: obj
    }
    return { ...obj }
  } catch {
    if (settingsJsonCache?.filePath === norm) {
      settingsJsonCache = null
    }
    return {}
  }
}

/** 写通更新 settings JSON 缓存，并在失败时保守清空 */
export async function writeCachedSettingsJson(
  filePath: string,
  settings: Record<string, unknown>
): Promise<void> {
  const norm = path.normalize(filePath)
  await fs.writeFile(norm, JSON.stringify(settings, null, 2), 'utf-8')
  try {
    const st = await fs.stat(norm)
    settingsJsonCache = {
      filePath: norm,
      mtimeMs: st.mtimeMs,
      size: st.size,
      value: { ...settings }
    }
  } catch {
    settingsJsonCache = null
  }
  verifiedRootCache = null
}

/** 通过 `stat(mtimeMs, size)` 缓存 `vault_registry.json` 数组，避免每次路径解析重复读盘与反序列化 */
export async function readCachedVaultRegistryEntries(
  registryFile: string
): Promise<CachedVaultRegistryEntry[]> {
  const norm = path.normalize(registryFile)
  try {
    const st = await fs.stat(norm)
    if (
      registryJsonCache &&
      registryJsonCache.filePath === norm &&
      registryJsonCache.mtimeMs === st.mtimeMs &&
      registryJsonCache.size === st.size
    ) {
      return registryJsonCache.value
    }
    const raw = await fs.readFile(norm, 'utf-8')
    const parsed = JSON.parse(raw)
    const arr = Array.isArray(parsed) ? (parsed as CachedVaultRegistryEntry[]) : []
    registryJsonCache = {
      filePath: norm,
      mtimeMs: st.mtimeMs,
      size: st.size,
      value: arr
    }
    return arr
  } catch {
    if (registryJsonCache?.filePath === norm) {
      registryJsonCache = null
    }
    return []
  }
}

/** 轻量目录确保：带短 TTL（5s）缓存已成功创建目录，兼顾突发零重复 `mkdir` 与外部删目录快速自愈 */
export async function ensureDesktopDirCached(dirPath: string): Promise<void> {
  const norm = path.normalize(dirPath)
  const now = Date.now()
  const expiresAt = ensuredDirs.get(norm)
  if (expiresAt !== undefined && now < expiresAt) return
  await fs.mkdir(norm, { recursive: true })
  if (ensuredDirs.size >= MAX_ENSURED_DIRS && !ensuredDirs.has(norm)) {
    for (const [key, exp] of ensuredDirs) {
      if (now >= exp) {
        ensuredDirs.delete(key)
      }
    }
    if (ensuredDirs.size >= MAX_ENSURED_DIRS) {
      ensuredDirs.clear()
    }
  }
  ensuredDirs.set(norm, now + ENSURED_DIR_TTL_MS)
}

/** 带 5s 短 TTL 的可写根路径校验缓存，避免高频路径查询重复 `mkdir + access` */
export async function resolveVerifiedDesktopRoot(
  customPath: string | null,
  fallbackRootDir: string,
  onRootVerified?: (rootDir: string) => void
): Promise<string> {
  const trimmedCustom = customPath?.trim() || ''
  const cacheKey = `${trimmedCustom}||${path.normalize(fallbackRootDir)}`
  const now = Date.now()
  if (
    verifiedRootCache &&
    verifiedRootCache.key === cacheKey &&
    now < verifiedRootCache.expiresAt
  ) {
    return verifiedRootCache.resolvedRoot
  }

  if (trimmedCustom) {
    try {
      await ensureDesktopDirCached(trimmedCustom)
      await fs.access(trimmedCustom, fsConstants.R_OK | fsConstants.W_OK)
      onRootVerified?.(trimmedCustom)
      verifiedRootCache = {
        key: cacheKey,
        resolvedRoot: trimmedCustom,
        expiresAt: now + VERIFIED_ROOT_TTL_MS
      }
      return trimmedCustom
    } catch (e) {
      console.warn(
        `StoragePathService: Custom path ${trimmedCustom} is not writable, falling back to default:`,
        e
      )
    }
  }

  await ensureDesktopDirCached(fallbackRootDir)
  onRootVerified?.(fallbackRootDir)
  verifiedRootCache = {
    key: cacheKey,
    resolvedRoot: fallbackRootDir,
    expiresAt: now + VERIFIED_ROOT_TTL_MS
  }
  return fallbackRootDir
}

/** 缓存 `.baishou/external_paths.json`（按 `stat(mtimeMs, size)` 强一致校验，文件缺失直接返回空对象零脏读） */
export async function readCachedExternalPaths<T extends object>(
  sysDir: string,
  loader: () => Promise<T>
): Promise<T> {
  const normSys = path.normalize(sysDir)
  const filePath = path.join(normSys, VAULT_EXTERNAL_PATHS_FILE)
  const cached = externalPathsCache.get(normSys)

  try {
    const st = await fs.stat(filePath)
    if (cached && cached.mtimeMs === st.mtimeMs && cached.size === st.size) {
      return cached.value as T
    }
    const loaded = await loader()
    if (externalPathsCache.size >= MAX_EXTERNAL_PATHS_CACHE) {
      externalPathsCache.clear()
    }
    externalPathsCache.set(normSys, {
      filePath,
      mtimeMs: st.mtimeMs,
      size: st.size,
      value: loaded
    })
    return loaded
  } catch {
    if (cached) {
      externalPathsCache.delete(normSys)
    }
    return {} as T
  }
}
