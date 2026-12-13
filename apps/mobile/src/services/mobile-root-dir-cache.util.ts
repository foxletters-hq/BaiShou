import type { IFileSystem } from '@baishou/core-mobile'

export const MOBILE_ROOT_VERIFY_TTL_MS = 60_000
export const MOBILE_ACTIVE_VAULT_NAME_TTL_MS = MOBILE_ROOT_VERIFY_TTL_MS

interface ActiveVaultNameCacheState {
  name?: string
  rootDir?: string
  resolvedAt?: number
  globalEpoch: number
  generation: number
  inFlightRootDir?: string
  inFlightPromise?: Promise<string>
}

interface VerifiedRootCacheEntry {
  verifiedPath?: string
  verifiedAt?: number
  noMediaEnsuredPath?: string
  inFlightPromise?: Promise<string>
  generation: number
  activeVault: ActiveVaultNameCacheState
}

export interface ActiveVaultNameResolution {
  name: string
  /** 仅当注册表成功解析且非空时为 true；缺失/异常回退值不落缓存，防止初始化前锁定默认名 */
  cacheable: boolean
}

let globalActiveVaultCacheEpoch = 0

/** 按 IFileSystem 实例隔离存储根与活跃仓缓存：forVault 共享同一缓存，单测不同 mock 互不干扰 */
const cacheByFileSystem = new WeakMap<IFileSystem, VerifiedRootCacheEntry>()

function getEntry(fs: IFileSystem): VerifiedRootCacheEntry {
  let entry = cacheByFileSystem.get(fs)
  if (!entry) {
    entry = {
      generation: 0,
      activeVault: {
        globalEpoch: globalActiveVaultCacheEpoch,
        generation: 0
      }
    }
    cacheByFileSystem.set(fs, entry)
  }
  return entry
}

function clearActiveVaultState(state: ActiveVaultNameCacheState): void {
  state.generation += 1
  state.globalEpoch = globalActiveVaultCacheEpoch
  state.name = undefined
  state.rootDir = undefined
  state.resolvedAt = undefined
  state.inFlightRootDir = undefined
  state.inFlightPromise = undefined
}

export function getCachedVerifiedRoot(fs: IFileSystem, now = Date.now()): string | null {
  const entry = cacheByFileSystem.get(fs)
  if (!entry?.verifiedPath || entry.verifiedAt == null) return null
  if (now - entry.verifiedAt >= MOBILE_ROOT_VERIFY_TTL_MS) return null
  return entry.verifiedPath
}

export function setCachedVerifiedRoot(fs: IFileSystem, rootPath: string, now = Date.now()): void {
  const entry = getEntry(fs)
  entry.verifiedPath = rootPath
  entry.verifiedAt = now
}

export function invalidateCachedVerifiedRoot(fs: IFileSystem, clearNoMedia = false): void {
  const entry = cacheByFileSystem.get(fs)
  if (!entry) return
  entry.generation += 1
  entry.verifiedPath = undefined
  entry.verifiedAt = undefined
  entry.inFlightPromise = undefined
  if (clearNoMedia) {
    entry.noMediaEnsuredPath = undefined
  }
  clearActiveVaultState(entry.activeVault)
}

export function getCachedActiveVaultName(
  fs: IFileSystem,
  rootDir: string,
  now = Date.now()
): string | null {
  const state = cacheByFileSystem.get(fs)?.activeVault
  if (!state?.name || state.resolvedAt == null) return null
  if (state.globalEpoch !== globalActiveVaultCacheEpoch) return null
  if (state.rootDir !== rootDir) return null
  if (now - state.resolvedAt >= MOBILE_ACTIVE_VAULT_NAME_TTL_MS) return null
  return state.name
}

export function invalidateCachedActiveVaultName(fs: IFileSystem): void {
  const entry = cacheByFileSystem.get(fs)
  if (!entry) return
  clearActiveVaultState(entry.activeVault)
}

export function invalidateAllCachedActiveVaultNames(): void {
  globalActiveVaultCacheEpoch += 1
}

/**
 * 进程内缓存并合并并发 getActiveVaultName() 解析：
 * 命中时直接返回内存值，避免每次路径解析重复读取 vault_registry.json 与 AsyncStorage；
 * 切仓/切存储根/同步失效时通过代际校验丢弃在途陈旧结果。
 */
export function resolveActiveVaultNameWithCache(
  fs: IFileSystem,
  rootDir: string,
  loader: () => Promise<ActiveVaultNameResolution>,
  now = Date.now()
): Promise<string> {
  const cached = getCachedActiveVaultName(fs, rootDir, now)
  if (cached) return Promise.resolve(cached)

  const state = getEntry(fs).activeVault
  if (
    state.inFlightPromise &&
    state.inFlightRootDir === rootDir &&
    state.globalEpoch === globalActiveVaultCacheEpoch
  ) {
    return state.inFlightPromise
  }

  const gen = state.generation
  const globalEpoch = globalActiveVaultCacheEpoch
  const promise = loader()
    .then((resolved) => {
      if (
        resolved.cacheable &&
        state.generation === gen &&
        globalActiveVaultCacheEpoch === globalEpoch
      ) {
        state.name = resolved.name
        state.rootDir = rootDir
        state.resolvedAt = Date.now()
        state.globalEpoch = globalEpoch
      }
      return resolved.name
    })
    .finally(() => {
      if (state.inFlightPromise === promise) {
        state.inFlightPromise = undefined
        state.inFlightRootDir = undefined
      }
    })
  state.inFlightPromise = promise
  state.inFlightRootDir = rootDir
  state.globalEpoch = globalEpoch
  return promise
}

/**
 * 合并同一时刻并发的 getRootDirectory() 可写性探测，避免多处冷启动并发争抢创建/删除同一个 .write_test。
 * 若探测期间发生 updateRootDirectory/invalidate，代数不匹配时不回写过期结果。
 */
export function resolveRootWithInFlightDedup(
  fs: IFileSystem,
  loader: () => Promise<string>,
  now = Date.now()
): Promise<string> {
  const cached = getCachedVerifiedRoot(fs, now)
  if (cached) return Promise.resolve(cached)

  const entry = getEntry(fs)
  if (entry.inFlightPromise) {
    return entry.inFlightPromise
  }

  const gen = entry.generation
  const promise = loader()
    .then((resolved) => {
      if (entry.generation === gen) {
        entry.verifiedPath = resolved
        entry.verifiedAt = Date.now()
      }
      return resolved
    })
    .finally(() => {
      if (entry.inFlightPromise === promise) {
        entry.inFlightPromise = undefined
      }
    })
  entry.inFlightPromise = promise
  return promise
}

export function isRootNoMediaEnsured(fs: IFileSystem, rootPath: string): boolean {
  return cacheByFileSystem.get(fs)?.noMediaEnsuredPath === rootPath
}

export function markRootNoMediaEnsured(fs: IFileSystem, rootPath: string): void {
  getEntry(fs).noMediaEnsuredPath = rootPath
}
