import { beforeEach, describe, expect, it, vi } from 'vitest'
import { AgentGateKind } from '@baishou/shared'
import {
  abortAllAgentStreamSessions,
  claimAgentStreamSession,
  releaseAgentStreamSession
} from '@baishou/ai'

const callOrder = vi.hoisted(() => [] as string[])

const {
  mockAgentDbRuntimeRef,
  mockReleaseExpoAgentDatabaseInstall,
  mockDeleteDatabaseAsync,
  mockShadowDisconnect,
  mockClearAllVaultShadowIndexes,
  mockDeleteAsync,
  mockAsyncStorageGetAllKeys,
  mockAsyncStorageMultiRemove,
  mockBuildMobileCompanionStreamHost,
  mockBuildMobileStreamUserConfig,
  mockResolveMobileRuntimeProvider,
  mockResolveMobileSystemModels
} = vi.hoisted(() => ({
  mockAgentDbRuntimeRef: { current: null as any },
  mockReleaseExpoAgentDatabaseInstall: vi.fn(),
  mockDeleteDatabaseAsync: vi.fn(),
  mockShadowDisconnect: vi.fn(),
  mockClearAllVaultShadowIndexes: vi.fn(),
  mockDeleteAsync: vi.fn(),
  mockAsyncStorageGetAllKeys: vi.fn(),
  mockAsyncStorageMultiRemove: vi.fn(),
  mockBuildMobileCompanionStreamHost: vi.fn(),
  mockBuildMobileStreamUserConfig: vi.fn(),
  mockResolveMobileRuntimeProvider: vi.fn(),
  mockResolveMobileSystemModels: vi.fn()
}))

vi.mock('../../../services/mobile-agent-db-runtime-ref', () => ({
  agentDbRuntimeRef: mockAgentDbRuntimeRef
}))

vi.mock('@baishou/database/expo', () => ({
  releaseExpoAgentDatabaseInstall: () => mockReleaseExpoAgentDatabaseInstall(),
  enterAgentMigrationArchiveImport: vi.fn(),
  exitAgentMigrationArchiveImport: vi.fn(),
  backfillExpoAgentMessagesFts: vi.fn()
}))

vi.mock('@baishou/database', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@baishou/database')>()
  return {
    ...actual,
    shadowConnectionManager: {
      disconnect: () => mockShadowDisconnect()
    }
  }
})

vi.mock('expo-sqlite', () => ({
  deleteDatabaseAsync: (...args: unknown[]) => mockDeleteDatabaseAsync(...args)
}))

vi.mock('../../../services/mobile-app-paths', () => ({
  getAppDocumentDirectory: () => 'file:///sandbox/'
}))

vi.mock('../../../services/mobile-agent-db-recovery.service', () => ({
  MOBILE_AGENT_DB_NAME: 'baishou_next_mobile.db'
}))

vi.mock('../../../services/mobile-sandbox-fs', () => ({
  deleteAsync: (...args: unknown[]) => mockDeleteAsync(...args)
}))

vi.mock('../../../services/mobile-vault-runtime-cleanup', () => ({
  clearAllVaultShadowIndexes: (...args: unknown[]) => mockClearAllVaultShadowIndexes(...args)
}))

vi.mock('../../../services/mobile-vault-auto-heal.service', () => ({
  invalidateAutoHealRootCache: vi.fn()
}))

vi.mock('@react-native-async-storage/async-storage', () => ({
  default: {
    getAllKeys: () => mockAsyncStorageGetAllKeys(),
    multiRemove: (...args: unknown[]) => mockAsyncStorageMultiRemove(...args)
  }
}))

vi.mock('../../../services/mobile-agent-gate.service', () => ({
  ensureMobileAgentGateInboxBridge: vi.fn(),
  hydrateMobileAgentGateInbox: vi.fn().mockResolvedValue(undefined)
}))

vi.mock('../../../services/mobile-context-at-message.service', () => ({
  buildMobileStreamUserConfig: (...args: unknown[]) => mockBuildMobileStreamUserConfig(...args),
  resolveAssistantCompressionPrefs: vi.fn().mockResolvedValue(undefined),
  resolveAssistantContextWindow: vi.fn().mockResolvedValue(undefined),
  resolveAssistantEmojiPrefs: vi.fn().mockResolvedValue(undefined)
}))

vi.mock('../../../services/mobile-companion-stream-host', () => ({
  buildMobileCompanionStreamHost: (...args: unknown[]) =>
    mockBuildMobileCompanionStreamHost(...args),
  resolveMobileRuntimeProvider: (...args: unknown[]) => mockResolveMobileRuntimeProvider(...args),
  resolveMobileSystemModels: (...args: unknown[]) => mockResolveMobileSystemModels(...args)
}))

vi.mock('../../../services/mobile-reasoning-effort-session', () => ({
  applyMobileSessionReasoningEffort: vi.fn((cfg: Record<string, unknown>) => cfg)
}))

vi.mock('../web-fetch', () => ({
  webFetchContent: vi.fn(),
  fetchSearchPageHtml: vi.fn()
}))

vi.mock('../../../services/mobile-agent-db-checkpoint.util', () => ({
  checkpointAgentDatabaseForExport: vi.fn().mockResolvedValue(undefined)
}))

vi.mock('../../../services/mobile-agent-db-runtime', () => ({
  createSummaryPipelineServices: vi.fn()
}))

vi.mock('../../../cache/mobile-cache-coordinator', () => ({
  emitSyncMutation: vi.fn(),
  emitVaultSwitchMutation: vi.fn()
}))

vi.mock('../../../services/mobile-rag-vault-scope', () => ({
  attachMobileRagVaultScope: vi.fn((deps: unknown) => deps)
}))

vi.mock('../../../services/mobile-diary-embedding.service', () => ({
  setMobileDiaryEmbeddingDeps: vi.fn()
}))

vi.mock('../../../services/mobile-rag.service', () => ({
  createMobileRagService: vi.fn()
}))

vi.mock('../../../lib/assistant-avatar-reconcile.util', () => ({
  reconcileAssistantAvatarsAfterStorageChange: vi.fn().mockResolvedValue(undefined)
}))

vi.mock('../../../lib/user-avatar-reconcile.util', () => ({
  reconcileUserAvatarProfileAfterStorageChange: vi.fn().mockResolvedValue(undefined)
}))

vi.mock('../../../services/mobile-vault-runtime.service', () => ({
  registerVaultBootstrapDeps: vi.fn(),
  rebootstrapAfterStorageRootChange: vi.fn()
}))

vi.mock('../../../services/mobile-legacy-migration.service', () => ({
  runMobileLegacyZipMigration: vi.fn()
}))

import { registerMobileAgentGateCanceller } from '../../../services/mobile-agent-runtime-quiesce'
import { resetCleanMobileAgentDatabase } from '../workspace-switch-db-reset.helper'
import { createArchiveDbBridge } from '../archive-db-bridge'
import { createMobileAgentGateRuntime } from '../agent-gate-runtime'
import { createStartAgentChat } from '../start-agent-chat'
import { mobileDeveloperService } from '../../../services/developer.service'

describe('Mobile teardown quiesce & persistence timer disposal across DB switch paths', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    callOrder.length = 0
    abortAllAgentStreamSessions({ discardOutput: true })
    registerMobileAgentGateCanceller(null)
    mockAgentDbRuntimeRef.current = null

    mockReleaseExpoAgentDatabaseInstall.mockImplementation(async () => {
      callOrder.push('releaseExpoAgentDatabaseInstall')
    })
    mockDeleteDatabaseAsync.mockImplementation(async (name: string) => {
      callOrder.push(`deleteDatabase:${name}`)
    })
    mockShadowDisconnect.mockResolvedValue(undefined)
    mockClearAllVaultShadowIndexes.mockResolvedValue(undefined)
    mockDeleteAsync.mockResolvedValue(undefined)
    mockAsyncStorageGetAllKeys.mockResolvedValue([])
    mockAsyncStorageMultiRemove.mockResolvedValue(undefined)
  })

  it('resetCleanMobileAgentDatabase quiesces streams and disposes runtime timers before releasing and unlinking SQLite', async () => {
    registerMobileAgentGateCanceller((reason) => {
      callOrder.push(`cancelGate:${reason ?? ''}`)
    })
    const claim = claimAgentStreamSession('sess-reset-1')
    claim.signal.addEventListener('abort', () => {
      callOrder.push('streamAborted')
      queueMicrotask(() => releaseAgentStreamSession('sess-reset-1', claim.generation))
    })

    mockAgentDbRuntimeRef.current = {
      sessionManager: { dispose: () => callOrder.push('dispose:sessionManager') },
      settingsManager: { dispose: () => callOrder.push('dispose:settingsManager') }
    }

    const fileSystem = {
      exists: vi.fn(async (p: string) => p.endsWith('baishou_next_mobile.db')),
      unlink: vi.fn(async (p: string) => {
        callOrder.push(`unlink:${p}`)
      })
    } as any

    await resetCleanMobileAgentDatabase(fileSystem)

    expect(callOrder).toEqual([
      'streamAborted',
      'cancelGate:mobile-workspace-switch-db-reset',
      'dispose:sessionManager',
      'dispose:settingsManager',
      'releaseExpoAgentDatabaseInstall',
      'unlink:file:///sandbox/SQLite/baishou_next_mobile.db',
      'deleteDatabase:baishou_next_mobile.db'
    ])
  })

  it('archiveDbBridge.replaceAgentDatabaseFrom quiesces streams and disposes runtime timers before releasing DB and copying archive DB', async () => {
    registerMobileAgentGateCanceller((reason) => {
      callOrder.push(`cancelGate:${reason ?? ''}`)
    })
    mockAgentDbRuntimeRef.current = {
      sessionManager: { dispose: () => callOrder.push('dispose:sessionManager') },
      settingsManager: { dispose: () => callOrder.push('dispose:settingsManager') }
    }

    const fileSystem = {
      exists: vi.fn(async (p: string) => p.endsWith('-wal')),
      unlink: vi.fn(async (p: string) => {
        callOrder.push(`unlink:${p}`)
      }),
      copyFile: vi.fn(async (src: string, dest: string) => {
        callOrder.push(`copy:${src}->${dest}`)
      })
    } as any

    const reloadAgentDatabaseRef = {
      current: vi.fn(async (opts?: { preserveExistingFile?: boolean }) => {
        callOrder.push(`reload:preserve=${Boolean(opts?.preserveExistingFile)}`)
      })
    }

    const bridge = createArchiveDbBridge({
      fileSystem,
      pathService: {} as any,
      vaultService: {} as any,
      refs: { reloadAgentDatabaseRef } as any,
      isMounted: () => true,
      setValue: vi.fn()
    })

    await bridge.replaceAgentDatabaseFrom('file:///tmp/archive-agent.db')

    expect(callOrder).toEqual([
      'cancelGate:mobile-archive-db-replace',
      'dispose:sessionManager',
      'dispose:settingsManager',
      'releaseExpoAgentDatabaseInstall',
      'unlink:file:///sandbox/SQLite/baishou_next_mobile.db-wal',
      'copy:file:///tmp/archive-agent.db->file:///sandbox/SQLite/baishou_next_mobile.db',
      'reload:preserve=true'
    ])
  })

  it('developerService.clearAllData quiesces streams and disposes timers before removing files and releasing DB', async () => {
    registerMobileAgentGateCanceller((reason) => {
      callOrder.push(`cancelGate:${reason ?? ''}`)
    })
    const depDispose = vi.fn(() => callOrder.push('dispose:depSessionManager'))
    mockAgentDbRuntimeRef.current = {
      sessionManager: { dispose: () => callOrder.push('dispose:runtimeSessionManager') },
      settingsManager: { dispose: () => callOrder.push('dispose:runtimeSettingsManager') }
    }

    const fileSystem = {
      exists: vi.fn(async () => true),
      readdir: vi.fn(async () => ['Personal']),
      rm: vi.fn(async (target: string) => {
        callOrder.push(`rm:${target}`)
      })
    } as any

    const result = await mobileDeveloperService.clearAllData({
      diaryService: {} as any,
      pathService: {
        getRootDirectory: vi.fn().mockResolvedValue('/root-demo'),
        getGlobalRegistryDirectory: vi.fn().mockResolvedValue('/root-demo/.baishou'),
        invalidateRootDirectoryCache: vi.fn()
      } as any,
      fileSystem,
      vaultService: {
        initRegistry: vi.fn().mockResolvedValue(undefined)
      } as any,
      sessionManager: { dispose: depDispose } as any
    })

    expect(result.success).toBe(true)
    expect(callOrder.indexOf('cancelGate:mobile-clear-all-data')).toBe(0)
    expect(callOrder.indexOf('dispose:depSessionManager')).toBeGreaterThan(0)
    expect(callOrder.indexOf('dispose:runtimeSessionManager')).toBeGreaterThan(0)
    expect(callOrder.indexOf('dispose:runtimeSettingsManager')).toBeGreaterThan(0)
    expect(callOrder.indexOf('rm:/root-demo/Personal')).toBeGreaterThan(
      callOrder.indexOf('dispose:runtimeSettingsManager')
    )
    expect(callOrder.indexOf('releaseExpoAgentDatabaseInstall')).toBeGreaterThan(
      callOrder.indexOf('rm:/root-demo/Personal')
    )
  })

  it('createMobileAgentGateRuntime.cancelAllPending cancels every pending gate across distinct sessions', async () => {
    const runtime = createMobileAgentGateRuntime({
      get: vi.fn().mockResolvedValue(null),
      set: vi.fn().mockResolvedValue(undefined)
    })
    const gate = runtime.getAgentGate()

    const pendingA = gate
      .assert({
        sessionId: 'sess-gate-a',
        vaultName: 'Personal',
        kind: AgentGateKind.Tool,
        action: 'diary.delete',
        title: 'Delete sample diary A'
      })
      .then(
        () => 'approved',
        (err: unknown) => (err instanceof Error ? err.message : String(err))
      )
    const pendingB = gate
      .assert({
        sessionId: 'sess-gate-b',
        vaultName: 'Personal',
        kind: AgentGateKind.Tool,
        action: 'diary.delete',
        title: 'Delete sample diary B'
      })
      .then(
        () => 'approved',
        (err: unknown) => (err instanceof Error ? err.message : String(err))
      )

    expect(gate.listPending().length).toBe(2)

    runtime.cancelAllPending('mobile-vault-switch')

    const [resA, resB] = await Promise.all([pendingA, pendingB])
    expect(resA).not.toBe('approved')
    expect(resB).not.toBe('approved')
    expect(gate.listPending()).toHaveLength(0)
  })

  it('createStartAgentChat skips flushSessionToDisk on teardown discard or runtime swap and flushes normally otherwise', async () => {
    const flushSessionToDisk = vi.fn().mockResolvedValue(undefined)
    const activeRuntime = {
      sessionRepo: {},
      snapshotRepo: {},
      assistantManager: {},
      sessionManager: { flushSessionToDisk },
      settingsManager: {
        get: vi.fn(async (key: string) => {
          if (key === 'ai_providers') {
            return [{ id: 'p-demo', isEnabled: true }]
          }
          if (key === 'global_models') {
            return { globalDialogueProviderId: 'p-demo', globalDialogueModelId: 'model-demo' }
          }
          return null
        })
      }
    }
    mockAgentDbRuntimeRef.current = activeRuntime
    mockResolveMobileRuntimeProvider.mockReturnValue({ config: { id: 'p-demo' } })
    mockResolveMobileSystemModels.mockReturnValue({})
    mockBuildMobileStreamUserConfig.mockResolvedValue({})
    mockBuildMobileCompanionStreamHost.mockResolvedValue({})

    let capturedFlush: ((id: string) => Promise<void>) | undefined
    const agentService = {
      streamChat: vi.fn(async (opts: { flushSessionToDisk?: (id: string) => Promise<void> }) => {
        capturedFlush = opts.flushSessionToDisk
      })
    } as any

    const startChat = createStartAgentChat({
      agentService,
      toolRegistry: {} as any,
      registry: {} as any,
      agentDbRuntimeRef: mockAgentDbRuntimeRef,
      getDiarySearcher: () => undefined
    })

    const claim = claimAgentStreamSession('sess-flush-1')
    await startChat(
      'sess-flush-1',
      'hello',
      {
        onTextDelta: () => {},
        onFinish: () => {},
        onError: () => {}
      },
      {
        abortSignal: claim.signal,
        streamClaimGeneration: claim.generation
      }
    )

    expect(capturedFlush).toBeTypeOf('function')

    // 1) 正常活跃且 runtime 未切换时，允许落盘
    await capturedFlush!('sess-flush-1')
    expect(flushSessionToDisk).toHaveBeenCalledTimes(1)

    // 2) runtime 被热切到新实例时，旧回调必须跳过落盘
    mockAgentDbRuntimeRef.current = { id: 'reloaded-runtime' }
    await capturedFlush!('sess-flush-1')
    expect(flushSessionToDisk).toHaveBeenCalledTimes(1)

    // 3) runtime 恢复但流被拆解打标 discardOutput + abort 时，必须跳过落盘
    mockAgentDbRuntimeRef.current = activeRuntime
    abortAllAgentStreamSessions({ discardOutput: true })
    await capturedFlush!('sess-flush-1')
    expect(flushSessionToDisk).toHaveBeenCalledTimes(1)

    releaseAgentStreamSession('sess-flush-1', claim.generation)
  })
})
