import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createVaultDiaryServiceProxy } from '../../../services/mobile-vault-runtime-placeholders'
import { markBoundStackVaultPath } from '../../../services/mobile-vault-runtime-switch'

const {
  mockAgentDbRuntimeRef,
  mockRebindSummaryPipelineForVault,
  mockInvalidateAgentUserProfileCache,
  mockWarmAgentScreenCaches,
  mockNotifyUserProfileRefresh,
  mockRebootstrapAfterStorageRootChange,
  mockResumeStorageAfterFileCopy,
  mockQuiesceStorageForFileCopy,
  mockRegisterVaultBootstrapDeps,
  mockSwitchVaultRuntime
} = vi.hoisted(() => ({
  mockAgentDbRuntimeRef: { current: null as any },
  mockRebindSummaryPipelineForVault: vi.fn(),
  mockInvalidateAgentUserProfileCache: vi.fn(),
  mockWarmAgentScreenCaches: vi.fn().mockResolvedValue(undefined),
  mockNotifyUserProfileRefresh: vi.fn(),
  mockRebootstrapAfterStorageRootChange: vi.fn(),
  mockResumeStorageAfterFileCopy: vi.fn(),
  mockQuiesceStorageForFileCopy: vi.fn().mockResolvedValue(undefined),
  mockRegisterVaultBootstrapDeps: vi.fn(),
  mockSwitchVaultRuntime: vi.fn()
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
  quiesceStorageForFileCopy: (...args: unknown[]) => mockQuiesceStorageForFileCopy(...args),
  rebootstrapAfterStorageRootChange: (...args: unknown[]) =>
    mockRebootstrapAfterStorageRootChange(...args),
  registerVaultBootstrapDeps: (...args: unknown[]) => mockRegisterVaultBootstrapDeps(...args),
  resumeStorageAfterFileCopy: (...args: unknown[]) => mockResumeStorageAfterFileCopy(...args),
  activateVaultRuntime: vi.fn().mockResolvedValue(undefined),
  deleteVaultWithShadowCleanup: vi.fn().mockResolvedValue(undefined),
  initVaultLayer: vi.fn(),
  switchVaultRuntime: (...args: unknown[]) => mockSwitchVaultRuntime(...args)
}))

vi.mock('../../../services/mobile-vault-diary-stack.helpers', () => ({
  createVaultBoundDiaryStack: vi.fn()
}))
vi.mock('../../../services/mobile-vault-bootstrap.helpers', () => ({
  runVaultBootstrap: vi.fn().mockResolvedValue(undefined)
}))
vi.mock('../../../services/mobile-vault-watcher.helpers', () => ({
  restartVaultWatchers: vi.fn().mockResolvedValue(undefined)
}))
vi.mock('../../../services/mobile-vault-runtime-lifecycle', () => ({
  prepareVaultSwitch: vi.fn().mockResolvedValue(undefined)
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
  mobileAgentDbRecovery: { runBare: vi.fn((fn: () => Promise<unknown>) => fn()) }
}))
vi.mock('../../../services/mobile-agent-db-resync.util', () => ({
  resyncAgentDbCachesFromDisk: vi.fn().mockResolvedValue(undefined)
}))
vi.mock('../../../services/mobile-app-upgrade-shadow.util', () => ({
  consumeAppUpgradeShadowResync: vi.fn().mockResolvedValue(false)
}))
vi.mock('../../../services/developer.service', () => ({
  mobileDeveloperService: { refreshVaultLogs: vi.fn() }
}))

import { finalizeStorageRefHandlers } from '../finalize-storage-ref-handlers'
import { finalizeVaultRuntimeHandlers } from '../finalize-vault-runtime-handlers'

const workspaceScreenSrc = readFileSync(
  join(
    dirname(fileURLToPath(import.meta.url)),
    '../../../screens/SettingsScreen/WorkspaceManagementScreen.tsx'
  ),
  'utf8'
)

describe('finalizeStorageRefHandlers & vault switch dead-zone / proxy preservation (Item #9)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockAgentDbRuntimeRef.current = {
      drizzleDb: {},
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

  it('NEVER overwrites services.diaryService proxy in retryStorageSetupRef or runWithStorageQuiescedRef so subsequent vault switch updates DiaryScreen', async () => {
    const personalStack = {
      diaryService: { listAll: vi.fn().mockResolvedValue([]) },
      diaryRepoAdapter: {},
      shadowRepo: { vaultId: 'vlt_personal' }
    } as any
    const resumedPersonalStack = {
      diaryService: { listAll: vi.fn().mockResolvedValue([{ id: 1, title: 'Personal Note' }]) },
      diaryRepoAdapter: {},
      shadowRepo: { vaultId: 'vlt_personal' }
    } as any
    const vaultStack = {
      diaryService: { listAll: vi.fn().mockResolvedValue([{ id: 99, title: 'Sample Diary' }]) },
      diaryRepoAdapter: {},
      shadowRepo: { vaultId: 'vlt_default' }
    } as any

    const diaryStackRef = { current: personalStack as any }
    const diaryServiceProxy = createVaultDiaryServiceProxy(diaryStackRef)

    let currentActiveVault = {
      id: 'vlt_personal',
      name: 'Personal',
      path: '/root/Personal'
    }
    const vaultService = {
      getActiveVault: () => currentActiveVault
    }
    const pathService = {
      getRootDirectory: vi.fn().mockResolvedValue('/root'),
      applyExternalRootWhenPermitted: vi.fn().mockResolvedValue(true)
    }
    const fileSystem = { exists: vi.fn().mockResolvedValue(true) }
    const bootstrapDeps = {}
    const watcherDeps = {}
    const ragServiceRef = { current: { id: 'initial-rag' } }

    let contextValue: Record<string, any> = {
      storageReady: true,
      vaultSwitching: false,
      vaultRevision: 0,
      services: {
        diaryService: diaryServiceProxy,
        ragService: ragServiceRef.current
      }
    }

    const refs: Record<string, any> = {
      diaryStackRef,
      retryStorageSetupRef: { current: async () => false },
      deleteMigratedLegacySourceRef: { current: async () => false },
      runWithStorageQuiescedRef: { current: async <T>(fn: () => Promise<T>) => fn() },
      migrationRuntimeRef: { current: null },
      archiveFullRestoreDoneRef: { current: false },
      vaultBootstrapCtxRef: {
        current: {
          pathService,
          vaultService,
          fileSystem,
          bootstrapDeps,
          watcherDeps,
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

    const state = {
      mobileMcpService: { isServerRunning: () => false },
      pathService,
      vaultService,
      fileSystem,
      settingsManager: {},
      attachmentManager: {},
      bootstrapDeps,
      watcherDeps,
      registry: {},
      hsRepo: {},
      hybridSearchService: {},
      sqlExecutor: {},
      ragServiceRef,
      runStorageBootstrap: vi.fn().mockResolvedValue(personalStack)
    } as any

    await finalizeStorageRefHandlers(ctx, state)

    // 1) retryStorageSetupRef (after storage root rebootstrap)
    mockRebootstrapAfterStorageRootChange.mockResolvedValueOnce(resumedPersonalStack)
    const retryOk = await refs.retryStorageSetupRef.current()
    expect(retryOk).toBe(true)
    expect(contextValue.services.diaryService).toBe(diaryServiceProxy)
    expect(mockRebindSummaryPipelineForVault).toHaveBeenCalledTimes(1)
    expect(mockInvalidateAgentUserProfileCache).toHaveBeenCalledTimes(1)
    expect(mockNotifyUserProfileRefresh).toHaveBeenCalled()
    expect(mockWarmAgentScreenCaches).toHaveBeenCalledTimes(1)

    // 2) runWithStorageQuiescedRef (directory change / migration)
    mockResumeStorageAfterFileCopy.mockResolvedValueOnce(resumedPersonalStack)
    await refs.runWithStorageQuiescedRef.current(async () => 'switched-dir')
    expect(contextValue.services.diaryService).toBe(diaryServiceProxy)
    expect(contextValue.services.summaryManager).toEqual({ tag: 'rebound-summary-manager' })
    expect(mockRebindSummaryPipelineForVault).toHaveBeenCalledTimes(2)

    // 3) Switching vault updates diaryStackRef.current -> proxy MUST immediately read vault's diaries!
    currentActiveVault = { id: 'vlt_default', name: 'vault', path: '/root/vault' }
    diaryStackRef.current = vaultStack
    const listed = await contextValue.services.diaryService.listAll()
    expect(listed).toEqual([{ id: 99, title: 'Sample Diary' }])
  })

  it('forces full switchVaultRuntime when active?.name matches target but diaryStackRef is unbound, and early-returns only when genuinely bound', async () => {
    const activeVault = {
      id: 'vlt_default',
      name: 'vault',
      path: '/root/vault',
      createdAt: new Date(),
      lastAccessedAt: new Date()
    }
    const mountedVaultStack = {
      diaryService: { listAll: vi.fn() },
      diaryRepoAdapter: {},
      shadowRepo: { vaultId: 'vlt_default' }
    } as any

    const diaryStackRef = { current: null as any }
    const vaultService = { getActiveVault: () => activeVault }
    const pathService = { getRootDirectory: vi.fn().mockResolvedValue('/root') }
    const fileSystem = { exists: vi.fn().mockResolvedValue(true) }

    let contextValue: Record<string, any> = {
      vaultSwitching: false,
      vaultRevision: 0,
      services: {}
    }

    const ctx = {
      refs: { diaryStackRef, retryStorageSetupRef: { current: async () => false } },
      isMounted: () => true,
      setValue: (updater: (prev: any) => any) => {
        contextValue = updater(contextValue)
      }
    } as any

    const state: Record<string, any> = {
      vaultService,
      pathService,
      fileSystem,
      settingsManager: {},
      attachmentManager: {},
      bootstrapDeps: {},
      watcherDeps: {},
      registry: {},
      hsRepo: {},
      hybridSearchService: {},
      sqlExecutor: {},
      ragServiceRef: { current: {} },
      updaterService: { checkOnBootIfEnabled: vi.fn().mockResolvedValue(undefined) },
      diaryStack: null
    }

    mockSwitchVaultRuntime.mockImplementationOnce(async (_name: string, deps: any) => {
      deps.callbacks?.onStackReady?.(mountedVaultStack)
      return mountedVaultStack
    })

    await finalizeVaultRuntimeHandlers(ctx, state as any)

    // Unbound diaryStackRef.current -> MUST NOT early-return even though active.name === 'vault'!
    await state.switchVault('vault')
    expect(mockSwitchVaultRuntime).toHaveBeenCalledTimes(1)
    expect(diaryStackRef.current).toBe(mountedVaultStack)

    // Now stack is bound to '/root/vault' -> second tap early-returns cleanly
    markBoundStackVaultPath(mountedVaultStack, '/root/vault')
    mockSwitchVaultRuntime.mockClear()
    await state.switchVault('vault')
    expect(mockSwitchVaultRuntime).not.toHaveBeenCalled()
  })

  it('wires WorkspaceManagementScreen left card Pressable, vaultRevision subscription, and hitSlop on actions', () => {
    expect(workspaceScreenSrc).toContain('vaultRevision')
    expect(workspaceScreenSrc).toContain('vaultSwitching')
    expect(workspaceScreenSrc).toContain('disabled={isActive || vaultSwitching}')
    expect(workspaceScreenSrc).toContain('onPress={() => void handleSwitch(vault.name)}')
    expect(workspaceScreenSrc).toContain('hitSlop={8}')
    expect(workspaceScreenSrc).toContain("t('common.already_active_vault'")
    expect(workspaceScreenSrc).toContain("t('workspace.switch_failed'")
  })

  it('rejects switchVault when active vault post-check does not match target and clears startupBootstrapPending on deferred startup', async () => {
    const personalVault = {
      id: 'vlt_personal',
      name: 'Personal',
      path: '/root/Personal',
      createdAt: new Date(),
      lastAccessedAt: new Date()
    }
    const mountedStack = {
      diaryService: { listAll: vi.fn() },
      diaryRepoAdapter: {},
      shadowRepo: { vaultId: 'vlt_personal' }
    } as any

    const diaryStackRef = { current: mountedStack as any }
    // 模拟切换后 vaultService 仍停留在旧小窝 Personal
    const vaultService = { getActiveVault: () => personalVault }
    const pathService = { getRootDirectory: vi.fn().mockResolvedValue('/root') }
    const fileSystem = { exists: vi.fn().mockResolvedValue(true) }
    const setStartupBootstrapPending = vi.fn()

    let contextValue: Record<string, any> = {
      vaultSwitching: false,
      switchingVaultName: null,
      storageIndexing: true,
      vaultRevision: 0,
      services: {}
    }

    const ctx = {
      refs: { diaryStackRef, retryStorageSetupRef: { current: async () => false } },
      isMounted: () => true,
      setStartupBootstrapPending,
      setValue: (updater: (prev: any) => any) => {
        contextValue = updater(contextValue)
      }
    } as any

    const state: Record<string, any> = {
      vaultService,
      pathService,
      fileSystem,
      settingsManager: {},
      attachmentManager: {},
      bootstrapDeps: {},
      watcherDeps: {},
      registry: {},
      hsRepo: {},
      hybridSearchService: {},
      sqlExecutor: {},
      ragServiceRef: { current: {} },
      updaterService: { checkOnBootIfEnabled: vi.fn().mockResolvedValue(undefined) },
      diaryStack: mountedStack
    }

    mockSwitchVaultRuntime.mockResolvedValueOnce(mountedStack)

    await finalizeVaultRuntimeHandlers(ctx, state as any)

    await expect(state.switchVault('Work')).rejects.toThrow(/Vault switch verification failed/i)
    expect(contextValue.vaultSwitching).toBe(false)
    expect(contextValue.switchingVaultName).toBeNull()

    await state.runDeferredVaultStartup()
    expect(setStartupBootstrapPending).toHaveBeenCalledWith(false)
  })

  it('archive-db-bridge never overwrites services.diaryService proxy during archive restore', () => {
    const archiveBridgeSrc = readFileSync(
      join(dirname(fileURLToPath(import.meta.url)), '../archive-db-bridge.ts'),
      'utf8'
    )
    const setValueBlock = archiveBridgeSrc.slice(archiveBridgeSrc.indexOf('setValue('))
    expect(setValueBlock).toContain('...prev.services')
    expect(setValueBlock).not.toContain('diaryService:')
  })

  it('resyncs disk Settings/*.json (diskAuthoritative) BEFORE flipping storageReady=true on first external mount (!priorStack)', async () => {
    const order: string[] = []
    const mountedStack = {
      diaryService: { listAll: vi.fn().mockResolvedValue([]) },
      diaryRepoAdapter: {},
      shadowRepo: { vaultId: 'vlt_personal' }
    } as any

    const fullResyncFromDisk = vi.fn(async () => {
      order.push('settings.fullResyncFromDisk')
    })
    mockAgentDbRuntimeRef.current = {
      drizzleDb: {},
      settingsManager: { fullResyncFromDisk },
      sessionManager: {},
      hsRepo: {},
      hybridSearchService: {},
      sqlExecutor: {}
    }

    const diaryStackRef = { current: null as any }
    const vaultService = {
      getActiveVault: () => ({ id: 'vlt_personal', name: 'Personal', path: '/root/Personal' })
    }
    const pathService = {
      getRootDirectory: vi.fn().mockResolvedValue('/root'),
      applyExternalRootWhenPermitted: vi.fn().mockResolvedValue(true)
    }
    const fileSystem = { exists: vi.fn().mockResolvedValue(true) }
    const ragServiceRef = { current: { id: 'initial-rag' } }

    let contextValue: Record<string, any> = {
      storageReady: false,
      vaultSwitching: false,
      vaultRevision: 0,
      services: { ragService: ragServiceRef.current }
    }

    const refs: Record<string, any> = {
      diaryStackRef,
      retryStorageSetupRef: { current: async () => false },
      deleteMigratedLegacySourceRef: { current: async () => false },
      runWithStorageQuiescedRef: { current: async <T>(fn: () => Promise<T>) => fn() },
      migrationRuntimeRef: { current: null },
      archiveFullRestoreDoneRef: { current: false },
      vaultBootstrapCtxRef: { current: null }
    }

    const ctx = {
      refs,
      isMounted: () => true,
      setValue: (updater: (prev: any) => any) => {
        const next = updater(contextValue)
        if (!contextValue.storageReady && next.storageReady) {
          order.push('setValue:storageReady=true')
        }
        contextValue = next
      }
    } as any

    const state = {
      mobileMcpService: { isServerRunning: () => false },
      pathService,
      vaultService,
      fileSystem,
      settingsManager: { fullResyncFromDisk },
      attachmentManager: {},
      bootstrapDeps: {},
      watcherDeps: {},
      registry: {},
      hsRepo: {},
      hybridSearchService: {},
      sqlExecutor: {},
      ragServiceRef,
      runStorageBootstrap: vi.fn(async () => {
        order.push('runStorageBootstrap')
        return mountedStack
      })
    } as any

    await finalizeStorageRefHandlers(ctx, state)
    const ok = await refs.retryStorageSetupRef.current()

    expect(ok).toBe(true)
    expect(contextValue.storageReady).toBe(true)
    expect(fullResyncFromDisk).toHaveBeenCalledWith({ diskAuthoritative: true })
    expect(order.indexOf('settings.fullResyncFromDisk')).toBeGreaterThan(-1)
    expect(order.indexOf('settings.fullResyncFromDisk')).toBeLessThan(
      order.indexOf('setValue:storageReady=true')
    )
  })
})
