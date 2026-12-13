import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createVaultDiaryServiceProxy } from '../../../services/mobile-vault-runtime-placeholders'

const {
  mockAgentDbRuntimeRef,
  mockRebindSummaryPipelineForVault,
  mockInvalidateAgentUserProfileCache,
  mockWarmAgentScreenCaches,
  mockNotifyUserProfileRefresh,
  mockRebootstrapAfterStorageRootChange,
  mockPrepareVaultSwitch,
  mockResyncAgentDbCachesFromDisk,
  mockNotifyThemeRefresh,
  mockReleaseExpoAgentDatabaseInstall,
  mockDeleteDatabaseAsync,
  mockApplySyncedLanguage
} = vi.hoisted(() => ({
  mockAgentDbRuntimeRef: { current: null as any },
  mockRebindSummaryPipelineForVault: vi.fn(),
  mockInvalidateAgentUserProfileCache: vi.fn(),
  mockWarmAgentScreenCaches: vi.fn().mockResolvedValue(undefined),
  mockNotifyUserProfileRefresh: vi.fn(),
  mockRebootstrapAfterStorageRootChange: vi.fn(),
  mockPrepareVaultSwitch: vi.fn().mockResolvedValue(undefined),
  mockResyncAgentDbCachesFromDisk: vi.fn().mockResolvedValue(undefined),
  mockNotifyThemeRefresh: vi.fn(),
  mockReleaseExpoAgentDatabaseInstall: vi.fn().mockResolvedValue(undefined),
  mockDeleteDatabaseAsync: vi.fn().mockResolvedValue(undefined),
  mockApplySyncedLanguage: vi.fn().mockResolvedValue(null)
}))

vi.mock('@react-native-async-storage/async-storage', () => ({
  default: {
    getItem: vi.fn().mockResolvedValue(null),
    removeItem: vi.fn().mockResolvedValue(undefined)
  }
}))
vi.mock('../../../services/mobile-agent-db-runtime-ref', () => ({
  agentDbRuntimeRef: mockAgentDbRuntimeRef
}))
vi.mock('../../../services/mobile-agent-db-runtime', () => ({
  rebindSummaryPipelineForVault: (...args: unknown[]) => mockRebindSummaryPipelineForVault(...args)
}))
vi.mock('../../../services/mobile-legacy-migration.service', () => ({
  deleteMigratedLegacySourceRoot: vi.fn().mockResolvedValue(undefined),
  resolveFlutterLegacyMigrationTargetRoot: vi.fn().mockReturnValue('/root')
}))
vi.mock('../../../services/mobile-vault-runtime.service', () => ({
  quiesceStorageForFileCopy: vi.fn().mockResolvedValue(undefined),
  rebootstrapAfterStorageRootChange: (...args: unknown[]) =>
    mockRebootstrapAfterStorageRootChange(...args),
  registerVaultBootstrapDeps: vi.fn(),
  resumeStorageAfterFileCopy: vi.fn()
}))
vi.mock('../../../services/mobile-vault-runtime-lifecycle', () => ({
  prepareVaultSwitch: (...args: unknown[]) => mockPrepareVaultSwitch(...args)
}))
vi.mock('@baishou/database/expo', () => ({
  releaseExpoAgentDatabaseInstall: () => mockReleaseExpoAgentDatabaseInstall()
}))
vi.mock('expo-sqlite', () => ({
  deleteDatabaseAsync: (...args: unknown[]) => mockDeleteDatabaseAsync(...args)
}))
vi.mock('@baishou/core-mobile', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@baishou/core-mobile')>()
  return {
    ...actual,
    listDiskVaultFolderNames: vi.fn().mockResolvedValue(['Personal'])
  }
})
vi.mock('../../../services/mobile-app-paths', () => ({
  getAppDocumentDirectory: () => 'file:///sandbox/'
}))
vi.mock('../../../services/mobile-incremental-sync-after.util', () => ({
  applySyncedMobileLanguageFromSettings: (...args: unknown[]) => mockApplySyncedLanguage(...args)
}))
vi.mock('../../../lib/theme-events', () => ({
  notifyThemeRefresh: () => mockNotifyThemeRefresh()
}))
vi.mock('../../../services/mobile-rag-vault-scope', () => ({
  attachMobileRagVaultScope: vi.fn((deps: unknown) => deps)
}))
vi.mock('../../../services/mobile-rag.service', () => ({
  createMobileRagService: vi.fn(() => ({ id: 'mock-rag' }))
}))
vi.mock('../../../services/mobile-diary-embedding.service', () => ({
  setMobileDiaryEmbeddingDeps: vi.fn()
}))
vi.mock('../../../services/storage-permission.service', () => ({
  hasStoragePermission: vi.fn().mockResolvedValue(true),
  isExternalStorageRequiredError: vi.fn().mockReturnValue(false)
}))
vi.mock('../../../services/mobile-attachment-path-remapper', () => ({
  refreshMobileAttachmentPathRemapper: vi.fn().mockResolvedValue(undefined)
}))
vi.mock('../../../cache/mobile-cache-coordinator', () => ({
  emitSyncMutation: vi.fn(),
  emitVaultSwitchMutation: vi.fn()
}))
vi.mock('../../../lib/agent-user-profile.util', () => ({
  invalidateAgentUserProfileCache: (...args: unknown[]) =>
    mockInvalidateAgentUserProfileCache(...args),
  warmAgentScreenCaches: (...args: unknown[]) => mockWarmAgentScreenCaches(...args)
}))
vi.mock('../../../lib/user-profile-refresh-signal', () => ({
  notifyUserProfileRefresh: () => mockNotifyUserProfileRefresh()
}))
vi.mock('../../../services/mobile-agent-db-recovery.service', () => ({
  MOBILE_AGENT_DB_NAME: 'baishou_next_mobile.db',
  mobileAgentDbRecovery: { runBare: vi.fn((fn: () => Promise<unknown>) => fn()) }
}))
vi.mock('../../../services/mobile-agent-db-resync.util', () => ({
  resyncAgentDbCachesFromDisk: (...args: unknown[]) => mockResyncAgentDbCachesFromDisk(...args)
}))

import { finalizeStorageRefHandlers } from '../finalize-storage-ref-handlers'

describe('Mobile workspace switch Agent DB isolation (retryStorageSetup resetAgentDatabase)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockAgentDbRuntimeRef.current = {
      drizzleDb: { id: 'old-drizzle' },
      settingsManager: {},
      sessionManager: {},
      hsRepo: {},
      hybridSearchService: {},
      sqlExecutor: {}
    }
    mockRebindSummaryPipelineForVault.mockResolvedValue({
      summaryManager: { tag: 'rebound-summary-manager' },
      summaryGenerator: { tag: 'rebound-summary-generator' },
      missingSummaryDetector: { tag: 'rebound-missing-detector' },
      summarySyncService: { tag: 'rebound-summary-sync' }
    })
  })

  it('cleanly resets shared Agent SQLite DB without corruption quarantine and aborts before DB wipe if target root falls back', async () => {
    const personalStack = {
      diaryService: { listAll: vi.fn().mockResolvedValue([]) },
      diaryRepoAdapter: {},
      shadowRepo: { vaultId: 'vlt_personal' }
    } as any
    const newAccountStack = {
      diaryService: { listAll: vi.fn().mockResolvedValue([]) },
      diaryRepoAdapter: {},
      shadowRepo: { vaultId: 'vlt_new' }
    } as any
    const diaryStackRef = { current: personalStack as any }
    const diaryServiceProxy = createVaultDiaryServiceProxy(diaryStackRef)
    const vaultService = {
      getActiveVault: () => ({ id: 'vlt_new', name: 'Personal', path: '/root-bob/Personal' })
    }
    const existingFiles = new Set([
      'file:///sandbox/SQLite/baishou_next_mobile.db',
      'file:///sandbox/SQLite/baishou_next_mobile.db-wal',
      'file:///sandbox/SQLite/baishou_next_mobile.db-shm'
    ])
    const unlinkedPaths: string[] = []
    const renamedPaths: string[] = []
    const fileSystem = {
      exists: vi.fn(async (p: string) => existingFiles.has(p)),
      unlink: vi.fn(async (p: string) => {
        existingFiles.delete(p)
        unlinkedPaths.push(p)
      }),
      rename: vi.fn(async (src: string) => {
        renamedPaths.push(src)
      })
    }

    const fullResyncFromDisk = vi.fn().mockResolvedValue(undefined)
    const freshRuntime = {
      expoDb: { id: 'fresh-expo-db' },
      drizzleDb: { id: 'fresh-drizzle-db' },
      settingsRepo: { id: 'fresh-settings-repo' },
      profileRepo: { id: 'fresh-profile-repo' },
      settingsManager: { fullResyncFromDisk },
      sessionManager: {},
      hsRepo: { id: 'fresh-hs-repo' },
      hybridSearchService: { id: 'fresh-hybrid' },
      sqlExecutor: { id: 'fresh-sql' }
    }
    const reloadAgentDatabaseRef = {
      current: vi.fn(async () => {
        mockAgentDbRuntimeRef.current = freshRuntime
      })
    }

    const pathService = {
      getRootDirectory: vi.fn().mockResolvedValue('/root-fallback'),
      getCustomRootPath: vi.fn().mockResolvedValue('/root-bob'),
      applyExternalRootWhenPermitted: vi.fn().mockResolvedValue(true)
    }
    const ragServiceRef = { current: { id: 'initial-rag' } }
    let contextValue: Record<string, any> = {
      storageReady: true,
      vaultSwitching: false,
      vaultRevision: 0,
      services: { diaryService: diaryServiceProxy, ragService: ragServiceRef.current }
    }
    const refs: Record<string, any> = {
      diaryStackRef,
      retryStorageSetupRef: { current: async () => false },
      deleteMigratedLegacySourceRef: { current: async () => false },
      runWithStorageQuiescedRef: { current: async <T>(fn: () => Promise<T>) => fn() },
      reloadAgentDatabaseRef,
      migrationRuntimeRef: { current: null },
      archiveFullRestoreDoneRef: { current: false },
      vaultBootstrapCtxRef: {
        current: {
          pathService,
          vaultService,
          fileSystem,
          bootstrapDeps: {},
          watcherDeps: {},
          registry: {},
          ragServiceRef,
          mobileMcpService: { isServerRunning: () => false }
        }
      }
    }
    const ctx = {
      refs,
      isMounted: () => true,
      setValue: (updater: (prev: any) => any) => {
        contextValue = updater(contextValue)
      }
    } as any
    const reloadAgentGateConfig = vi.fn().mockResolvedValue(undefined)
    const state = {
      mobileMcpService: { isServerRunning: () => false },
      pathService,
      vaultService,
      fileSystem,
      settingsManager: {},
      attachmentManager: {},
      bootstrapDeps: {},
      watcherDeps: {},
      registry: {},
      hsRepo: {},
      hybridSearchService: {},
      sqlExecutor: {},
      ragServiceRef,
      reloadAgentGateConfig,
      runStorageBootstrap: vi.fn().mockResolvedValue(personalStack)
    } as any

    await finalizeStorageRefHandlers(ctx, state)

    // 1) Target path fell back to a different root -> MUST return false BEFORE touching DB!
    const failedFallback = await refs.retryStorageSetupRef.current({ resetAgentDatabase: true })
    expect(failedFallback).toBe(false)
    expect(unlinkedPaths).toEqual([])
    expect(reloadAgentDatabaseRef.current).not.toHaveBeenCalled()

    // 2) Target path verified -> unlinks DB cleanly (no .corrupted rename), reloads fresh DB, hydrates with diskAuthoritative
    pathService.getRootDirectory.mockResolvedValue('/root-bob')
    mockRebootstrapAfterStorageRootChange.mockResolvedValueOnce(newAccountStack)
    const ok = await refs.retryStorageSetupRef.current({ resetAgentDatabase: true })
    expect(ok).toBe(true)
    expect(mockPrepareVaultSwitch).toHaveBeenCalledWith(personalStack)
    expect(mockReleaseExpoAgentDatabaseInstall).toHaveBeenCalledTimes(1)
    expect(unlinkedPaths).toEqual([
      'file:///sandbox/SQLite/baishou_next_mobile.db',
      'file:///sandbox/SQLite/baishou_next_mobile.db-wal',
      'file:///sandbox/SQLite/baishou_next_mobile.db-shm'
    ])
    expect(renamedPaths).toEqual([])
    expect(mockDeleteDatabaseAsync).toHaveBeenCalledWith('baishou_next_mobile.db')
    expect(reloadAgentDatabaseRef.current).toHaveBeenCalledWith({ preserveExistingFile: true })
    expect(mockRebootstrapAfterStorageRootChange).toHaveBeenCalledWith(
      expect.objectContaining({ diaryStack: undefined }),
      { blockingResync: true }
    )
    expect(fullResyncFromDisk).toHaveBeenCalledWith({ diskAuthoritative: true })
    expect(reloadAgentGateConfig).toHaveBeenCalledTimes(1)
    expect(mockResyncAgentDbCachesFromDisk).toHaveBeenCalledWith(
      expect.objectContaining({
        runtime: expect.objectContaining({
          expoDb: freshRuntime.expoDb,
          summarySyncService: { tag: 'rebound-summary-sync' }
        }),
        activeVaultName: 'Personal',
        diskAuthoritative: true
      })
    )
    expect(mockNotifyThemeRefresh).toHaveBeenCalledTimes(1)
    expect(mockNotifyUserProfileRefresh).toHaveBeenCalled()
    expect(mockApplySyncedLanguage).toHaveBeenCalledWith(freshRuntime.settingsManager)
    expect(contextValue.services.diaryService).toBe(diaryServiceProxy)
    expect(contextValue.services.expoDb).toBe(freshRuntime.expoDb)
  })
})
