import { describe, expect, it, vi } from 'vitest'
import type { IFileSystem } from '@baishou/core-mobile'
import {
  getCachedActiveVaultName,
  getCachedVerifiedRoot,
  invalidateAllCachedActiveVaultNames,
  invalidateCachedActiveVaultName,
  invalidateCachedVerifiedRoot,
  isRootNoMediaEnsured,
  markRootNoMediaEnsured,
  MOBILE_ACTIVE_VAULT_NAME_TTL_MS,
  MOBILE_ROOT_VERIFY_TTL_MS,
  resolveActiveVaultNameWithCache,
  resolveRootWithInFlightDedup,
  setCachedVerifiedRoot
} from '../mobile-root-dir-cache.util'

describe('mobile-root-dir-cache.util', () => {
  it('caches verified root per IFileSystem within TTL and expires afterwards', () => {
    const fsA = {} as IFileSystem
    const fsB = {} as IFileSystem

    setCachedVerifiedRoot(fsA, '/storage/emulated/124/0312', 1_000)

    expect(getCachedVerifiedRoot(fsA, 1_000 + MOBILE_ROOT_VERIFY_TTL_MS - 1)).toBe(
      '/storage/emulated/124/0312'
    )
    expect(getCachedVerifiedRoot(fsB, 1_000)).toBeNull()
    expect(getCachedVerifiedRoot(fsA, 1_000 + MOBILE_ROOT_VERIFY_TTL_MS)).toBeNull()
  })

  it('invalidates cached root and optionally resets noMedia marker tracking', () => {
    const fs = {} as IFileSystem
    setCachedVerifiedRoot(fs, '/storage/emulated/0/BaiShou_Root', 5_000)
    markRootNoMediaEnsured(fs, '/storage/emulated/0/BaiShou_Root')

    invalidateCachedVerifiedRoot(fs, false)
    expect(getCachedVerifiedRoot(fs, 5_001)).toBeNull()
    expect(isRootNoMediaEnsured(fs, '/storage/emulated/0/BaiShou_Root')).toBe(true)

    invalidateCachedVerifiedRoot(fs, true)
    expect(isRootNoMediaEnsured(fs, '/storage/emulated/0/BaiShou_Root')).toBe(false)
  })

  it('deduplicates concurrent root probes and ignores stale completion after invalidation', async () => {
    const fs = {} as IFileSystem
    let resolveFirst!: (value: string) => void
    const loader = vi.fn(
      () =>
        new Promise<string>((resolve) => {
          resolveFirst = resolve
        })
    )

    const p1 = resolveRootWithInFlightDedup(fs, loader)
    const p2 = resolveRootWithInFlightDedup(fs, loader)
    expect(loader).toHaveBeenCalledTimes(1)

    resolveFirst('/storage/emulated/0/BaiShou_Root')
    await expect(Promise.all([p1, p2])).resolves.toEqual([
      '/storage/emulated/0/BaiShou_Root',
      '/storage/emulated/0/BaiShou_Root'
    ])
    expect(getCachedVerifiedRoot(fs)).toBe('/storage/emulated/0/BaiShou_Root')

    // 若探测进行中发生目录切换失效，旧探测完成不得污染新缓存
    invalidateCachedVerifiedRoot(fs, true)
    let resolveStale!: (value: string) => void
    const stalePromise = resolveRootWithInFlightDedup(
      fs,
      () =>
        new Promise<string>((resolve) => {
          resolveStale = resolve
        })
    )
    invalidateCachedVerifiedRoot(fs, true)
    resolveStale('/storage/emulated/0/OldRoot')
    await stalePromise
    expect(getCachedVerifiedRoot(fs)).toBeNull()
  })

  it('caches active vault name per IFileSystem/rootDir, deduplicates concurrent reads, and discards stale completions on invalidation', async () => {
    const fs = {} as IFileSystem
    let resolveFirst!: (value: { name: string; cacheable: boolean }) => void
    const loader = vi.fn(
      () =>
        new Promise<{ name: string; cacheable: boolean }>((resolve) => {
          resolveFirst = resolve
        })
    )

    const p1 = resolveActiveVaultNameWithCache(fs, '/storage/rootA', loader, 1_000)
    const p2 = resolveActiveVaultNameWithCache(fs, '/storage/rootA', loader, 1_000)
    expect(loader).toHaveBeenCalledTimes(1)

    resolveFirst({ name: 'Work', cacheable: true })
    await expect(Promise.all([p1, p2])).resolves.toEqual(['Work', 'Work'])
    expect(getCachedActiveVaultName(fs, '/storage/rootA')).toBe('Work')
    expect(getCachedActiveVaultName(fs, '/storage/rootB')).toBeNull()

    // TTL 过期后失效
    const expiredNow = Date.now() + MOBILE_ACTIVE_VAULT_NAME_TTL_MS + 10
    expect(getCachedActiveVaultName(fs, '/storage/rootA', expiredNow)).toBeNull()

    // 切仓/根缓存失效后自动清掉活跃仓缓存
    invalidateCachedVerifiedRoot(fs, false)
    expect(getCachedActiveVaultName(fs, '/storage/rootA')).toBeNull()

    // 在途读盘期间发生全局/单实例失效时，旧结果不得写回缓存
    let resolveStale!: (value: { name: string; cacheable: boolean }) => void
    const staleTask = resolveActiveVaultNameWithCache(
      fs,
      '/storage/rootA',
      () =>
        new Promise((resolve) => {
          resolveStale = resolve
        })
    )
    invalidateCachedActiveVaultName(fs)
    resolveStale({ name: 'OldVault', cacheable: true })
    await staleTask
    expect(getCachedActiveVaultName(fs, '/storage/rootA')).toBeNull()

    // cacheable=false 的回退值（如注册表尚未创建）不落缓存
    const fallbackName = await resolveActiveVaultNameWithCache(fs, '/storage/rootA', async () => ({
      name: 'Personal',
      cacheable: false
    }))
    expect(fallbackName).toBe('Personal')
    expect(getCachedActiveVaultName(fs, '/storage/rootA')).toBeNull()

    // 全局 epoch 失效清理所有实例缓存
    await resolveActiveVaultNameWithCache(fs, '/storage/rootA', async () => ({
      name: 'Study',
      cacheable: true
    }))
    expect(getCachedActiveVaultName(fs, '/storage/rootA')).toBe('Study')
    invalidateAllCachedActiveVaultNames()
    expect(getCachedActiveVaultName(fs, '/storage/rootA')).toBeNull()
  })
})
