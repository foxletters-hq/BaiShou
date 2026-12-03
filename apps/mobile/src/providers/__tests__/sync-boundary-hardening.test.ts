import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { IncrementalSyncPlanPreview, S3SyncConfig } from '@baishou/shared'

type EffectCleanup = (() => void) | void
interface EffectSlot {
  deps: unknown[] | undefined
  cleanup: EffectCleanup
  pendingRun: (() => EffectCleanup) | null
}

const hookSlots: unknown[] = []
const effectSlots: EffectSlot[] = []
let slotCursor = 0

function resetReactHarness() {
  for (const slot of effectSlots) slot.cleanup?.()
  hookSlots.length = 0
  effectSlots.length = 0
  slotCursor = 0
}

function depsChanged(prev: unknown[] | undefined, next: unknown[] | undefined): boolean {
  if (!prev || !next || prev.length !== next.length) return true
  return prev.some((val, i) => !Object.is(val, next[i]))
}

function renderWithEffects<T>(renderFn: () => T): T {
  slotCursor = 0
  const result = renderFn()
  for (const slot of effectSlots) {
    if (slot.pendingRun) {
      const run = slot.pendingRun
      slot.pendingRun = null
      slot.cleanup?.()
      slot.cleanup = run()
    }
  }
  return result
}

vi.mock('react', () => ({
  useRef: (initial: unknown) => {
    const idx = slotCursor++
    if (!(idx in hookSlots)) hookSlots[idx] = { current: initial }
    return hookSlots[idx]
  },
  useState: (initial: unknown) => {
    const idx = slotCursor++
    if (!(idx in hookSlots)) {
      hookSlots[idx] = typeof initial === 'function' ? (initial as () => unknown)() : initial
    }
    const setState = (next: unknown) => {
      hookSlots[idx] =
        typeof next === 'function' ? (next as (prev: unknown) => unknown)(hookSlots[idx]) : next
    }
    return [hookSlots[idx], setState]
  },
  useCallback: <T extends (...args: any[]) => any>(fn: T) => fn,
  useMemo: <T>(factory: () => T) => factory(),
  useEffect: (fn: () => EffectCleanup, deps?: unknown[]) => {
    const idx = slotCursor++
    const existing = hookSlots[idx] as EffectSlot | undefined
    if (!existing) {
      const slot: EffectSlot = { deps, cleanup: undefined, pendingRun: fn }
      hookSlots[idx] = slot
      effectSlots.push(slot)
    } else if (depsChanged(existing.deps, deps)) {
      existing.deps = deps
      existing.pendingRun = fn
    }
  }
}))

const mocks = vi.hoisted(() => {
  const createSub = <T extends (...args: any[]) => void>() => {
    const listeners = new Set<T>()
    const subscribe = vi.fn((listener: T) => {
      listeners.add(listener)
      return vi.fn(() => {
        listeners.delete(listener)
      })
    })
    return { listeners, subscribe }
  }

  const appStateListeners = new Set<(state: string) => void>()
  const appStateAddListener = vi.fn((_event: string, listener: (state: string) => void) => {
    appStateListeners.add(listener)
    return {
      remove: vi.fn(() => {
        appStateListeners.delete(listener)
      })
    }
  })

  const domainBus = createSub<(ev: { domain?: string }) => void>()
  const diaryPatch = createSub<() => void>()
  const cloudTrigger = createSub<(reason: string) => void>()
  const cloudSession = createSub<() => void>()
  const realtime = createSub<(ev: { type: string; headRevision: number }) => void>()

  return {
    appStateListeners,
    appStateAddListener,
    domainBus,
    diaryPatch,
    cloudTrigger,
    cloudSession,
    realtime,
    realtimeSetForegroundActive: vi.fn(),
    planIncrementalSyncWithVaultRegistry: vi.fn(),
    verifyMobileOfficialCloudForAutoSync: vi.fn(async () => true),
    verifyMobileOfficialCloudBeforePlan: vi.fn(async () => 'allowed' as const),
    executeMobileDirectOfficialCloudSync: vi.fn(async () => undefined),
    executeMobileReadonlyGraceSync: vi.fn(async () => undefined),
    checkMobileOfficialCloudRemoteHead: vi.fn(async () => ({
      hasRemoteChanges: true,
      localHeadRevision: 1,
      subscriptionStatus: 'active' as const
    })),
    sessionStore: {
      ensureLoaded: vi.fn(async () => {}),
      isSyncReady: vi.fn(() => true),
      getLastAutoSyncAt: vi.fn(() => null),
      getLastSyncSummary: vi.fn(() => null),
      setLastAutoSyncAt: vi.fn(async () => {}),
      recordSyncCompleted: vi.fn(async () => {})
    }
  }
})

vi.mock('react-native', () => ({
  AppState: { currentState: 'active', addEventListener: mocks.appStateAddListener },
  BackHandler: { addEventListener: vi.fn(() => ({ remove: vi.fn() })) }
}))

vi.mock('@baishou/core-mobile', () => ({
  domainMutationBus: { subscribe: mocks.domainBus.subscribe }
}))

vi.mock('@baishou/shared/cache', () => ({
  subscribeDiaryListSavedPatch: mocks.diaryPatch.subscribe
}))

vi.mock('../../services/incremental-sync-vault-registry', () => ({
  planIncrementalSyncWithVaultRegistry: mocks.planIncrementalSyncWithVaultRegistry,
  reconcileVaultRegistryForIncrementalSync: vi.fn(async () => {})
}))

vi.mock('../../services/mobile-baishou-cloud-session.store', () => ({
  mobileBaiShouCloudSessionStore: mocks.sessionStore,
  subscribeMobileCloudAuthRevoked: vi.fn(() => () => {}),
  subscribeMobileCloudAutoSyncTrigger: mocks.cloudTrigger.subscribe,
  subscribeMobileCloudSessionChange: mocks.cloudSession.subscribe
}))

vi.mock('../../services/mobile-baishou-cloud-realtime.service', () => ({
  mobileBaiShouCloudRealtimeClient: {
    setForegroundActive: mocks.realtimeSetForegroundActive,
    subscribe: mocks.realtime.subscribe
  },
  checkMobileOfficialCloudRemoteHead: mocks.checkMobileOfficialCloudRemoteHead,
  readMobileLocalKnownHeadRevision: vi.fn(async () => 0)
}))

vi.mock('../../services/mobile-official-cloud-sync-guard', async (importOriginal) => {
  const actual =
    await importOriginal<typeof import('../../services/mobile-official-cloud-sync-guard')>()
  return {
    ...actual,
    verifyMobileOfficialCloudForAutoSync: mocks.verifyMobileOfficialCloudForAutoSync,
    verifyMobileOfficialCloudBeforePlan: mocks.verifyMobileOfficialCloudBeforePlan,
    executeMobileDirectOfficialCloudSync: mocks.executeMobileDirectOfficialCloudSync,
    executeMobileReadonlyGraceSync: mocks.executeMobileReadonlyGraceSync
  }
})

import { useOfficialCloudAutoSync } from '../useOfficialCloudAutoSync'
import {
  useRunMobileIncrementalSync,
  type UseRunMobileIncrementalSyncParams
} from '../useRunMobileIncrementalSync'

function createSafePreview(): IncrementalSyncPlanPreview {
  return {
    activeVaultName: 'Default',
    registeredVaults: ['Default'],
    vaultSummaries: [],
    items: [
      {
        filePath: 'Default/Journals/2026/11/2026-11-26.md',
        action: 'upload',
        vaultScope: 'Default',
        sizeBytes: 256
      }
    ],
    warnings: [],
    changeCount: 1,
    skippedCount: 0,
    totalUploadBytes: 256,
    totalDownloadBytes: 0,
    boundaryIssues: {
      unknownVaultPaths: [],
      diskVaultsNotInRegistry: [],
      registryVaultsMissingOnDisk: []
    },
    isFirstSync: false,
    requiresHighDivergenceConfirm: false,
    deletePropagationBlocked: false,
    requiresDeletePropagationChoice: false
  }
}

function createSyncConfig(target: 's3' | 'webdav' | 'baishou-cloud'): S3SyncConfig {
  return {
    target,
    enabled: true,
    endpoint: target === 's3' ? 'https://s3.example.com' : '',
    region: 'auto',
    bucket: target === 's3' ? 'demo-bucket' : '',
    webdavUrl: target === 'webdav' ? 'https://dav.example.com/dav' : undefined,
    accessKey: target === 'baishou-cloud' ? '' : 'demo-key',
    secretKey: target === 'baishou-cloud' ? '' : 'demo-secret',
    path: '/baishou-sync/',
    cloudApiBaseUrl: target === 'baishou-cloud' ? 'https://api.example.com' : undefined,
    cloudReady: target === 'baishou-cloud' ? true : undefined
  }
}

function createMockServices(getConfig: () => Promise<S3SyncConfig>) {
  return {
    pathService: { getRootDirectory: vi.fn(async () => '/mock-vault-root') },
    fileSystem: { exists: vi.fn(async () => false), readText: vi.fn(async () => '') },
    vaultService: {},
    incrementalSyncService: {
      getConfig,
      isConfigured: vi.fn(async () => true),
      sync: vi.fn(async () => ({
        uploaded: 1,
        downloaded: 0,
        conflicts: 0,
        skipped: 0,
        duration: 120
      })),
      awaitPostSyncMaintenance: vi.fn(async () => {}),
      setPostSyncProgressListener: vi.fn()
    }
  } as any
}

function createRunManualParams(
  services: any,
  overrides: Partial<UseRunMobileIncrementalSyncParams> = {}
): UseRunMobileIncrementalSyncParams {
  return {
    services,
    dbReady: true,
    isConfigured: true,
    isSyncing: false,
    isPlanning: false,
    planDialogOpen: false,
    syncingRef: { current: false },
    confirmingRef: { current: false },
    activeAutoSyncPromiseRef: { current: null },
    planGenerationRef: { current: 0 },
    planPreparedAtRef: { current: null },
    planVaultRegistryFingerprintRef: { current: null },
    syncAbortRef: { current: null },
    overlayRef: { current: { publish: vi.fn(), reset: vi.fn() } },
    t: ((key: string, fallback?: string) => fallback ?? key) as any,
    toast: {
      showSuccess: vi.fn(),
      showError: vi.fn(),
      showWarning: vi.fn(),
      showInfo: vi.fn()
    },
    confirmNotConfigured: vi.fn(async () => false),
    navigateToSettings: vi.fn(),
    beginSyncAbortController: () => new AbortController().signal,
    abortActiveSyncFlow: vi.fn(),
    resolveCellularTrafficWarning: async () => false,
    executeIncrementalSync: vi.fn(async () => undefined),
    finishIncrementalSync: vi.fn(async () => {}),
    clearPendingWifi: vi.fn(),
    setIsPlanning: vi.fn(),
    setIsSyncing: vi.fn(),
    setShowCellularTrafficWarning: vi.fn(),
    setPlanPreview: vi.fn(),
    setPlanDialogOpen: vi.fn(),
    setPlanConfirmEligibleAt: vi.fn(),
    ...overrides
  }
}

describe('mobile sync boundary hardening (P0/P1/P2)', () => {
  beforeEach(() => {
    resetReactHarness()
    vi.clearAllMocks()
    mocks.appStateListeners.clear()
    mocks.domainBus.listeners.clear()
    mocks.diaryPatch.listeners.clear()
    mocks.cloudTrigger.listeners.clear()
    mocks.cloudSession.listeners.clear()
    mocks.realtime.listeners.clear()
  })

  afterEach(() => {
    resetReactHarness()
    vi.useRealTimers()
  })

  it('registers ZERO background listeners, timers, SSE, or config disk reads in self-hosted mode', async () => {
    vi.useFakeTimers()
    const getConfig = vi.fn(async () => createSyncConfig('s3'))
    const services = createMockServices(getConfig)
    const activeAutoSyncPromiseRef = { current: null as Promise<void> | null }

    renderWithEffects(() =>
      useOfficialCloudAutoSync({
        services,
        dbReady: true,
        isOfficialCloudActive: false,
        isOnline: true,
        isEnabled: true,
        isConfigured: true,
        planDialogOpen: false,
        syncingRef: { current: false },
        confirmingRef: { current: false },
        activeAutoSyncPromiseRef,
        resolveCellularTrafficWarning: async () => false,
        onSurfaceConfirmDialog: vi.fn()
      })
    )

    await vi.advanceTimersByTimeAsync(5 * 60_000)

    expect(mocks.appStateAddListener).not.toHaveBeenCalled()
    expect(mocks.domainBus.subscribe).not.toHaveBeenCalled()
    expect(mocks.diaryPatch.subscribe).not.toHaveBeenCalled()
    expect(mocks.cloudTrigger.subscribe).not.toHaveBeenCalled()
    expect(mocks.realtime.subscribe).not.toHaveBeenCalled()
    expect(mocks.realtimeSetForegroundActive).toHaveBeenCalledWith(false)
    expect(mocks.realtimeSetForegroundActive).not.toHaveBeenCalledWith(true, expect.anything())
    expect(getConfig).not.toHaveBeenCalled()
    expect(mocks.planIncrementalSyncWithVaultRegistry).not.toHaveBeenCalled()
    expect(activeAutoSyncPromiseRef.current).toBeNull()
  })

  it('tears down all auto-sync listeners and SSE immediately when switching from official-cloud to self-hosted', async () => {
    vi.useFakeTimers()
    const getConfig = vi.fn(async () => createSyncConfig('baishou-cloud'))
    const services = createMockServices(getConfig)
    const syncingRef = { current: false }
    const confirmingRef = { current: false }
    const renderAutoSync = (isOfficialCloudActive: boolean) =>
      renderWithEffects(() =>
        useOfficialCloudAutoSync({
          services,
          dbReady: true,
          isOfficialCloudActive,
          isOnline: true,
          isEnabled: true,
          isConfigured: true,
          planDialogOpen: false,
          syncingRef,
          confirmingRef,
          resolveCellularTrafficWarning: async () => false,
          onSurfaceConfirmDialog: vi.fn()
        })
      )

    renderAutoSync(true)
    expect(mocks.appStateListeners.size).toBeGreaterThan(0)
    expect(mocks.domainBus.listeners.size).toBe(1)
    expect(mocks.diaryPatch.listeners.size).toBe(1)
    expect(mocks.realtime.listeners.size).toBe(1)

    renderAutoSync(false)
    expect(mocks.appStateListeners.size).toBe(0)
    expect(mocks.domainBus.listeners.size).toBe(0)
    expect(mocks.diaryPatch.listeners.size).toBe(0)
    expect(mocks.cloudTrigger.listeners.size).toBe(0)
    expect(mocks.realtime.listeners.size).toBe(0)
    expect(mocks.realtimeSetForegroundActive).toHaveBeenLastCalledWith(false)

    const configCallsAfterSwitch = getConfig.mock.calls.length
    await vi.advanceTimersByTimeAsync(3 * 60_000)
    expect(getConfig).toHaveBeenCalledTimes(configCallsAfterSwitch)
    expect(mocks.planIncrementalSyncWithVaultRegistry).not.toHaveBeenCalled()
  })

  it('never exposes activeAutoSyncPromiseRef during config read and never swallows self-hosted manual sync', async () => {
    vi.useFakeTimers()
    let resolvePendingConfig: ((cfg: S3SyncConfig) => void) | null = null
    let callCount = 0
    const selfHostedCfg = createSyncConfig('s3')
    const getConfig = vi.fn(() => {
      callCount += 1
      if (callCount === 1) {
        return new Promise<S3SyncConfig>((resolve) => {
          resolvePendingConfig = resolve
        })
      }
      return Promise.resolve(selfHostedCfg)
    })

    const services = createMockServices(getConfig)
    const activeAutoSyncPromiseRef = { current: null as Promise<void> | null }
    const syncingRef = { current: false }
    const confirmingRef = { current: false }
    const manualParams = createRunManualParams(services, {
      syncingRef,
      confirmingRef,
      activeAutoSyncPromiseRef
    })
    mocks.planIncrementalSyncWithVaultRegistry.mockResolvedValue(createSafePreview())

    const { runManual } = renderWithEffects(() => {
      useOfficialCloudAutoSync({
        services,
        dbReady: true,
        isOfficialCloudActive: true,
        isOnline: true,
        isEnabled: false,
        isConfigured: false,
        planDialogOpen: false,
        syncingRef,
        confirmingRef,
        activeAutoSyncPromiseRef,
        resolveCellularTrafficWarning: async () => false,
        onSurfaceConfirmDialog: vi.fn()
      })
      return { runManual: useRunMobileIncrementalSync(manualParams) }
    })

    for (const listener of mocks.domainBus.listeners) listener({ domain: 'diary' })
    await vi.advanceTimersByTimeAsync(1_500)
    expect(resolvePendingConfig).not.toBeNull()
    expect(activeAutoSyncPromiseRef.current).toBeNull()

    vi.useRealTimers()
    await runManual()
    resolvePendingConfig!(selfHostedCfg)

    expect(manualParams.toast.showSuccess).not.toHaveBeenCalled()
    expect(mocks.executeMobileDirectOfficialCloudSync).not.toHaveBeenCalled()
    expect(mocks.planIncrementalSyncWithVaultRegistry).toHaveBeenCalledTimes(1)
    expect(manualParams.setPlanDialogOpen).toHaveBeenCalledWith(true)
  })

  it('continues manual self-hosted sync instead of swallowing click when a draining official-cloud promise finishes after target switch', async () => {
    const services = createMockServices(vi.fn(async () => createSyncConfig('webdav')))
    const manualParams = createRunManualParams(services, {
      activeAutoSyncPromiseRef: { current: Promise.resolve() }
    })
    mocks.planIncrementalSyncWithVaultRegistry.mockResolvedValue(createSafePreview())

    const runManual = renderWithEffects(() => useRunMobileIncrementalSync(manualParams))
    await runManual()

    expect(manualParams.toast.showSuccess).not.toHaveBeenCalled()
    expect(mocks.executeMobileDirectOfficialCloudSync).not.toHaveBeenCalled()
    expect(mocks.planIncrementalSyncWithVaultRegistry).toHaveBeenCalledTimes(1)
    expect(manualParams.setPlanDialogOpen).toHaveBeenCalledWith(true)
  })

  it('allows direct silent execution ONLY for baishou-cloud and always requires confirm dialog for s3/webdav', async () => {
    for (const target of ['s3', 'webdav', 'baishou-cloud'] as const) {
      resetReactHarness()
      vi.clearAllMocks()
      mocks.planIncrementalSyncWithVaultRegistry.mockResolvedValue(createSafePreview())

      const services = createMockServices(vi.fn(async () => createSyncConfig(target)))
      const manualParams = createRunManualParams(services)
      const runManual = renderWithEffects(() => useRunMobileIncrementalSync(manualParams))
      await runManual()

      if (target === 'baishou-cloud') {
        expect(mocks.executeMobileDirectOfficialCloudSync).toHaveBeenCalledTimes(1)
        expect(manualParams.setPlanDialogOpen).not.toHaveBeenCalled()
      } else {
        expect(mocks.executeMobileDirectOfficialCloudSync).not.toHaveBeenCalled()
        expect(manualParams.setPlanDialogOpen).toHaveBeenCalledWith(true)
      }
    }
  })

  it('keeps self-hosted summary isolated, places traffic settings in OfficialCloudSyncScreen, and removes misleading auto-merge copy across all 4 locales', () => {
    const mobileSrcDir = join(__dirname, '../..')
    const incrementalScreenSrc = readFileSync(
      join(mobileSrcDir, 'screens/IncrementalSyncScreen.tsx'),
      'utf8'
    )
    expect(incrementalScreenSrc).toContain('lastSelfHostedSyncDurationMs')
    expect(incrementalScreenSrc).not.toContain('lastSyncSummary')
    expect(incrementalScreenSrc).toContain('duration:')
    expect(incrementalScreenSrc).toContain('<MobileSyncTrafficSettingsSection')

    const officialScreenSrc = readFileSync(
      join(mobileSrcDir, 'screens/OfficialCloudSyncScreen/OfficialCloudSyncScreen.tsx'),
      'utf8'
    )
    expect(officialScreenSrc).toContain('<MobileSyncTrafficSettingsSection')

    const localesDir = join(__dirname, '../../../../../packages/shared/src/i18n/locales')
    const localeChecks = [
      { locale: 'zh', forbidden: '自动合流', required: '手动同步' },
      { locale: 'zh-TW', forbidden: '自動合併', required: '手動同步' },
      { locale: 'en', forbidden: 'automatic merge', required: 'sync manually' },
      { locale: 'ja', forbidden: '自動合流', required: '手動同期' }
    ] as const
    for (const check of localeChecks) {
      const json = JSON.parse(
        readFileSync(join(localesDir, check.locale, 'data-sync.json'), 'utf8')
      ) as { data_sync: { incremental_sync_scope_notice: string } }
      const notice = json.data_sync.incremental_sync_scope_notice
      expect(notice).not.toContain(check.forbidden)
      expect(notice).toContain(check.required)
    }
  })
})
