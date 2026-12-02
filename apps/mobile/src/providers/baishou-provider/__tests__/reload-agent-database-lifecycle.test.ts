import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  abortAllAgentStreamSessions,
  claimAgentStreamSession,
  isAgentStreamClaimDiscardingOutput,
  releaseAgentStreamSession
} from '@baishou/ai'

const callOrder = vi.hoisted(() => [] as string[])

const {
  mockReleaseExpoAgentDatabaseInstall,
  mockEnsureExpoAgentDatabaseInstalled,
  mockVerifyExpoAgentDatabaseIntegrity,
  mockStopVaultWatchers,
  mockCreateAgentDbRuntime,
  mockAgentDbRuntimeRef,
  mockRegisterReload,
  mockRegisterAfterReload
} = vi.hoisted(() => ({
  mockReleaseExpoAgentDatabaseInstall: vi.fn(),
  mockEnsureExpoAgentDatabaseInstalled: vi.fn(),
  mockVerifyExpoAgentDatabaseIntegrity: vi.fn(),
  mockStopVaultWatchers: vi.fn(),
  mockCreateAgentDbRuntime: vi.fn(),
  mockAgentDbRuntimeRef: { current: null as any },
  mockRegisterReload: vi.fn(),
  mockRegisterAfterReload: vi.fn()
}))

vi.mock('@baishou/database/expo', () => ({
  releaseExpoAgentDatabaseInstall: () => mockReleaseExpoAgentDatabaseInstall(),
  ensureExpoAgentDatabaseInstalled: (...args: unknown[]) =>
    mockEnsureExpoAgentDatabaseInstalled(...args),
  verifyExpoAgentDatabaseIntegrity: (...args: unknown[]) =>
    mockVerifyExpoAgentDatabaseIntegrity(...args)
}))

vi.mock('../../../services/mobile-agent-db-runtime', () => ({
  createAgentDbRuntime: (...args: unknown[]) => mockCreateAgentDbRuntime(...args)
}))

vi.mock('../../../services/mobile-agent-db-runtime-ref', () => ({
  agentDbRuntimeRef: mockAgentDbRuntimeRef
}))

vi.mock('../../../services/mobile-agent-db-recovery.service', () => ({
  quarantineMobileAgentDatabase: vi.fn().mockResolvedValue(undefined),
  mobileAgentDbRecovery: {
    registerReload: mockRegisterReload,
    registerAfterReload: mockRegisterAfterReload,
    runBare: vi.fn((fn: () => Promise<unknown>) => fn())
  }
}))

vi.mock('../../../services/mobile-rag-vault-scope', () => ({
  attachMobileRagVaultScope: vi.fn((deps: unknown) => deps)
}))

vi.mock('../../../services/mobile-diary-embedding.service', () => ({
  setMobileDiaryEmbeddingDeps: vi.fn()
}))

vi.mock('../../../services/mobile-rag.service', () => ({
  createMobileRagService: vi.fn(() => ({ id: 'fresh-rag' }))
}))

vi.mock('../../../services/mobile-incremental-sync.service', () => ({
  MobileIncrementalSyncService: vi.fn().mockImplementation(function () {
    return { id: 'fresh-incremental-sync' }
  })
}))

vi.mock('../../../services/mobile-mcp.service', () => ({
  MobileMcpService: vi.fn().mockImplementation(function () {
    return {
      isServerRunning: () => false,
      start: vi.fn().mockResolvedValue(undefined),
      stop: vi.fn().mockResolvedValue(undefined)
    }
  })
}))

vi.mock('../../../services/mobile-mcp-context.service', () => ({
  buildMobileMcpToolContext: vi.fn(),
  buildMobileMcpToolListContext: vi.fn()
}))

vi.mock('../../../services/mobile-updater.service', () => ({
  MobileUpdaterService: vi.fn().mockImplementation(function () {
    return { id: 'fresh-updater' }
  })
}))

vi.mock('../../../cache/mobile-cache-coordinator', () => ({
  emitSyncMutation: vi.fn()
}))

vi.mock('../../../services/mobile-vault-watcher.helpers', () => ({
  restartVaultWatchers: vi.fn().mockResolvedValue(undefined)
}))

vi.mock('../../../services/mobile-vault-runtime.service', () => ({
  registerVaultBootstrapDeps: vi.fn(),
  EMPTY_DIARY_REPO_ADAPTER: {},
  stopVaultWatchers: () => mockStopVaultWatchers()
}))

vi.mock('../../../services/mobile-agent-db-resync.util', () => ({
  resyncAgentDbCachesFromDisk: vi.fn().mockResolvedValue(undefined)
}))

vi.mock('../../../services/mobile-bootstrapper.service', () => ({
  mobileDataBootstrapper: {}
}))

vi.mock('../../../services/mobile-raw-data-source.runtime', () => ({
  getMobileRawDataSourceManager: vi.fn(() => ({ id: 'raw-data' }))
}))

vi.mock('../web-fetch', () => ({
  webFetchContent: vi.fn(),
  fetchSearchPageHtml: vi.fn()
}))

vi.mock('../rebind-diary-stack-on-vault-id-change', () => ({
  rebindMobileDiaryStackIfVaultIdChanged: vi.fn().mockResolvedValue(undefined)
}))

import { assignReloadAgentDatabaseHandler } from '../reload-agent-database'
import { registerMobileAgentGateCanceller } from '../../../services/mobile-agent-runtime-quiesce'

describe('Mobile reloadAgentDatabase lifecycle (stream/gate quiesce & full services refresh)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    callOrder.length = 0
    abortAllAgentStreamSessions({ discardOutput: true })
    registerMobileAgentGateCanceller(null)
    mockAgentDbRuntimeRef.current = null
  })

  it('quiesces active streams and AgentGates before releasing old DB and updates expoDb/settingsRepo/profileRepo in context', async () => {
    const oldExpoDb = { id: 'old-expo-db' }
    const oldSettingsRepo = { id: 'old-settings-repo' }
    const oldProfileRepo = { id: 'old-profile-repo' }

    const newExpoDb = { id: 'new-expo-db' }
    const newDrizzleDb = { id: 'new-drizzle-db' }
    const newRuntime = {
      expoDb: newExpoDb,
      drizzleDb: newDrizzleDb,
      settingsRepo: { id: 'new-settings-repo' },
      profileRepo: { id: 'new-profile-repo' },
      sessionManager: { id: 'new-session-manager' },
      sessionRepo: { id: 'new-session-repo' },
      snapshotRepo: { id: 'new-snapshot-repo' },
      assistantManager: { id: 'new-assistant-manager' },
      settingsManager: { id: 'new-settings-manager' },
      summaryManager: { id: 'new-summary-manager' },
      summaryGenerator: { id: 'new-summary-generator' },
      missingSummaryDetector: { id: 'new-missing-detector' },
      summarySyncService: { id: 'new-summary-sync' },
      sessionSyncService: { id: 'new-session-sync' },
      hsRepo: { id: 'new-hs-repo' },
      hybridSearchService: { id: 'new-hybrid' },
      sqlExecutor: { id: 'new-sql-executor' }
    }

    mockStopVaultWatchers.mockImplementation(async () => {
      callOrder.push('stopVaultWatchers')
    })
    mockReleaseExpoAgentDatabaseInstall.mockImplementation(async () => {
      callOrder.push('releaseExpoAgentDatabaseInstall')
    })
    mockEnsureExpoAgentDatabaseInstalled.mockResolvedValue({
      expoDb: newExpoDb,
      drizzleDb: newDrizzleDb
    })
    mockVerifyExpoAgentDatabaseIntegrity.mockResolvedValue({ ok: true })
    mockCreateAgentDbRuntime.mockResolvedValue(newRuntime)

    // 模拟当前存在挂起的 AgentGate 与活跃流会话
    registerMobileAgentGateCanceller((reason) => {
      callOrder.push(`cancelGate:${reason ?? ''}`)
    })
    const activeClaim = claimAgentStreamSession('mobile-session-1')
    activeClaim.signal.addEventListener('abort', () => {
      callOrder.push(
        `streamAborted:discard=${isAgentStreamClaimDiscardingOutput('mobile-session-1', activeClaim.generation)}`
      )
      queueMicrotask(() => {
        releaseAgentStreamSession('mobile-session-1', activeClaim.generation)
      })
    })

    let contextState: any = {
      vaultRevision: 1,
      services: {
        expoDb: oldExpoDb,
        settingsRepo: oldSettingsRepo,
        profileRepo: oldProfileRepo,
        sessionManager: { id: 'old-session-manager' },
        sessionRepo: { id: 'old-session-repo' },
        snapshotRepo: { id: 'old-snapshot-repo' },
        assistantManager: { id: 'old-assistant-manager' },
        settingsManager: { id: 'old-settings-manager' },
        summaryManager: { id: 'old-summary-manager' },
        summaryGenerator: { id: 'old-summary-generator' },
        missingSummaryDetector: { id: 'old-missing-detector' }
      }
    }

    const setValue = vi.fn((updater: any) => {
      contextState = typeof updater === 'function' ? updater(contextState) : updater
    })

    const vaultService = {
      getActiveVault: () => ({ id: 'vlt_demo', name: 'Personal' }),
      getAllVaults: () => [{ id: 'vlt_demo', name: 'Personal' }]
    } as any

    const refs: any = {
      reloadAgentDatabaseRef: { current: null },
      diaryStackRef: { current: null },
      migrationRuntimeRef: { current: { expoDb: oldExpoDb } },
      vaultBootstrapCtxRef: {
        current: {
          pathService: { getRootDirectory: vi.fn().mockResolvedValue('/root-demo') },
          vaultService,
          fileSystem: {},
          attachmentManager: {},
          bootstrapDeps: {},
          watcherDeps: {},
          registry: {},
          mobileMcpService: null,
          ragServiceRef: { current: null }
        }
      }
    }

    assignReloadAgentDatabaseHandler(
      {
        refs,
        isMounted: () => true,
        setValue,
        mobileMcpServiceHolder: { current: null }
      } as any,
      {
        openAgentDatabase: vi.fn().mockResolvedValue(newExpoDb),
        vaultService,
        pathService: refs.vaultBootstrapCtxRef.current.pathService,
        toolRegistry: {} as any,
        archiveService: {} as any,
        syncDeviceId: 'dev-demo',
        getDiarySearcher: () => undefined,
        diaryServiceProxy: {} as any,
        setValue,
        mobileMcpServiceHolder: { current: null }
      }
    )

    await refs.reloadAgentDatabaseRef.current({ preserveExistingFile: true })

    // 关键顺序断言：同步打标中止流 -> 取消 AgentGate -> 停 watcher -> 释放旧 DB
    expect(callOrder).toEqual([
      'streamAborted:discard=true',
      'cancelGate:mobile-agent-db-reload',
      'stopVaultWatchers',
      'releaseExpoAgentDatabaseInstall'
    ])

    // 关键引用刷新断言：expoDb / settingsRepo / profileRepo 及全部 companion service 必须切到新实例
    expect(contextState.services.expoDb).toBe(newExpoDb)
    expect(contextState.services.settingsRepo).toBe(newRuntime.settingsRepo)
    expect(contextState.services.profileRepo).toBe(newRuntime.profileRepo)
    expect(contextState.services.sessionManager).toBe(newRuntime.sessionManager)
    expect(contextState.services.sessionRepo).toBe(newRuntime.sessionRepo)
    expect(contextState.services.snapshotRepo).toBe(newRuntime.snapshotRepo)
    expect(contextState.services.assistantManager).toBe(newRuntime.assistantManager)
    expect(contextState.services.settingsManager).toBe(newRuntime.settingsManager)
    expect(contextState.services.summaryManager).toBe(newRuntime.summaryManager)
    expect(mockAgentDbRuntimeRef.current).toBe(newRuntime)
  })
})
