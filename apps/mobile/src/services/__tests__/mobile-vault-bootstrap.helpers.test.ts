import { beforeEach, describe, expect, it, vi } from 'vitest'

const {
  mockScheduleVaultEcosystemResync,
  mockRegisterDeps,
  mockRunWhenVaultReady,
  mockRestartVaultWatchers,
  mockBindShadowVaultScanState,
  mockNotifyMobileSessionChanged,
  mockEnsureDefaultLatteAssistant,
  mockRunMobileDerivedIndexHydration,
  mockResolveMobileEmbeddingForHydration,
  mockAutoHealMobileDerivativeVaults,
  mockAgentDbRuntimeRef
} = vi.hoisted(() => ({
  mockScheduleVaultEcosystemResync: vi.fn().mockResolvedValue(undefined),
  mockRegisterDeps: vi.fn(),
  mockRunWhenVaultReady: vi.fn().mockResolvedValue(undefined),
  mockRestartVaultWatchers: vi.fn().mockResolvedValue(undefined),
  mockBindShadowVaultScanState: vi.fn(),
  mockNotifyMobileSessionChanged: vi.fn(),
  mockEnsureDefaultLatteAssistant: vi.fn().mockResolvedValue(undefined),
  mockRunMobileDerivedIndexHydration: vi.fn().mockResolvedValue(undefined),
  mockResolveMobileEmbeddingForHydration: vi.fn().mockResolvedValue({
    embeddingProvider: null,
    embeddingModelId: null
  }),
  mockAutoHealMobileDerivativeVaults: vi.fn().mockResolvedValue(undefined),
  mockAgentDbRuntimeRef: { current: null as null | { drizzleDb: unknown; sqlExecutor?: unknown } }
}))

vi.mock('@baishou/core-mobile', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@baishou/core-mobile')>()
  return {
    ...actual,
    ensureDefaultLatteAssistant: (...args: unknown[]) => mockEnsureDefaultLatteAssistant(...args)
  }
})

vi.mock('../mobile-vault-resync.service', () => ({
  scheduleVaultEcosystemResync: (...args: unknown[]) => mockScheduleVaultEcosystemResync(...args)
}))

vi.mock('../mobile-bootstrapper.service', () => ({
  createThrottledSessionImportNotifier: () => vi.fn(),
  mobileDataBootstrapper: {
    registerDeps: (...args: unknown[]) => mockRegisterDeps(...args),
    runWhenVaultReady: (...args: unknown[]) => mockRunWhenVaultReady(...args)
  }
}))

vi.mock('../mobile-vault-watcher.helpers', () => ({
  restartVaultWatchers: (...args: unknown[]) => mockRestartVaultWatchers(...args)
}))

vi.mock('../mobile-shadow-scan-state.service', () => ({
  bindShadowVaultScanState: (...args: unknown[]) => mockBindShadowVaultScanState(...args)
}))

vi.mock('../mobile-session-events', () => ({
  notifyMobileSessionChanged: (...args: unknown[]) => mockNotifyMobileSessionChanged(...args)
}))

vi.mock('../mobile-raw-data-source.runtime', () => ({
  runMobileDerivedIndexHydration: (...args: unknown[]) =>
    mockRunMobileDerivedIndexHydration(...args),
  resolveMobileEmbeddingForHydration: (...args: unknown[]) =>
    mockResolveMobileEmbeddingForHydration(...args)
}))

vi.mock('../mobile-vault-auto-heal.service', () => ({
  autoHealMobileDerivativeVaults: (...args: unknown[]) =>
    mockAutoHealMobileDerivativeVaults(...args)
}))

vi.mock('../mobile-agent-db-runtime-ref', () => ({
  agentDbRuntimeRef: mockAgentDbRuntimeRef
}))

vi.mock('../../lib/onboarding-language.util', () => ({
  resolveMobileBootstrapUiLocale: vi.fn().mockResolvedValue('zh')
}))

import { runVaultBootstrap } from '../mobile-vault-bootstrap.helpers'
import { bumpVaultRuntimeGeneration } from '../mobile-vault-runtime-state.helpers'

describe('mobile-vault-bootstrap.helpers runVaultBootstrap', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockAgentDbRuntimeRef.current = null
  })

  it('uses getJournalsBaseDirectory and schedules resync when journals count matches 0 but active vault has unhydrated sessions on disk', async () => {
    const activeVault = {
      id: 'vlt_work',
      name: 'Work',
      path: '/storage/BaiShou_Root/Work',
      createdAt: new Date(),
      lastAccessedAt: new Date()
    }
    const getJournalsBaseDirectory = vi.fn().mockResolvedValue('/storage/ExternalJournals/Work')
    const fileSystem = {
      exists: vi.fn(
        async (target: string) =>
          target === '/storage/ExternalJournals/Work' ||
          target === '/storage/BaiShou_Root/Work/Sessions'
      ),
      readdir: vi.fn(async (target: string) =>
        target === '/storage/BaiShou_Root/Work/Sessions' ? ['session-001.json'] : []
      ),
      stat: vi.fn()
    }
    const diaryStack = {
      shadowRepo: { count: vi.fn().mockResolvedValue(0) },
      shadowIndexSyncService: { setSyncEnabled: vi.fn() }
    }
    const bootstrapDeps = {
      sessionManager: { list: vi.fn().mockResolvedValue([]) },
      assistantManager: { findAll: vi.fn().mockResolvedValue([]) },
      settingsManager: { get: vi.fn().mockResolvedValue({}) },
      summarySyncService: { fullScanArchives: vi.fn().mockResolvedValue(undefined) },
      getActiveVaultName: vi.fn().mockResolvedValue('Work'),
      getActiveVaultId: vi.fn().mockResolvedValue('vlt_work')
    }

    await runVaultBootstrap(
      {
        pathService: {
          getJournalsBaseDirectory,
          getRootDirectory: vi.fn().mockResolvedValue('/storage/BaiShou_Root')
        } as any,
        vaultService: {
          getActiveVault: () => activeVault,
          getAllVaults: () => [activeVault]
        } as any,
        fileSystem: fileSystem as any,
        diaryStack: diaryStack as any,
        bootstrapDeps: bootstrapDeps as any,
        watcherDeps: {} as any
      },
      {
        deferResync: true,
        skipAutoHeal: true,
        resyncReason: 'vault-switch:Work'
      }
    )

    expect(mockBindShadowVaultScanState).toHaveBeenCalledWith(diaryStack.shadowIndexSyncService)
    expect(getJournalsBaseDirectory).toHaveBeenCalledTimes(1)
    expect(mockScheduleVaultEcosystemResync).toHaveBeenCalledTimes(1)
    expect(mockScheduleVaultEcosystemResync).toHaveBeenCalledWith(
      expect.objectContaining({
        shadowIndexSyncService: diaryStack.shadowIndexSyncService
      }),
      'vault-switch:Work',
      expect.any(Function),
      expect.objectContaining({
        skipAutoHeal: true,
        activeVaultOnly: true,
        shouldAbort: expect.any(Function)
      })
    )
    expect(mockRestartVaultWatchers).not.toHaveBeenCalled()
  })

  it('hydrates missing sessions in background on fast path even when shadow journal count matches disk', async () => {
    const activeVault = {
      id: 'vlt_personal',
      name: 'Personal',
      path: '/root/Personal',
      createdAt: new Date(),
      lastAccessedAt: new Date()
    }
    const hydrateSessionsFromDiskIfNeeded = vi.fn().mockResolvedValue({
      hydrated: true,
      reason: 'missing-ids',
      dbCount: 1569,
      diskCount: 1569,
      missingCount: 400
    })
    const onResyncComplete = vi.fn()
    const fileSystem = {
      exists: vi.fn(async (target: string) => target === '/root/Personal/Journals'),
      readdir: vi.fn(async () => []),
      stat: vi.fn()
    }

    await runVaultBootstrap(
      {
        pathService: {
          getJournalsBaseDirectory: vi.fn().mockResolvedValue('/root/Personal/Journals'),
          getRootDirectory: vi.fn().mockResolvedValue('/root')
        } as any,
        vaultService: {
          getActiveVault: () => activeVault,
          getAllVaults: () => [activeVault]
        } as any,
        fileSystem: fileSystem as any,
        diaryStack: {
          shadowRepo: { count: vi.fn().mockResolvedValue(0) },
          shadowIndexSyncService: { setSyncEnabled: vi.fn() }
        } as any,
        bootstrapDeps: {
          sessionManager: {
            list: vi.fn().mockResolvedValue([{ id: 's-existing' }]),
            hydrateSessionsFromDiskIfNeeded
          } as any,
          assistantManager: { findAll: vi.fn().mockResolvedValue([]) } as any,
          settingsManager: { get: vi.fn().mockResolvedValue({}) } as any,
          summarySyncService: { fullScanArchives: vi.fn().mockResolvedValue(undefined) } as any,
          getDiskVaultNames: vi.fn().mockResolvedValue(['Personal', 'Work'])
        },
        watcherDeps: {} as any
      },
      { skipAutoHeal: true, onResyncComplete }
    )

    // 等待异步后台补齐微任务完成
    await new Promise((resolve) => setTimeout(resolve, 20))

    expect(hydrateSessionsFromDiskIfNeeded).toHaveBeenCalledWith(
      expect.objectContaining({
        activeVaultName: 'Personal',
        diskVaultNames: ['Personal', 'Work'],
        onSessionImported: expect.any(Function)
      })
    )
    expect(mockNotifyMobileSessionChanged).toHaveBeenCalledWith('__bootstrap_hydrate__')
    expect(onResyncComplete).toHaveBeenCalledTimes(2)
  })

  it('staggers cold-start fast-path background tasks sequentially and aborts remaining stages on generation change', async () => {
    vi.useFakeTimers()
    try {
      const order: string[] = []
      mockAgentDbRuntimeRef.current = { drizzleDb: { mock: true } }
      const activeVault = {
        id: 'vlt_personal',
        name: 'Personal',
        path: '/root/Personal',
        createdAt: new Date(),
        lastAccessedAt: new Date()
      }

      const hydrateSessionsFromDiskIfNeeded = vi.fn(async () => {
        order.push('1:sessions')
        return {
          hydrated: false,
          reason: 'already-synced',
          dbCount: 1,
          diskCount: 1,
          missingCount: 0
        }
      })
      const fullScanArchives = vi.fn(async () => {
        order.push('2:summaries')
      })
      mockRunMobileDerivedIndexHydration.mockImplementation(async () => {
        order.push('3:derived')
      })
      mockAutoHealMobileDerivativeVaults.mockImplementation(async () => {
        order.push('4:autoHeal')
      })

      const fileSystem = {
        exists: vi.fn(async (target: string) => target === '/root/Personal/Journals'),
        readdir: vi.fn(async () => []),
        stat: vi.fn()
      }

      const buildDeps = () => ({
        pathService: {
          getJournalsBaseDirectory: vi.fn().mockResolvedValue('/root/Personal/Journals'),
          getRootDirectory: vi.fn().mockResolvedValue('/root')
        } as any,
        vaultService: {
          getActiveVault: () => activeVault,
          getAllVaults: () => [activeVault]
        } as any,
        fileSystem: fileSystem as any,
        diaryStack: {
          shadowRepo: { count: vi.fn().mockResolvedValue(0) },
          shadowIndexSyncService: { setSyncEnabled: vi.fn() }
        } as any,
        bootstrapDeps: {
          sessionManager: {
            list: vi.fn().mockResolvedValue([{ id: 's-1' }]),
            hydrateSessionsFromDiskIfNeeded
          } as any,
          assistantManager: { findAll: vi.fn().mockResolvedValue([]) } as any,
          settingsManager: { get: vi.fn().mockResolvedValue({}) } as any,
          summarySyncService: { fullScanArchives } as any,
          getDiskVaultNames: vi.fn().mockResolvedValue(['Personal'])
        },
        watcherDeps: {} as any
      })

      await runVaultBootstrap(buildDeps(), { fastPathStageDelayMs: 100 })

      // 仅 Stage 1 启动，其余 3 路后台任务不会在启动瞬间齐发
      await vi.advanceTimersByTimeAsync(10)
      expect(order).toEqual(['1:sessions'])

      await vi.advanceTimersByTimeAsync(100)
      expect(order).toEqual(['1:sessions', '2:summaries'])

      await vi.advanceTimersByTimeAsync(100)
      expect(order).toEqual(['1:sessions', '2:summaries', '3:derived'])

      await vi.advanceTimersByTimeAsync(100)
      expect(order).toEqual(['1:sessions', '2:summaries', '3:derived', '4:autoHeal'])

      // 若阶段之间发生小窝/存储根切换（generation 递增），后续未启动阶段应立刻中止
      order.length = 0
      await runVaultBootstrap(buildDeps(), { fastPathStageDelayMs: 100 })
      await vi.advanceTimersByTimeAsync(10)
      expect(order).toEqual(['1:sessions'])
      bumpVaultRuntimeGeneration()
      await vi.advanceTimersByTimeAsync(500)
      expect(order).toEqual(['1:sessions'])
    } finally {
      vi.useRealTimers()
    }
  })

  it('hydrates disk settings via fullResyncFromDisk on cold-start fast path so untouched domain files are never lost', async () => {
    const activeVault = {
      id: 'vlt_personal',
      name: 'Personal',
      path: '/root/Personal',
      createdAt: new Date(),
      lastAccessedAt: new Date()
    }
    const fullResyncFromDisk = vi.fn().mockResolvedValue(undefined)
    const fileSystem = {
      exists: vi.fn(async (target: string) => target === '/root/Personal/Journals'),
      readdir: vi.fn(async () => []),
      stat: vi.fn()
    }

    await runVaultBootstrap(
      {
        pathService: {
          getJournalsBaseDirectory: vi.fn().mockResolvedValue('/root/Personal/Journals'),
          getRootDirectory: vi.fn().mockResolvedValue('/root')
        } as any,
        vaultService: {
          getActiveVault: () => activeVault,
          getAllVaults: () => [activeVault]
        } as any,
        fileSystem: fileSystem as any,
        diaryStack: {
          shadowRepo: { count: vi.fn().mockResolvedValue(0) },
          shadowIndexSyncService: { setSyncEnabled: vi.fn() }
        } as any,
        bootstrapDeps: {
          sessionManager: {
            list: vi.fn().mockResolvedValue([{ id: 's-1' }]),
            hydrateSessionsFromDiskIfNeeded: vi.fn().mockResolvedValue({
              hydrated: false,
              reason: 'already-synced',
              dbCount: 1,
              diskCount: 1,
              missingCount: 0
            })
          } as any,
          assistantManager: { findAll: vi.fn().mockResolvedValue([]) } as any,
          settingsManager: {
            get: vi.fn().mockResolvedValue({}),
            fullResyncFromDisk
          } as any,
          summarySyncService: { fullScanArchives: vi.fn().mockResolvedValue(undefined) } as any,
          getDiskVaultNames: vi.fn().mockResolvedValue(['Personal'])
        },
        watcherDeps: {} as any
      },
      { skipAutoHeal: true }
    )

    expect(fullResyncFromDisk).toHaveBeenCalledTimes(1)
  })
})
