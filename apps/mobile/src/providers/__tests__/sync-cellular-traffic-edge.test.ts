import { beforeEach, describe, expect, it, vi } from 'vitest'
import type {
  IncrementalSyncPlanAction,
  IncrementalSyncPlanItem,
  IncrementalSyncPlanPreview,
  S3SyncConfig
} from '@baishou/shared'

const mocks = vi.hoisted(() => ({
  planIncrementalSyncWithVaultRegistry: vi.fn(),
  reconcileVaultRegistryForIncrementalSync: vi.fn(async () => {}),
  detectLocalSyncTreeDrift: vi.fn(async () => false),
  verifyMobileOfficialCloudBeforePlan: vi.fn(async () => 'readonly_grace' as const),
  executeMobileDirectOfficialCloudSync: vi.fn(async () => undefined),
  executeMobileReadonlyGraceSync: vi.fn(async () => undefined)
}))

vi.mock('react', () => ({
  useCallback: <T extends (...args: any[]) => any>(fn: T) => fn,
  useRef: <T>(initial: T) => ({ current: initial })
}))

vi.mock('../../services/incremental-sync-vault-registry', () => ({
  planIncrementalSyncWithVaultRegistry: mocks.planIncrementalSyncWithVaultRegistry,
  reconcileVaultRegistryForIncrementalSync: mocks.reconcileVaultRegistryForIncrementalSync
}))

vi.mock('../../services/mobile-incremental-sync-drift.util', () => ({
  detectLocalSyncTreeDrift: mocks.detectLocalSyncTreeDrift
}))

vi.mock('../../services/mobile-baishou-cloud-realtime.service', () => ({
  mobileBaiShouCloudRealtimeClient: { notifyServerReachable: vi.fn() }
}))

vi.mock('../../services/mobile-baishou-cloud-session.store', () => ({
  mobileBaiShouCloudSessionStore: { setLastAutoSyncAt: vi.fn(async () => {}) }
}))

vi.mock('../../services/mobile-official-cloud-sync-guard', async (importOriginal) => {
  const actual =
    await importOriginal<typeof import('../../services/mobile-official-cloud-sync-guard')>()
  return {
    ...actual,
    verifyMobileOfficialCloudBeforePlan: mocks.verifyMobileOfficialCloudBeforePlan,
    executeMobileDirectOfficialCloudSync: mocks.executeMobileDirectOfficialCloudSync,
    executeMobileReadonlyGraceSync: mocks.executeMobileReadonlyGraceSync
  }
})

import { buildReadonlyGracePlanPreview } from '../../services/mobile-official-cloud-sync-guard'
import { useIncrementalSyncConfirm } from '../useIncrementalSyncConfirm'
import { useRunMobileIncrementalSync } from '../useRunMobileIncrementalSync'

const MB = 1024 * 1024

function makeItem(
  filePath: string,
  action: IncrementalSyncPlanAction,
  sizeMb: number,
  direction?: 'upload' | 'download'
): IncrementalSyncPlanItem {
  return {
    filePath,
    action,
    vaultScope: 'Default',
    sizeBytes: sizeMb * MB,
    ...(direction ? { direction } : {})
  }
}

function makeCloudConfig(): S3SyncConfig {
  return {
    target: 'baishou-cloud',
    enabled: true,
    endpoint: '',
    region: 'auto',
    bucket: '',
    accessKey: '',
    secretKey: '',
    path: '/baishou-sync/',
    cloudApiBaseUrl: 'https://sync.example.com',
    cloudReady: true
  }
}

function makePlanPreview(
  overrides: Partial<IncrementalSyncPlanPreview> = {}
): IncrementalSyncPlanPreview {
  const items = overrides.items ?? [
    makeItem('Default/Journals/2026/11/2026-11-28.md', 'download', 80)
  ]
  const totalUploadBytes =
    overrides.totalUploadBytes ??
    items.reduce(
      (sum, item) =>
        item.action === 'upload' ||
        (item.action === 'conflict-resolved' && item.direction === 'upload')
          ? sum + item.sizeBytes
          : sum,
      0
    )
  const totalDownloadBytes =
    overrides.totalDownloadBytes ??
    items.reduce(
      (sum, item) =>
        item.action === 'download' ||
        (item.action === 'conflict-resolved' && item.direction === 'download')
          ? sum + item.sizeBytes
          : sum,
      0
    )
  return {
    activeVaultName: 'Default',
    registeredVaults: ['Default'],
    vaultSummaries: overrides.vaultSummaries ?? [
      {
        vaultName: 'Default',
        upload: items.filter((i) => i.action === 'upload').length,
        download: items.filter((i) => i.action === 'download').length,
        deleteLocal: items.filter((i) => i.action === 'delete-local').length,
        deleteRemote: items.filter((i) => i.action === 'delete-remote').length,
        conflict: items.filter((i) => i.action === 'conflict-resolved').length,
        samplePaths: items.slice(0, 2).map((i) => i.filePath),
        uploadBytes: totalUploadBytes,
        downloadBytes: totalDownloadBytes
      }
    ],
    items,
    warnings: [],
    changeCount: items.length,
    skippedCount: 0,
    totalUploadBytes,
    totalDownloadBytes,
    boundaryIssues: {
      unknownVaultPaths: [],
      diskVaultsNotInRegistry: [],
      registryVaultsMissingOnDisk: []
    },
    isFirstSync: false,
    requiresHighDivergenceConfirm: false,
    deletePropagationBlocked: false,
    requiresDeletePropagationChoice: false,
    planReuseBaseline: {
      preparedAtMs: Date.now(),
      localFilesFingerprint: 'fp-local-1',
      remoteFilesFingerprint: 'fp-remote-1',
      remoteRemovedFingerprint: ''
    },
    ...overrides
  }
}

function makeServices() {
  return {
    pathService: { getRootDirectory: vi.fn(async () => '/mock-root') },
    fileSystem: { exists: vi.fn(async () => false), readFile: vi.fn(async () => '') },
    vaultService: {},
    incrementalSyncService: {
      getConfig: vi.fn(async () => makeCloudConfig()),
      isConfigured: vi.fn(async () => true),
      peekPendingSyncPlanLocalManifest: vi.fn(() => null),
      detectRemoteManifestDrift: vi.fn(async () => false),
      setPostSyncProgressListener: vi.fn(),
      sync: vi.fn()
    }
  } as any
}

const mockT = ((key: string, fallback?: string) => fallback ?? key) as any
const makeToast = () => ({
  showSuccess: vi.fn(),
  showError: vi.fn(),
  showWarning: vi.fn(),
  showInfo: vi.fn()
})

type ManualDeps = Parameters<typeof useRunMobileIncrementalSync>[0]
type ConfirmDeps = Parameters<typeof useIncrementalSyncConfirm>[0]

function makeManualDeps(overrides: Partial<ManualDeps> = {}): ManualDeps {
  return {
    services: makeServices(),
    dbReady: true,
    isConfigured: true,
    isSyncing: false,
    isPlanning: false,
    planDialogOpen: false,
    syncingRef: { current: false },
    confirmingRef: { current: false },
    planGenerationRef: { current: 0 },
    planPreparedAtRef: { current: null },
    planVaultRegistryFingerprintRef: { current: null },
    planReadonlyGraceRef: { current: false },
    syncAbortRef: { current: null },
    overlayRef: { current: { publish: vi.fn(), reset: vi.fn() } },
    t: mockT,
    toast: makeToast(),
    confirmNotConfigured: vi.fn(async () => false),
    navigateToSettings: vi.fn(),
    beginSyncAbortController: () => new AbortController().signal,
    abortActiveSyncFlow: vi.fn(),
    resolveCellularTrafficWarning: vi.fn(async () => false),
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

function makeConfirmDeps(overrides: Partial<ConfirmDeps> = {}): ConfirmDeps {
  return {
    services: makeServices(),
    t: mockT,
    toast: makeToast(),
    planPreview: makePlanPreview(),
    planConfirmEligibleAt: Date.now() - 1000,
    planPreparedAtRef: { current: Date.now() },
    planVaultRegistryFingerprintRef: { current: null },
    planReadonlyGraceRef: { current: false },
    showCellularTrafficWarning: false,
    confirmingRef: { current: false },
    syncingRef: { current: false },
    overlayRef: { current: { publish: vi.fn(), reset: vi.fn() } },
    beginSyncAbortController: () => new AbortController().signal,
    resolveCellularTrafficWarning: vi.fn(async () => false),
    executeIncrementalSync: vi.fn(async () => undefined),
    finishIncrementalSync: vi.fn(async () => {}),
    clearPlanPreview: vi.fn(),
    setPlanPreview: vi.fn(),
    setPlanConfirmEligibleAt: vi.fn(),
    setPlanNotice: vi.fn(),
    setShowCellularTrafficWarning: vi.fn(),
    setIsConfirmingPlan: vi.fn(),
    setIsSyncing: vi.fn(),
    syncAbortRef: { current: null },
    ...overrides
  }
}

const over50Mb = vi.fn(
  async (p: IncrementalSyncPlanPreview) => p.totalUploadBytes + p.totalDownloadBytes > 50 * MB
)

describe('cellular traffic guard edge cases (readonly grace & confirm replan)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.detectLocalSyncTreeDrift.mockResolvedValue(false)
    mocks.verifyMobileOfficialCloudBeforePlan.mockResolvedValue('readonly_grace')
  })

  it('buildReadonlyGracePlanPreview keeps only download/delete-local items and zeroes upload bytes', () => {
    const mixed = makePlanPreview({
      items: [
        makeItem('Default/up.jpg', 'upload', 200),
        makeItem('Default/down.jpg', 'download', 80),
        makeItem('Default/conflict-up.md', 'conflict-resolved', 10, 'upload'),
        makeItem('Default/conflict-down.md', 'conflict-resolved', 5, 'download')
      ],
      deletePropagationBlocked: true,
      requiresDeletePropagationChoice: true,
      blockedDeleteDirection: 'remote'
    })

    const readonly = buildReadonlyGracePlanPreview(mixed)
    expect(readonly.changeCount).toBe(2)
    expect(readonly.items.map((i) => i.filePath)).toEqual([
      'Default/down.jpg',
      'Default/conflict-down.md'
    ])
    expect(readonly.totalUploadBytes).toBe(0)
    expect(readonly.totalDownloadBytes).toBe(85 * MB)
    expect(readonly.vaultSummaries[0]).toMatchObject({
      upload: 0,
      deleteRemote: 0,
      uploadBytes: 0,
      download: 1,
      conflict: 1,
      downloadBytes: 85 * MB
    })
    expect(readonly.deletePropagationBlocked).toBe(false)
    expect(readonly.requiresDeletePropagationChoice).toBe(false)
  })

  it('readonly_grace manual sync surfaces cellular warning modal using download-only bytes when over threshold', async () => {
    const planReadonlyGraceRef = { current: false }
    const setShowCellularTrafficWarning = vi.fn()
    const setPlanPreview = vi.fn()
    const setPlanDialogOpen = vi.fn()

    mocks.planIncrementalSyncWithVaultRegistry.mockResolvedValue(
      makePlanPreview({
        items: [
          makeItem('Default/local-big.jpg', 'upload', 200),
          makeItem('Default/remote-big.jpg', 'download', 80)
        ]
      })
    )

    const runManual = useRunMobileIncrementalSync(
      makeManualDeps({
        planReadonlyGraceRef,
        resolveCellularTrafficWarning: over50Mb,
        setShowCellularTrafficWarning,
        setPlanPreview,
        setPlanDialogOpen
      })
    )

    await runManual()

    expect(over50Mb).toHaveBeenCalledTimes(1)
    expect(over50Mb.mock.calls[0]![0]).toMatchObject({
      totalUploadBytes: 0,
      totalDownloadBytes: 80 * MB
    })
    expect(mocks.executeMobileReadonlyGraceSync).not.toHaveBeenCalled()
    expect(planReadonlyGraceRef.current).toBe(true)
    expect(setShowCellularTrafficWarning).toHaveBeenCalledWith(true)
    expect(setPlanDialogOpen).toHaveBeenCalledWith(true)
    expect(setPlanPreview).toHaveBeenCalledWith(
      expect.objectContaining({ totalUploadBytes: 0, totalDownloadBytes: 80 * MB, changeCount: 1 })
    )
  })

  it('readonly_grace manual sync bypasses warning dialog when only local uploads exist (0 downloads)', async () => {
    mocks.planIncrementalSyncWithVaultRegistry.mockResolvedValue(
      makePlanPreview({ items: [makeItem('Default/local-huge.jpg', 'upload', 300)] })
    )
    const resolveCellularTrafficWarning = vi.fn(async () => true)
    const runManual = useRunMobileIncrementalSync(makeManualDeps({ resolveCellularTrafficWarning }))

    await runManual()

    expect(resolveCellularTrafficWarning).not.toHaveBeenCalled()
    expect(mocks.executeMobileReadonlyGraceSync).toHaveBeenCalledTimes(1)
  })

  it('useIncrementalSyncConfirm executes with downloadOnly=true when confirming a readonly_grace cellular dialog', async () => {
    const executeIncrementalSync = vi.fn(async () => ({
      uploaded: 0,
      downloaded: 1,
      conflicts: 0,
      skipped: 0,
      failed: 0,
      duration: 50
    }))
    const planReadonlyGraceRef = { current: true }
    const confirm = useIncrementalSyncConfirm(
      makeConfirmDeps({
        planPreview: makePlanPreview({ totalUploadBytes: 0, totalDownloadBytes: 80 * MB }),
        planReadonlyGraceRef,
        showCellularTrafficWarning: true,
        resolveCellularTrafficWarning: vi.fn(async () => true),
        executeIncrementalSync,
        clearPlanPreview: () => {
          planReadonlyGraceRef.current = false
        }
      })
    )

    await confirm()

    expect(executeIncrementalSync).toHaveBeenCalledWith(
      expect.objectContaining({ downloadOnly: true }),
      expect.any(AbortSignal)
    )
  })

  it('useIncrementalSyncConfirm recomputes cellular warning after replan drift and halts when warning newly turns true', async () => {
    const services = makeServices()
    services.incrementalSyncService.detectRemoteManifestDrift.mockResolvedValue(true)

    const initialSmall = makePlanPreview({ items: [makeItem('Default/small.md', 'download', 5)] })
    const replannedHuge = makePlanPreview({
      items: [
        makeItem('Default/small.md', 'download', 5),
        makeItem('Default/huge.jpg', 'download', 90)
      ]
    })
    mocks.planIncrementalSyncWithVaultRegistry.mockResolvedValue(replannedHuge)

    const executeIncrementalSync = vi.fn(async () => undefined)
    const setShowCellularTrafficWarning = vi.fn()
    const setPlanPreview = vi.fn()
    const confirm = useIncrementalSyncConfirm(
      makeConfirmDeps({
        services,
        planPreview: initialSmall,
        showCellularTrafficWarning: false,
        resolveCellularTrafficWarning: over50Mb,
        executeIncrementalSync,
        setPlanPreview,
        setShowCellularTrafficWarning
      })
    )

    await confirm()

    expect(setShowCellularTrafficWarning).toHaveBeenCalledWith(true)
    expect(setPlanPreview).toHaveBeenCalledWith(replannedHuge)
    expect(executeIncrementalSync).not.toHaveBeenCalled()
  })

  it('useIncrementalSyncConfirm clears cellular warning when replan drops below threshold', async () => {
    const services = makeServices()
    services.incrementalSyncService.detectRemoteManifestDrift.mockResolvedValue(true)
    mocks.planIncrementalSyncWithVaultRegistry.mockResolvedValue(
      makePlanPreview({ items: [makeItem('Default/b.md', 'download', 2)] })
    )

    const setShowCellularTrafficWarning = vi.fn()
    const executeIncrementalSync = vi.fn(async () => undefined)
    const confirm = useIncrementalSyncConfirm(
      makeConfirmDeps({
        services,
        planPreview: makePlanPreview({ items: [makeItem('Default/a.jpg', 'download', 80)] }),
        showCellularTrafficWarning: true,
        resolveCellularTrafficWarning: over50Mb,
        executeIncrementalSync,
        setShowCellularTrafficWarning
      })
    )

    await confirm()

    expect(setShowCellularTrafficWarning).toHaveBeenCalledWith(false)
    expect(executeIncrementalSync).not.toHaveBeenCalled()
  })

  it('useIncrementalSyncConfirm halts and surfaces warning when network switches to cellular before confirm even without replan', async () => {
    const setShowCellularTrafficWarning = vi.fn()
    const executeIncrementalSync = vi.fn(async () => undefined)
    const confirm = useIncrementalSyncConfirm(
      makeConfirmDeps({
        planPreview: makePlanPreview({ totalUploadBytes: 0, totalDownloadBytes: 80 * MB }),
        showCellularTrafficWarning: false,
        resolveCellularTrafficWarning: vi.fn(async () => true),
        executeIncrementalSync,
        setShowCellularTrafficWarning
      })
    )

    await confirm()

    expect(setShowCellularTrafficWarning).toHaveBeenCalledWith(true)
    expect(executeIncrementalSync).not.toHaveBeenCalled()
  })

  it('useIncrementalSyncConfirm keeps readonly_grace download-only filtering after replan drift', async () => {
    const services = makeServices()
    services.incrementalSyncService.detectRemoteManifestDrift.mockResolvedValue(true)
    mocks.planIncrementalSyncWithVaultRegistry.mockResolvedValue(
      makePlanPreview({
        items: [
          makeItem('Default/up.jpg', 'upload', 150),
          makeItem('Default/down.jpg', 'download', 10)
        ]
      })
    )
    const setShowCellularTrafficWarning = vi.fn()
    const setPlanPreview = vi.fn()

    const confirm = useIncrementalSyncConfirm(
      makeConfirmDeps({
        services,
        planPreview: makePlanPreview({ totalUploadBytes: 0, totalDownloadBytes: 80 * MB }),
        planReadonlyGraceRef: { current: true },
        showCellularTrafficWarning: true,
        resolveCellularTrafficWarning: over50Mb,
        setPlanPreview,
        setShowCellularTrafficWarning
      })
    )

    await confirm()

    expect(over50Mb).toHaveBeenCalledWith(
      expect.objectContaining({ totalUploadBytes: 0, totalDownloadBytes: 10 * MB })
    )
    expect(setShowCellularTrafficWarning).toHaveBeenCalledWith(false)
    expect(setPlanPreview).toHaveBeenCalledWith(
      expect.objectContaining({ totalUploadBytes: 0, totalDownloadBytes: 10 * MB, changeCount: 1 })
    )
  })
})
