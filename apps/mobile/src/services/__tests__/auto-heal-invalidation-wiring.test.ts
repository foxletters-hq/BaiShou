import { beforeEach, describe, expect, it, vi } from 'vitest'

const {
  mockInvalidateAutoHealRootCache,
  mockInvalidateCachedActiveVaultName,
  mockRunVaultBootstrap,
  mockInitRegistry,
  mockClearAllVaultShadowIndexes,
  mockShadowDisconnect,
  mockReleaseExpoAgentDatabaseInstall,
  mockDeleteDatabaseAsync,
  mockAsyncStorageGetAllKeys,
  mockAsyncStorageMultiRemove
} = vi.hoisted(() => ({
  mockInvalidateAutoHealRootCache: vi.fn(),
  mockInvalidateCachedActiveVaultName: vi.fn(),
  mockRunVaultBootstrap: vi.fn().mockResolvedValue(undefined),
  mockInitRegistry: vi.fn().mockResolvedValue(undefined),
  mockClearAllVaultShadowIndexes: vi.fn().mockResolvedValue(undefined),
  mockShadowDisconnect: vi.fn().mockResolvedValue(undefined),
  mockReleaseExpoAgentDatabaseInstall: vi.fn().mockResolvedValue(undefined),
  mockDeleteDatabaseAsync: vi.fn().mockResolvedValue(undefined),
  mockAsyncStorageGetAllKeys: vi.fn().mockResolvedValue([]),
  mockAsyncStorageMultiRemove: vi.fn().mockResolvedValue(undefined)
}))

vi.mock('react-native', () => ({
  Platform: { OS: 'ios' }
}))

vi.mock('expo-sqlite', () => ({
  deleteDatabaseAsync: mockDeleteDatabaseAsync
}))

vi.mock('@react-native-async-storage/async-storage', () => ({
  default: {
    getAllKeys: mockAsyncStorageGetAllKeys,
    multiRemove: mockAsyncStorageMultiRemove
  }
}))

vi.mock('@baishou/database', () => ({
  shadowConnectionManager: {
    isConnected: () => true,
    connect: vi.fn().mockResolvedValue(undefined),
    disconnect: mockShadowDisconnect
  },
  ShadowIndexUpsertOps: {
    waitForIdle: vi.fn().mockResolvedValue(undefined)
  }
}))

vi.mock('@baishou/database/expo', () => ({
  releaseExpoAgentDatabaseInstall: mockReleaseExpoAgentDatabaseInstall
}))

vi.mock('../mobile-vault-auto-heal.service', () => ({
  invalidateAutoHealRootCache: (...args: unknown[]) => mockInvalidateAutoHealRootCache(...args)
}))

vi.mock('../mobile-root-dir-cache.util', () => ({
  invalidateCachedActiveVaultName: (...args: unknown[]) =>
    mockInvalidateCachedActiveVaultName(...args)
}))

vi.mock('../mobile-vault-bootstrap.helpers', () => ({
  buildBootstrapDeps: vi.fn((_stack, deps) => deps),
  preferActiveVaultWithJournalsOnDisk: vi.fn().mockResolvedValue(undefined),
  runVaultBootstrap: (...args: unknown[]) => mockRunVaultBootstrap(...args)
}))

vi.mock('../mobile-vault-diary-stack.helpers', () => ({
  createVaultBoundDiaryStack: vi.fn().mockResolvedValue({
    shadowIndexSyncService: { setSyncEnabled: vi.fn(), waitForScan: vi.fn() }
  })
}))

vi.mock('../mobile-raw-data-source.runtime', () => ({
  resetMobileRawDataRuntime: vi.fn(),
  ensureMobileRawDataRuntime: vi.fn()
}))

vi.mock('../mobile-vault-runtime-cleanup', () => ({
  clearAllVaultShadowIndexes: (...args: unknown[]) => mockClearAllVaultShadowIndexes(...args)
}))

vi.mock('../vault-file-watcher.service', () => ({
  vaultFileWatcher: { waitUntilIdle: vi.fn().mockResolvedValue(undefined), stop: vi.fn() }
}))

vi.mock('../session-file-watcher.service', () => ({
  sessionFileWatcher: { waitUntilIdle: vi.fn().mockResolvedValue(undefined), stop: vi.fn() }
}))

vi.mock('../summary-file-watcher.service', () => ({
  summaryFileWatcher: {
    waitUntilIdle: vi.fn().mockResolvedValue(undefined),
    stop: vi.fn(),
    start: vi.fn()
  }
}))

vi.mock('../mobile-vault-resync.service', () => ({
  waitForVaultEcosystemResync: vi.fn().mockResolvedValue(undefined)
}))

vi.mock('../mobile-bootstrapper.service', () => ({
  mobileDataBootstrapper: {
    waitUntilIdle: vi.fn().mockResolvedValue(undefined),
    runWhenVaultReady: vi.fn().mockResolvedValue(undefined),
    registerDeps: vi.fn()
  }
}))

vi.mock('../mobile-sandbox-fs', () => ({
  deleteAsync: vi.fn().mockResolvedValue(undefined)
}))

vi.mock('../mobile-app-paths', () => ({
  getAppDocumentDirectory: () => '/sandbox/Documents/',
  getAppCacheDirectory: () => '/sandbox/Cache/'
}))

vi.mock('react-native-zip-archive', () => ({
  unzip: vi.fn().mockResolvedValue('/sandbox/Cache/extracted')
}))

vi.mock('expo-baishou-server', () => ({
  isNativeArchiveImportAvailable: () => false,
  nativeCopyArchiveExtractToRoot: vi.fn(),
  nativeUnzipArchive: vi.fn()
}))

const { rebootstrapAfterStorageRootChange } = await import('../mobile-vault-runtime-lifecycle')
const { MobileDeveloperService } = await import('../developer.service')
const { runArchiveImportFromZip } = await import('../archive-import.helpers')

describe('invalidateAutoHealRootCache wiring across lifecycle and full reset', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('invalidates auto-heal root cache and active vault name cache during rebootstrapAfterStorageRootChange', async () => {
    const fileSystem = {} as never
    await rebootstrapAfterStorageRootChange({
      pathService: {} as never,
      vaultService: {
        initRegistry: mockInitRegistry,
        getAllVaults: () => []
      } as never,
      fileSystem,
      bootstrapDeps: {
        sessionManager: { flushPendingDiskWrites: vi.fn().mockResolvedValue(undefined) } as never,
        assistantManager: {} as never,
        settingsManager: {} as never,
        summarySyncService: {} as never
      },
      watcherDeps: {} as never
    })

    expect(mockInvalidateAutoHealRootCache).toHaveBeenCalledTimes(1)
    expect(mockInvalidateCachedActiveVaultName).toHaveBeenCalledWith(fileSystem)
    expect(mockInitRegistry).toHaveBeenCalledTimes(1)
    expect(mockRunVaultBootstrap).toHaveBeenCalledTimes(1)
  })

  it('invalidates auto-heal root cache and root directory cache during clearAllData', async () => {
    const invalidateRootDirectoryCache = vi.fn()
    const devService = new MobileDeveloperService()

    const result = await devService.clearAllData({
      diaryService: {} as never,
      pathService: {
        getRootDirectory: vi.fn().mockResolvedValue('/root'),
        getGlobalRegistryDirectory: vi.fn().mockResolvedValue('/sandbox/.baishou_global'),
        invalidateRootDirectoryCache
      } as never,
      fileSystem: {
        exists: vi.fn().mockResolvedValue(false),
        readdir: vi.fn().mockResolvedValue([]),
        rm: vi.fn().mockResolvedValue(undefined)
      } as never,
      vaultService: {
        initRegistry: mockInitRegistry
      } as never
    })

    expect(result.success).toBe(true)
    expect(mockInvalidateAutoHealRootCache).toHaveBeenCalledTimes(1)
    expect(invalidateRootDirectoryCache).toHaveBeenCalledTimes(1)
  })

  it('invalidates auto-heal root cache and active vault name cache during runArchiveImportFromZip', async () => {
    const validManifest = JSON.stringify({ formatVersion: 1, platform: 'mobile' })
    const fileSystem = {
      exists: vi.fn(async (p: string) => {
        if (p.endsWith('import.zip')) return true
        if (p.endsWith('/manifest.json')) return true
        if (!p.includes('/.baishou/') && p.endsWith('/vault_registry.json')) return true
        return false
      }),
      mkdir: vi.fn().mockResolvedValue(undefined),
      readdir: vi.fn(async (p: string) => {
        if (p.includes('baishou_archive_extract_')) return ['manifest.json', 'vault_registry.json']
        return []
      }),
      stat: vi.fn(async () => ({ isFile: true, isDirectory: false, size: 64, mtimeMs: 1000 })),
      readFile: vi.fn(async (p: string) => {
        if (p.endsWith('manifest.json')) return validManifest
        return JSON.stringify([{ id: 'vlt_pers', name: 'Personal', path: '/root/Personal' }])
      }),
      writeFile: vi.fn().mockResolvedValue(undefined),
      copyFile: vi.fn().mockResolvedValue(undefined),
      unlink: vi.fn().mockResolvedValue(undefined),
      rm: vi.fn().mockResolvedValue(undefined),
      appendFile: vi.fn().mockResolvedValue(undefined),
      rename: vi.fn().mockResolvedValue(undefined)
    }

    await runArchiveImportFromZip(
      {
        pathService: {
          getRootDirectory: vi.fn().mockResolvedValue('/root')
        } as never,
        vaultService: {
          initRegistry: mockInitRegistry
        } as never,
        fileSystem: fileSystem as never
      },
      '/sandbox/import.zip',
      false,
      async () => null
    )

    expect(mockInvalidateAutoHealRootCache).toHaveBeenCalledWith('/root')
    expect(mockInvalidateCachedActiveVaultName).toHaveBeenCalledWith(fileSystem)
  })
})
