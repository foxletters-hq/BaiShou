import { beforeEach, describe, expect, it, vi } from 'vitest'
import { AgentGateEffect, BAISHOU_AGENT_GATE_CONFIG_KEY } from '@baishou/shared'

const {
  mockAgentDbRuntimeRef,
  mockInitVaultLayer,
  mockSwitchVaultRuntime,
  mockDeleteVaultWithShadowCleanup,
  mockAttachMobileRagVaultScope,
  mockCreateMobileRagService,
  mockSetMobileDiaryEmbeddingDeps,
  mockRebindSummaryPipelineForVault,
  mockWarmAgentScreenCaches
} = vi.hoisted(() => ({
  mockAgentDbRuntimeRef: { current: null as any },
  mockInitVaultLayer: vi.fn(),
  mockSwitchVaultRuntime: vi.fn(),
  mockDeleteVaultWithShadowCleanup: vi.fn().mockResolvedValue(undefined),
  mockAttachMobileRagVaultScope: vi.fn((...args: unknown[]) => args[0]),
  mockCreateMobileRagService: vi.fn((...args: unknown[]) => ({ deps: args[0] })),
  mockSetMobileDiaryEmbeddingDeps: vi.fn(),
  mockRebindSummaryPipelineForVault: vi.fn(),
  mockWarmAgentScreenCaches: vi.fn().mockResolvedValue(undefined)
}))

vi.mock('../../../services/mobile-agent-db-runtime-ref', () => ({
  agentDbRuntimeRef: mockAgentDbRuntimeRef
}))
vi.mock('../../../services/mobile-agent-db-runtime', () => ({
  rebindSummaryPipelineForVault: (...args: unknown[]) => mockRebindSummaryPipelineForVault(...args)
}))
vi.mock('../../../services/mobile-agent-db-recovery.service', () => ({
  mobileAgentDbRecovery: { runBare: vi.fn((fn: () => Promise<unknown>) => fn()) }
}))
vi.mock('../../../services/mobile-agent-db-resync.util', () => ({
  resyncAgentDbCachesFromDisk: vi.fn().mockResolvedValue(undefined)
}))
vi.mock('../../../services/mobile-bootstrapper.service', () => ({
  mobileDataBootstrapper: { getStatus: () => 'idle' }
}))
vi.mock('../../../services/mobile-shadow-scan-state.service', () => ({
  getShadowVaultScanning: () => false
}))
vi.mock('../../../services/mobile-vault-resync.service', () => ({
  isVaultEcosystemResyncInFlight: () => false
}))
vi.mock('../../../services/storage-permission.service', () => ({
  hasStoragePermission: vi.fn().mockResolvedValue(true),
  isExternalStorageRequiredError: vi.fn().mockReturnValue(false)
}))
vi.mock('../../../lib/agent-user-profile.util', () => ({
  invalidateAgentUserProfileCache: vi.fn(),
  warmAgentScreenCaches: (...args: unknown[]) => mockWarmAgentScreenCaches(...args)
}))
vi.mock('../../../lib/chat-background-display.util', () => ({
  invalidateChatBackgroundDisplayCache: vi.fn()
}))
vi.mock('../../../lib/user-profile-refresh-signal', () => ({
  notifyUserProfileRefresh: vi.fn()
}))
vi.mock('../../../services/mobile-vault-runtime.service', () => ({
  activateVaultRuntime: vi.fn().mockResolvedValue(undefined),
  deleteVaultWithShadowCleanup: (...args: unknown[]) => mockDeleteVaultWithShadowCleanup(...args),
  initVaultLayer: (...args: unknown[]) => mockInitVaultLayer(...args),
  switchVaultRuntime: (...args: unknown[]) => mockSwitchVaultRuntime(...args)
}))
vi.mock('../../../services/mobile-vault-runtime-switch', () => ({
  isDiaryStackBoundToVault: vi.fn().mockResolvedValue(true),
  markBoundStackVaultPath: vi.fn()
}))
vi.mock('../../../services/mobile-rag-vault-scope', () => ({
  attachMobileRagVaultScope: (...args: unknown[]) => mockAttachMobileRagVaultScope(...args)
}))
vi.mock('../../../services/mobile-rag.service', () => ({
  createMobileRagService: (...args: unknown[]) => mockCreateMobileRagService(...args)
}))
vi.mock('../../../services/mobile-diary-embedding.service', () => ({
  setMobileDiaryEmbeddingDeps: (...args: unknown[]) => mockSetMobileDiaryEmbeddingDeps(...args)
}))
vi.mock('../../../services/mobile-app-upgrade-shadow.util', () => ({
  consumeAppUpgradeShadowResync: vi.fn().mockResolvedValue(false)
}))
vi.mock('../../../services/developer.service', () => ({
  mobileDeveloperService: { createDemoVault: vi.fn() }
}))
vi.mock('../../../cache/mobile-cache-coordinator', () => ({
  emitVaultSwitchMutation: vi.fn()
}))
vi.mock('../../../services/mobile-attachment-path-remapper', () => ({
  refreshMobileAttachmentPathRemapper: vi.fn().mockResolvedValue(undefined)
}))
vi.mock('../../../services/mobile-client-privacy-consent', () => ({
  isMobileClientPrivacyAccepted: vi.fn().mockResolvedValue(false)
}))
vi.mock('../../../services/mobile-agent-gate.service', () => ({
  ensureMobileAgentGateInboxBridge: vi.fn(),
  hydrateMobileAgentGateInbox: vi.fn().mockResolvedValue(undefined)
}))

import { finalizeVaultRuntimeHandlers } from '../finalize-vault-runtime-handlers'
import { createSharedContextBuilders } from '../shared-context-builders'
import { createMobileAgentGateRuntime } from '../agent-gate-runtime'

describe('Live agentDbRuntimeRef lookup after multi-account DB reload', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockAgentDbRuntimeRef.current = null
    mockRebindSummaryPipelineForVault.mockResolvedValue({
      summaryManager: { id: 'rebound-summary-manager' },
      summaryGenerator: { id: 'rebound-summary-generator' },
      missingSummaryDetector: { id: 'rebound-missing-detector' },
      summarySyncService: { id: 'rebound-summary-sync' }
    })
  })

  it('switchVault, deleteVault, and runStorageBootstrap read live runtime deps after DB reload', async () => {
    const staleSettingsManager = {
      id: 'stale-settings',
      deleteVaultOverrides: vi.fn().mockResolvedValue(undefined)
    }
    const staleHsRepo = { id: 'stale-hs-repo' }
    const staleHybridSearch = { id: 'stale-hybrid' }
    const staleSqlExecutor = { id: 'stale-sql' }

    const freshSettingsManager = {
      id: 'fresh-settings',
      deleteVaultOverrides: vi.fn().mockResolvedValue(undefined)
    }
    const freshHsRepo = { id: 'fresh-hs-repo' }
    const freshHybridSearch = { id: 'fresh-hybrid' }
    const freshSqlExecutor = { id: 'fresh-sql' }
    const freshDrizzleDb = { id: 'fresh-drizzle' }

    const personalVault = { id: 'vlt_personal', name: 'Personal', path: '/root-bob/Personal' }
    const workVault = { id: 'vlt_work', name: 'Work', path: '/root-bob/Work' }
    let activeVault = personalVault

    const vaultService = {
      getActiveVault: () => activeVault,
      getAllVaults: () => [personalVault, workVault]
    }
    const pathService = {
      getRootDirectory: vi.fn().mockResolvedValue('/root-bob')
    }
    const fileSystem = { id: 'fs' }
    const attachmentManager = { id: 'att' }
    const registry = { id: 'registry' }
    const ragServiceRef = { current: { id: 'initial-rag' } }
    const workStack = {
      diaryService: { id: 'work-diary' },
      diaryRepoAdapter: { id: 'work-repo-adapter' }
    } as any

    const diaryStackRef = {
      current: { diaryService: { id: 'personal-diary' }, diaryRepoAdapter: {} } as any
    }
    const ctx = {
      refs: {
        diaryStackRef,
        retryStorageSetupRef: { current: async () => true },
        vaultBootstrapCtxRef: { current: null }
      },
      isMounted: () => true,
      setValue: vi.fn()
    } as any

    const state: Record<string, any> = {
      mobileMcpService: { start: vi.fn().mockResolvedValue(undefined) },
      vaultService,
      pathService,
      fileSystem,
      vaultRuntimeDeps: {
        pathService,
        vaultService,
        fileSystem,
        settingsManager: staleSettingsManager
      },
      settingsManager: staleSettingsManager,
      attachmentManager,
      bootstrapDeps: {},
      watcherDeps: {},
      registry,
      hsRepo: staleHsRepo,
      hybridSearchService: staleHybridSearch,
      sqlExecutor: staleSqlExecutor,
      ragServiceRef,
      agentDbRebuiltAtStartup: false,
      updaterService: { checkOnBootIfEnabled: vi.fn() },
      diaryStack: diaryStackRef.current,
      storageReady: true
    }

    await finalizeVaultRuntimeHandlers(ctx, state)

    // 模拟多账号切换后 reloadAgentDatabase 替换了全局 Agent DB 运行时
    mockAgentDbRuntimeRef.current = {
      drizzleDb: freshDrizzleDb,
      settingsManager: freshSettingsManager,
      hsRepo: freshHsRepo,
      hybridSearchService: freshHybridSearch,
      sqlExecutor: freshSqlExecutor
    }

    mockSwitchVaultRuntime.mockImplementationOnce(async (_target: string, opts: any) => {
      activeVault = workVault
      await opts.callbacks.onStackReady(workStack)
      return workStack
    })

    await state.switchVault('Work')

    expect(mockAttachMobileRagVaultScope).toHaveBeenCalledWith(
      expect.objectContaining({
        settingsManager: freshSettingsManager,
        hsRepo: freshHsRepo,
        hybridSearchService: freshHybridSearch,
        rawSqlClient: freshSqlExecutor
      }),
      pathService,
      vaultService
    )
    expect(mockSetMobileDiaryEmbeddingDeps).toHaveBeenCalledWith(
      expect.objectContaining({ settingsManager: freshSettingsManager }),
      { agentDb: freshDrizzleDb }
    )
    expect(mockRebindSummaryPipelineForVault).toHaveBeenCalledWith(
      expect.objectContaining({
        drizzleDb: freshDrizzleDb,
        settingsManager: freshSettingsManager
      })
    )
    expect(mockWarmAgentScreenCaches).toHaveBeenCalledWith(
      freshSettingsManager,
      attachmentManager,
      fileSystem
    )

    // 删除仓也必须使用新运行时的 sqlExecutor 与 settingsManager
    await state.deleteVault('Work')
    expect(mockDeleteVaultWithShadowCleanup).toHaveBeenCalledWith(
      'Work',
      expect.objectContaining({
        agentDb: freshSqlExecutor
      })
    )
    expect(freshSettingsManager.deleteVaultOverrides).toHaveBeenCalledWith('vlt_work')
    expect(staleSettingsManager.deleteVaultOverrides).not.toHaveBeenCalled()

    // 冷恢复重挂载 stack 时 initVaultLayer 也必须拿到新 settingsManager
    diaryStackRef.current = null
    mockInitVaultLayer.mockResolvedValueOnce(workStack)
    await state.runStorageBootstrap()
    expect(mockInitVaultLayer).toHaveBeenCalledWith(
      expect.objectContaining({ settingsManager: freshSettingsManager })
    )
  })

  it('createSharedContextBuilders reads live summaryManager and settingsManager after DB reload', async () => {
    const staleSummaryManager = {
      listForGallery: vi.fn().mockResolvedValue([])
    }
    const staleSettingsManager = {
      get: vi.fn().mockResolvedValue({ sharedMemoryCopyPrefix: 'AccountA-Prefix' })
    }
    const freshSummaryManager = {
      listForGallery: vi.fn().mockResolvedValue([])
    }
    const freshSettingsManager = {
      get: vi.fn().mockResolvedValue({ sharedMemoryCopyPrefix: 'AccountB-Prefix' })
    }
    const diaryStackRef = {
      current: {
        shadowRepo: {
          listContentSinceDate: vi.fn().mockResolvedValue([])
        }
      } as any
    }

    const { buildSharedContext, buildSharedContextPreview } = createSharedContextBuilders({
      diaryStackRef,
      summaryManager: staleSummaryManager as any,
      settingsManager: staleSettingsManager as any
    })

    mockAgentDbRuntimeRef.current = {
      summaryManager: freshSummaryManager,
      settingsManager: freshSettingsManager
    }

    await buildSharedContext(1, 'zh-CN')
    await buildSharedContextPreview(1, { locale: 'zh-CN' })

    expect(freshSummaryManager.listForGallery).toHaveBeenCalledTimes(2)
    expect(freshSettingsManager.get).toHaveBeenCalledWith('summary_config')
    expect(freshSettingsManager.get).toHaveBeenCalledTimes(2)
    expect(staleSummaryManager.listForGallery).not.toHaveBeenCalled()
    expect(staleSettingsManager.get).not.toHaveBeenCalled()
  })

  it('createMobileAgentGateRuntime reads/writes live settingsManager and clears stale rules on reload', async () => {
    const staleSettingsManager = {
      get: vi.fn().mockResolvedValue({
        exclusionList: ['secret.md'],
        allowlist: [],
        actionRules: { diary_write: AgentGateEffect.Deny },
        hideDeniedTools: false
      }),
      set: vi.fn().mockResolvedValue(undefined)
    }
    const freshSettingsManager = {
      get: vi.fn().mockResolvedValue(null),
      set: vi.fn().mockResolvedValue(undefined)
    }

    const runtime = createMobileAgentGateRuntime(staleSettingsManager)
    await runtime.reloadAgentGateConfig()
    expect(runtime.getAgentGate().probeEffect({ action: 'diary_write' })).toBe(AgentGateEffect.Deny)

    // 切换账号后 agentDbRuntimeRef 指向新账号（无自定义 Agent Gate 规则）
    mockAgentDbRuntimeRef.current = {
      settingsManager: freshSettingsManager
    }
    await runtime.reloadAgentGateConfig()

    expect(freshSettingsManager.get).toHaveBeenCalledWith(BAISHOU_AGENT_GATE_CONFIG_KEY)
    expect(runtime.getAgentGate().probeEffect({ action: 'diary_write' })).not.toBe(
      AgentGateEffect.Deny
    )

    await runtime.persistBaishouAgentGateConfig({
      exclusionList: ['bob.md'],
      allowlist: [],
      hideDeniedTools: true
    })
    expect(freshSettingsManager.set).toHaveBeenCalledWith(
      BAISHOU_AGENT_GATE_CONFIG_KEY,
      expect.objectContaining({ exclusionList: ['bob.md'] })
    )
    expect(staleSettingsManager.set).not.toHaveBeenCalled()
  })
})
