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

  return {
    appStateListeners,
    appStateAddListener,
    domainBus: createSub<(ev: { domain?: string }) => void>(),
    diaryPatch: createSub<() => void>(),
    cloudTrigger: createSub<(reason: string) => void>(),
    cloudSession: createSub<() => void>(),
    realtime: createSub<(ev: { type: string; headRevision: number }) => void>(),
    realtimeSetForegroundActive: vi.fn(),
    readMobileLocalKnownHeadRevision: vi.fn<() => Promise<number | null>>(async () => 0),
    planIncrementalSyncWithVaultRegistry: vi.fn(),
    verifyMobileOfficialCloudForAutoSync: vi.fn(async () => true),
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
  readMobileLocalKnownHeadRevision: mocks.readMobileLocalKnownHeadRevision
}))

vi.mock('../../services/mobile-official-cloud-sync-guard', () => ({
  verifyMobileOfficialCloudForAutoSync: mocks.verifyMobileOfficialCloudForAutoSync
}))

import { useMobileOfficialCloudRealtime } from '../useMobileOfficialCloudRealtime'
import { useOfficialCloudAutoSync } from '../useOfficialCloudAutoSync'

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

function createConfig(target: 'baishou-cloud' | 's3'): S3SyncConfig {
  return target === 'baishou-cloud'
    ? {
        target: 'baishou-cloud',
        enabled: true,
        endpoint: '',
        region: 'auto',
        bucket: '',
        accessKey: '',
        secretKey: '',
        path: '/baishou-sync/',
        cloudApiBaseUrl: 'https://api.example.com',
        cloudReady: true
      }
    : {
        target: 's3',
        enabled: true,
        endpoint: 'https://s3.example.com',
        region: 'auto',
        bucket: 'demo-bucket',
        accessKey: 'demo-key',
        secretKey: 'demo-secret',
        path: '/baishou-sync/'
      }
}

function createServices(getConfig: () => Promise<S3SyncConfig>) {
  const sync = vi.fn(async () => ({
    uploaded: 1,
    downloaded: 0,
    conflicts: 0,
    skipped: 0,
    duration: 90
  }))
  return {
    sync,
    services: {
      pathService: { getRootDirectory: vi.fn(async () => '/mock-vault-root') },
      fileSystem: { exists: vi.fn(async () => false), readText: vi.fn(async () => '') },
      vaultService: {},
      incrementalSyncService: {
        getConfig,
        sync,
        awaitPostSyncMaintenance: vi.fn(async () => {})
      }
    } as any
  }
}

async function flushMicrotasks() {
  await Promise.resolve()
  await Promise.resolve()
  await Promise.resolve()
}

describe('mobile official-cloud to self-hosted mode switch race guards', () => {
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

  it('ignores stale in-flight getConfig() and connected head revision callbacks after switching to self-hosted', async () => {
    let resolveInFlightConfig: ((cfg: S3SyncConfig) => void) | null = null
    let resolveInFlightLocalHead: ((head: number | null) => void) | null = null

    const getConfig = vi.fn(
      () =>
        new Promise<S3SyncConfig>((resolve) => {
          resolveInFlightConfig = resolve
        })
    )
    mocks.readMobileLocalKnownHeadRevision.mockImplementation(
      () =>
        new Promise<number | null>((resolve) => {
          resolveInFlightLocalHead = resolve
        })
    )

    const onRemoteHeadChanged = vi.fn()
    const isOnlineRef = { current: true }
    const pathService = { getRootDirectory: vi.fn(async () => '/mock-vault-root') }
    const fileSystem = { exists: vi.fn(async () => false), readText: vi.fn(async () => '') } as any

    const renderRealtime = (isOfficialCloudActive: boolean) =>
      renderWithEffects(() =>
        useMobileOfficialCloudRealtime({
          dbReady: true,
          isOfficialCloudActive,
          isEnabled: true,
          isConfigured: true,
          isOnline: true,
          isOnlineRef,
          incrementalSyncService: { getConfig },
          pathService,
          fileSystem,
          onRemoteHeadChanged
        })
      )

    // 1. 官方云模式启动，触发在途 getConfig()，同时派发 connected 事件触发在途本地 head 读取
    renderRealtime(true)
    expect(resolveInFlightConfig).not.toBeNull()
    for (const listener of mocks.realtime.listeners) {
      listener({ type: 'connected', headRevision: 42 })
    }
    expect(resolveInFlightLocalHead).not.toBeNull()

    // 2. 在两个异步回调尚未返回前，用户切换为自建（isOfficialCloudActive -> false）
    renderRealtime(false)
    expect(mocks.realtimeSetForegroundActive).toHaveBeenCalledWith(false)
    mocks.realtimeSetForegroundActive.mockClear()

    // 3. 稍后旧 getConfig() 返回官方云配置、旧 headRevision 返回 0：一律被 cancelled 守卫丢弃
    resolveInFlightConfig!(createConfig('baishou-cloud'))
    resolveInFlightLocalHead!(0)
    await flushMicrotasks()

    expect(mocks.realtimeSetForegroundActive).not.toHaveBeenCalledWith(true, expect.anything())
    expect(mocks.realtimeSetForegroundActive).not.toHaveBeenCalled()
    expect(onRemoteHeadChanged).not.toHaveBeenCalled()
  })

  it('aborts in-flight official-cloud auto-sync without calling sync() or surfacing dialog when switched to self-hosted mid-plan', async () => {
    vi.useFakeTimers()
    let activeTarget: 'baishou-cloud' | 's3' = 'baishou-cloud'
    let resolvePlan: ((preview: IncrementalSyncPlanPreview) => void) | null = null

    const getConfig = vi.fn(async () => createConfig(activeTarget))
    const { services, sync } = createServices(getConfig)
    mocks.planIncrementalSyncWithVaultRegistry.mockImplementation(
      () =>
        new Promise<IncrementalSyncPlanPreview>((resolve) => {
          resolvePlan = resolve
        })
    )

    const onSurfaceConfirmDialog = vi.fn()
    const syncingRef = { current: false }
    const confirmingRef = { current: false }
    const activeAutoSyncPromiseRef = { current: null as Promise<void> | null }

    const renderAutoSync = (isOfficialCloudActive: boolean) =>
      renderWithEffects(() =>
        useOfficialCloudAutoSync({
          services,
          dbReady: true,
          isOfficialCloudActive,
          isOnline: true,
          isEnabled: false,
          isConfigured: false,
          planDialogOpen: false,
          syncingRef,
          confirmingRef,
          activeAutoSyncPromiseRef,
          resolveCellularTrafficWarning: async () => false,
          onSurfaceConfirmDialog
        })
      )

    renderAutoSync(true)
    for (const listener of mocks.domainBus.listeners) listener({ domain: 'diary' })
    await vi.advanceTimersByTimeAsync(1_500)
    await flushMicrotasks()
    await vi.advanceTimersByTimeAsync(200)
    await flushMicrotasks()
    expect(resolvePlan).not.toBeNull()

    // 规划耗时期间用户切到自建 S3
    activeTarget = 's3'
    renderAutoSync(false)

    // 规划稍后返回安全计划：绝不能静默执行 sync()、错写官方云摘要或弹过期确认窗
    resolvePlan!(createSafePreview())
    await activeAutoSyncPromiseRef.current
    await flushMicrotasks()

    expect(sync).not.toHaveBeenCalled()
    expect(mocks.sessionStore.recordSyncCompleted).not.toHaveBeenCalled()
    expect(onSurfaceConfirmDialog).not.toHaveBeenCalled()
  })

  it('aborts in-flight auto-sync via latest getConfig() recheck even before isOfficialCloudActive React state re-renders', async () => {
    vi.useFakeTimers()
    let activeTarget: 'baishou-cloud' | 's3' = 'baishou-cloud'
    let resolvePlan: ((preview: IncrementalSyncPlanPreview) => void) | null = null

    const getConfig = vi.fn(async () => createConfig(activeTarget))
    const { services, sync } = createServices(getConfig)
    mocks.planIncrementalSyncWithVaultRegistry.mockImplementation(
      () =>
        new Promise<IncrementalSyncPlanPreview>((resolve) => {
          resolvePlan = resolve
        })
    )

    const onSurfaceConfirmDialog = vi.fn()
    const activeAutoSyncPromiseRef = { current: null as Promise<void> | null }

    renderWithEffects(() =>
      useOfficialCloudAutoSync({
        services,
        dbReady: true,
        isOfficialCloudActive: true,
        isOnline: true,
        isEnabled: false,
        isConfigured: false,
        planDialogOpen: false,
        syncingRef: { current: false },
        confirmingRef: { current: false },
        activeAutoSyncPromiseRef,
        resolveCellularTrafficWarning: async () => false,
        onSurfaceConfirmDialog
      })
    )

    for (const listener of mocks.domainBus.listeners) listener({ domain: 'diary' })
    await vi.advanceTimersByTimeAsync(1_500)
    await flushMicrotasks()
    await vi.advanceTimersByTimeAsync(200)
    await flushMicrotasks()
    expect(resolvePlan).not.toBeNull()

    // 磁盘配置已保存为 s3，但 React isOfficialCloudActive 尚未重渲染刷新
    activeTarget = 's3'
    resolvePlan!(createSafePreview())
    await activeAutoSyncPromiseRef.current
    await flushMicrotasks()

    expect(sync).not.toHaveBeenCalled()
    expect(mocks.sessionStore.recordSyncCompleted).not.toHaveBeenCalled()
    expect(onSurfaceConfirmDialog).not.toHaveBeenCalled()
  })
})
