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

const mocks = vi.hoisted(() => ({
  planIncrementalSyncWithVaultRegistry: vi.fn(),
  reconcileVaultRegistryForIncrementalSync: vi.fn(async () => {}),
  checkMobileOfficialCloudRemoteHead: vi.fn(async () => ({
    headRevision: 5,
    localHeadRevision: 5,
    hasRemoteChanges: false,
    subscriptionStatus: 'active' as const
  })),
  readMobileLocalKnownHeadRevision: vi.fn(async () => 5),
  verifyMobileOfficialCloudForAutoSync: vi.fn(async () => true)
}))

vi.mock('react-native', () => ({
  Platform: { OS: 'android', Version: 35 },
  AppState: {
    currentState: 'active',
    addEventListener: vi.fn(() => ({ remove: vi.fn() }))
  },
  BackHandler: {
    addEventListener: vi.fn(() => ({ remove: vi.fn() }))
  }
}))

vi.mock('@baishou/core-mobile', () => ({
  domainMutationBus: { subscribe: vi.fn(() => vi.fn()) }
}))

vi.mock('@baishou/shared/cache', () => ({
  subscribeDiaryListSavedPatch: vi.fn(() => vi.fn())
}))

vi.mock('@baishou/shared', async () => {
  const actual = await vi.importActual<typeof import('@baishou/shared')>('@baishou/shared')
  return {
    ...actual,
    waitForIdle: vi.fn(async () => {}),
    readVaultRegistryFingerprint: vi.fn(async () => 'fp-1')
  }
})

vi.mock('../../services/incremental-sync-vault-registry', () => ({
  planIncrementalSyncWithVaultRegistry: mocks.planIncrementalSyncWithVaultRegistry,
  reconcileVaultRegistryForIncrementalSync: mocks.reconcileVaultRegistryForIncrementalSync
}))

vi.mock('../../services/mobile-baishou-cloud-realtime.service', () => ({
  checkMobileOfficialCloudRemoteHead: mocks.checkMobileOfficialCloudRemoteHead,
  readMobileLocalKnownHeadRevision: mocks.readMobileLocalKnownHeadRevision,
  mobileBaiShouCloudRealtimeClient: {
    setForegroundActive: vi.fn(),
    subscribe: vi.fn(() => vi.fn()),
    getConnectionStatus: vi.fn(() => 'connected'),
    getPendingRemoteHeadRevision: vi.fn(() => null)
  }
}))

vi.mock('../../services/mobile-official-cloud-sync-guard', () => ({
  verifyMobileOfficialCloudForAutoSync: mocks.verifyMobileOfficialCloudForAutoSync
}))

vi.mock('../useMobileOfficialCloudRealtime', () => ({
  useMobileOfficialCloudRealtime: () => 'connected'
}))

vi.mock('@react-native-async-storage/async-storage', () => ({
  default: {
    getItem: vi.fn(async () => null),
    setItem: vi.fn(async () => {}),
    removeItem: vi.fn(async () => {})
  }
}))

import {
  clearPendingMobileCloudAutoSyncTrigger,
  consumePendingMobileCloudAutoSyncTrigger,
  emitMobileCloudAutoSyncTrigger,
  mobileBaiShouCloudSessionStore
} from '../../services/mobile-baishou-cloud-session.store'
import { useOfficialCloudAutoSync } from '../useOfficialCloudAutoSync'

function createOfficialConfig(): S3SyncConfig {
  return {
    enabled: true,
    target: 'baishou-cloud',
    endpoint: '',
    bucket: '',
    region: 'auto',
    accessKey: '',
    secretKey: '',
    path: '',
    cloudApiBaseUrl: 'https://sync.foxletters.com',
    cloudUserId: 'usr_alice',
    cloudReady: true
  }
}

function createSafeUploadPreview(): IncrementalSyncPlanPreview {
  return {
    activeVaultName: 'Personal',
    registeredVaults: ['Personal'],
    vaultSummaries: [],
    items: [
      {
        filePath: 'Personal/Journals/2026/11/2026-11-29.md',
        action: 'upload',
        vaultScope: 'Personal',
        sizeBytes: 128
      }
    ],
    warnings: [],
    changeCount: 1,
    skippedCount: 0,
    totalUploadBytes: 128,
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

describe('useOfficialCloudAutoSync pending activation trigger consumption', () => {
  beforeEach(async () => {
    resetReactHarness()
    vi.clearAllMocks()
    clearPendingMobileCloudAutoSyncTrigger()
    mobileBaiShouCloudSessionStore.resetCacheForTesting()
    await mobileBaiShouCloudSessionStore.saveAuthSession({
      apiBaseUrl: 'https://sync.foxletters.com',
      accessToken: 'tok_alice',
      refreshToken: 'ref_alice',
      user: {
        id: 'usr_alice',
        email: 'alice@example.com',
        nickname: 'Alice',
        avatarUrl: null,
        hasE2eeMasterKey: true
      }
    })
    await mobileBaiShouCloudSessionStore.setDekHex('a'.repeat(64))
    clearPendingMobileCloudAutoSyncTrigger()
  })

  afterEach(() => {
    resetReactHarness()
    clearPendingMobileCloudAutoSyncTrigger()
    vi.useRealTimers()
  })

  it('consumes pending cloud-sync-enabled trigger emitted before isOfficialCloudActive becomes true and runs local-mutation instead of patrol', async () => {
    vi.useFakeTimers()
    const syncSpy = vi.fn(async () => ({
      uploaded: 1,
      downloaded: 0,
      conflicts: 0,
      skipped: 0,
      duration: 50
    }))
    const services = {
      pathService: { getRootDirectory: vi.fn(async () => '/storage/emulated/0/BaiShou') },
      fileSystem: { exists: vi.fn(async () => false) },
      vaultService: {},
      incrementalSyncService: {
        getConfig: vi.fn(async () => createOfficialConfig()),
        sync: syncSpy,
        awaitPostSyncMaintenance: vi.fn(async () => {}),
        setPostSyncProgressListener: vi.fn()
      }
    } as any
    mocks.planIncrementalSyncWithVaultRegistry.mockResolvedValue(createSafeUploadPreview())

    const syncingRef = { current: false }
    const confirmingRef = { current: false }
    const renderHook = (isOfficialCloudActive: boolean) =>
      renderWithEffects(() =>
        useOfficialCloudAutoSync({
          services,
          dbReady: true,
          isOfficialCloudActive,
          isOnline: true,
          isEnabled: isOfficialCloudActive,
          isConfigured: isOfficialCloudActive,
          planDialogOpen: false,
          syncingRef,
          confirmingRef,
          resolveCellularTrafficWarning: async () => false,
          onSurfaceConfirmDialog: vi.fn()
        })
      )

    // 1) Start inactive (e.g., before refreshConfigured commits isOfficialCloudActive = true)
    renderHook(false)

    // 2) Emit activation trigger while inactive -> captured in pending marker
    emitMobileCloudAutoSyncTrigger('cloud-sync-enabled')

    // 3) Transition to active -> consumes pending, runs 'local-mutation' (skips patrol remote head early-exit!)
    renderHook(true)
    expect(consumePendingMobileCloudAutoSyncTrigger()).toBeNull()

    await vi.advanceTimersByTimeAsync(1_200)

    expect(mocks.checkMobileOfficialCloudRemoteHead).not.toHaveBeenCalled()
    expect(mocks.planIncrementalSyncWithVaultRegistry).toHaveBeenCalledTimes(1)
    expect(syncSpy).toHaveBeenCalledTimes(1)
  })

  it('clears pending marker immediately when activation trigger arrives while already active so no double sync runs', async () => {
    vi.useFakeTimers()
    const syncSpy = vi.fn(async () => ({
      uploaded: 1,
      downloaded: 0,
      conflicts: 0,
      skipped: 0,
      duration: 40
    }))
    const services = {
      pathService: { getRootDirectory: vi.fn(async () => '/storage/emulated/0/BaiShou') },
      fileSystem: { exists: vi.fn(async () => false) },
      vaultService: {},
      incrementalSyncService: {
        getConfig: vi.fn(async () => createOfficialConfig()),
        sync: syncSpy,
        awaitPostSyncMaintenance: vi.fn(async () => {}),
        setPostSyncProgressListener: vi.fn()
      }
    } as any
    mocks.planIncrementalSyncWithVaultRegistry.mockResolvedValue(createSafeUploadPreview())

    const syncingRef = { current: false }
    const confirmingRef = { current: false }
    renderWithEffects(() =>
      useOfficialCloudAutoSync({
        services,
        dbReady: true,
        isOfficialCloudActive: true,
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

    // Let initial patrol settle (remote head unchanged + localHeadRevision !== null -> early return)
    await vi.advanceTimersByTimeAsync(1_200)
    expect(syncSpy).not.toHaveBeenCalled()

    // Emit activation trigger while active -> listener clears pending immediately and triggers one sync
    emitMobileCloudAutoSyncTrigger('dek-unlocked')
    expect(consumePendingMobileCloudAutoSyncTrigger()).toBeNull()

    await vi.advanceTimersByTimeAsync(1_200)
    expect(syncSpy).toHaveBeenCalledTimes(1)
  })
})
