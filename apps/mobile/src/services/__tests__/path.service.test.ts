import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { IFileSystem } from '@baishou/core-mobile'

const {
  asyncStorageStore,
  mockAsyncStorageGetItem,
  mockAsyncStorageSetItem,
  mockInvalidateAutoHealRootCache,
  busListeners
} = vi.hoisted(() => {
  const store = new Map<string, string>()
  return {
    asyncStorageStore: store,
    mockAsyncStorageGetItem: vi.fn(async (key: string) => store.get(key) ?? null),
    mockAsyncStorageSetItem: vi.fn(async (key: string, value: string) => {
      store.set(key, value)
    }),
    mockInvalidateAutoHealRootCache: vi.fn(),
    busListeners: new Set<(event: { domain: string; action: string }) => void>()
  }
})

vi.mock('react-native', () => ({
  Platform: { OS: 'ios' }
}))

vi.mock('@react-native-async-storage/async-storage', () => ({
  default: {
    getItem: (...args: [string]) => mockAsyncStorageGetItem(...args),
    setItem: (...args: [string, string]) => mockAsyncStorageSetItem(...args)
  }
}))

vi.mock('@baishou/core-mobile', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@baishou/core-mobile')>()
  return {
    ...actual,
    domainMutationBus: {
      subscribe: (listener: (event: { domain: string; action: string }) => void) => {
        busListeners.add(listener)
        return () => busListeners.delete(listener)
      }
    }
  }
})

vi.mock('../mobile-app-paths', () => ({
  getAppDocumentDirectory: () => '/sandbox/Documents/'
}))

vi.mock('../mobile-vault-auto-heal.service', () => ({
  invalidateAutoHealRootCache: (...args: unknown[]) => mockInvalidateAutoHealRootCache(...args)
}))

const { MobileStoragePathService } = await import('../path.service')

function createMockFs(initialFiles: Record<string, string> = {}) {
  const files = new Map<string, string>(Object.entries(initialFiles))
  const dirs = new Set<string>(['/root', '/rootA', '/rootB', '/sandbox/Documents/Vaults'])
  const fs: IFileSystem = {
    exists: vi.fn(async (p: string) => {
      const norm = p.replace(/\/+$/, '')
      return files.has(norm) || dirs.has(norm)
    }),
    mkdir: vi.fn(async (p: string) => {
      dirs.add(p.replace(/\/+$/, ''))
    }),
    readFile: vi.fn(async (p: string) => {
      const norm = p.replace(/\/+$/, '')
      const content = files.get(norm)
      if (content === undefined) {
        throw Object.assign(new Error(`ENOENT: ${p}`), { code: 'ENOENT' })
      }
      return content
    }),
    writeFile: vi.fn(async (p: string, data: string) => {
      files.set(p.replace(/\/+$/, ''), data)
    }),
    appendFile: vi.fn(async () => {}),
    copyFile: vi.fn(async () => {}),
    unlink: vi.fn(async (p: string) => {
      files.delete(p.replace(/\/+$/, ''))
    }),
    readdir: vi.fn(async () => []),
    stat: vi.fn(async () => ({ isFile: true, isDirectory: false, size: 1, mtimeMs: 1000 })),
    rename: vi.fn(async () => {}),
    rm: vi.fn(async () => {})
  }
  return { fs, files, dirs }
}

describe('MobileStoragePathService active vault cache & root invalidation', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    asyncStorageStore.clear()
  })

  it('caches getActiveVaultName across repeated path resolutions and invalidates on setLocalActiveVaultId and updateRootDirectory', async () => {
    asyncStorageStore.set('baishou_custom_storage_root', '/rootA')
    asyncStorageStore.set('baishou_active_vault_id', 'vlt_work')

    const { fs, files } = createMockFs({
      '/rootA/vault_registry.json': JSON.stringify([
        { id: 'vlt_personal', name: 'Personal', lastAccessedAt: '2026-01-01T00:00:00.000Z' },
        { id: 'vlt_work', name: 'Work', lastAccessedAt: '2026-01-02T00:00:00.000Z' }
      ]),
      '/rootB/vault_registry.json': JSON.stringify([
        { id: 'vlt_studio', name: 'Studio', lastAccessedAt: '2026-01-03T00:00:00.000Z' }
      ])
    })

    const pathService = new MobileStoragePathService(fs)

    // 首次解析读取一次 vault_registry.json + AsyncStorage
    expect(await pathService.getActiveVaultNameForContext()).toBe('Work')
    const initialRegistryReads = (fs.readFile as ReturnType<typeof vi.fn>).mock.calls.filter(
      ([p]) => String(p).endsWith('/vault_registry.json')
    ).length
    const initialActiveIdReads = mockAsyncStorageGetItem.mock.calls.filter(
      ([k]) => k === 'baishou_active_vault_id'
    ).length
    expect(initialRegistryReads).toBe(1)
    expect(initialActiveIdReads).toBe(1)

    // 连续解析多个业务子目录全部命中内存缓存，零额外 vault_registry.json 读盘与 AsyncStorage 读取
    expect(await pathService.getSessionsBaseDirectory()).toBe('/rootA/Work/Sessions')
    expect(await pathService.getMemoryBaseDirectory()).toBe('/rootA/Work/Memory')
    expect(await pathService.getGraphBaseDirectory()).toBe('/rootA/Work/Graph')
    expect(await pathService.getAssistantsBaseDirectory()).toBe('/rootA/Work/Assistants')

    const cachedRegistryReads = (fs.readFile as ReturnType<typeof vi.fn>).mock.calls.filter(([p]) =>
      String(p).endsWith('/vault_registry.json')
    ).length
    const cachedActiveIdReads = mockAsyncStorageGetItem.mock.calls.filter(
      ([k]) => k === 'baishou_active_vault_id'
    ).length
    expect(cachedRegistryReads).toBe(1)
    expect(cachedActiveIdReads).toBe(1)

    // 切换本机活跃小窝 ID -> 精准失效缓存并立刻解析为 Personal
    await pathService.setLocalActiveVaultId('vlt_personal')
    expect(await pathService.getActiveVaultNameForContext()).toBe('Personal')
    expect(await pathService.getSessionsBaseDirectory()).toBe('/rootA/Personal/Sessions')

    // 切换存储根 -> 同时失效根缓存、活跃仓缓存与自愈干净缓存
    await pathService.updateRootDirectory('/rootB')
    expect(mockInvalidateAutoHealRootCache).toHaveBeenCalledTimes(1)
    expect(await pathService.getActiveVaultNameForContext()).toBe('Studio')

    // 收到同步完成领域事件 -> 失效活跃仓缓存以反映远端改名
    files.set(
      '/rootB/vault_registry.json',
      JSON.stringify([
        { id: 'vlt_studio', name: 'StudioRenamed', lastAccessedAt: '2026-01-04T00:00:00.000Z' }
      ])
    )
    for (const listener of busListeners) {
      listener({ domain: 'sync', action: 'resync-complete' })
    }
    expect(await pathService.getActiveVaultNameForContext()).toBe('StudioRenamed')
  })

  it('does not cache missing-registry Personal fallback and avoids duplicate ensureDir(vaultDir) in getJournalsBaseDirectory', async () => {
    asyncStorageStore.set('baishou_custom_storage_root', '/rootA')
    const { fs, files } = createMockFs()
    const pathService = new MobileStoragePathService(fs)

    // 尚未生成 vault_registry.json 时回退 Personal 且不锁死缓存
    expect(await pathService.getActiveVaultNameForContext()).toBe('Personal')

    files.set(
      '/rootA/vault_registry.json',
      JSON.stringify([
        { id: 'vlt_alpha', name: 'Alpha', lastAccessedAt: '2026-02-01T00:00:00.000Z' }
      ])
    )
    expect(await pathService.getActiveVaultNameForContext()).toBe('Alpha')

    // getJournalsBaseDirectory 仅检查一次 vaultDir，不再经由 getVaultSystemDirectory 重复 ensureDir(vaultDir)
    ;(fs.exists as ReturnType<typeof vi.fn>).mockClear()
    const journalsDir = await pathService.getJournalsBaseDirectory()
    expect(journalsDir).toBe('/rootA/Alpha/Journals')
    const vaultDirExistsChecks = (fs.exists as ReturnType<typeof vi.fn>).mock.calls.filter(
      ([p]) => p === '/rootA/Alpha'
    )
    expect(vaultDirExistsChecks).toHaveLength(1)
  })
})
