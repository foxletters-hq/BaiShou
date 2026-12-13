import { describe, expect, it, vi } from 'vitest'

const { mockNotifySessionChanged } = vi.hoisted(() => ({
  mockNotifySessionChanged: vi.fn()
}))

vi.mock('@baishou/core-mobile', () => ({
  ensureDefaultLatteAssistant: vi.fn(),
  loadSessionSyncMtimes: vi.fn().mockResolvedValue({}),
  saveSessionSyncMtimes: vi.fn().mockResolvedValue(undefined)
}))

vi.mock('../mobile-session-events', () => ({
  notifyMobileSessionChanged: (...args: unknown[]) => mockNotifySessionChanged(...args)
}))

vi.mock('../../lib/onboarding-language.util', () => ({
  resolveMobileBootstrapUiLocale: vi.fn()
}))

import {
  createThrottledSessionImportNotifier,
  MobileDataBootstrapper,
  type MobileBootstrapperDeps
} from '../mobile-bootstrapper.service'

describe('MobileDataBootstrapper.resyncActiveVaultSummaryStats', () => {
  it('only scans active vault journals and summaries with mtime skip without cross-vault session or assistant scans', async () => {
    const bootstrapper = new MobileDataBootstrapper()
    const fullScanVault = vi.fn().mockResolvedValue(undefined)
    const fullScanArchives = vi.fn().mockResolvedValue(undefined)
    const getDiskVaultNames = vi.fn().mockResolvedValue(['Personal', 'Work'])
    const assistantResync = vi.fn()
    const sessionReconcile = vi.fn()
    const sessionFullResync = vi.fn()
    const settingsResync = vi.fn()

    const deps = {
      shadowIndexSyncService: { fullScanVault },
      summarySyncService: { fullScanArchives },
      assistantManager: { fullResyncFromDisks: assistantResync },
      sessionManager: {
        reconcileFromDisks: sessionReconcile,
        fullResyncFromDisks: sessionFullResync
      },
      settingsManager: { fullResyncFromDisk: settingsResync },
      getActiveVaultName: vi.fn().mockResolvedValue('Personal'),
      getActiveVaultId: vi.fn().mockResolvedValue('vlt_personal_demo'),
      getDiskVaultNames
    } as unknown as MobileBootstrapperDeps

    bootstrapper.registerDeps(deps)
    await bootstrapper.resyncActiveVaultSummaryStats()

    expect(fullScanVault).toHaveBeenCalledTimes(1)
    expect(fullScanVault).toHaveBeenCalledWith(true)
    expect(fullScanArchives).toHaveBeenCalledTimes(1)
    expect(fullScanArchives).toHaveBeenCalledWith({
      activeVaultName: 'Personal',
      activeVaultId: 'vlt_personal_demo',
      skipUnchangedByMtime: true
    })
    expect(getDiskVaultNames).not.toHaveBeenCalled()
    expect(assistantResync).not.toHaveBeenCalled()
    expect(sessionReconcile).not.toHaveBeenCalled()
    expect(sessionFullResync).not.toHaveBeenCalled()
    expect(settingsResync).not.toHaveBeenCalled()
  })

  it('runWhenVaultReady honors activeVaultOnly, skipAutoHeal, and shouldAbort during vault switch', async () => {
    const bootstrapper = new MobileDataBootstrapper()
    const fullScanVault = vi.fn().mockResolvedValue(undefined)
    const fullScanArchives = vi.fn().mockResolvedValue(undefined)
    const getDiskVaultNames = vi.fn().mockResolvedValue(['Personal', 'Work'])
    const assistantResync = vi.fn().mockResolvedValue(undefined)
    const sessionReconcile = vi.fn().mockResolvedValue(undefined)
    const settingsResync = vi.fn().mockResolvedValue(undefined)
    const settingsGet = vi.fn().mockResolvedValue({ language: 'zh' })

    const deps = {
      shadowIndexSyncService: { fullScanVault },
      summarySyncService: { fullScanArchives },
      assistantManager: { fullResyncFromDisks: assistantResync },
      sessionManager: {
        reconcileFromDisks: sessionReconcile,
        fullResyncFromDisks: vi.fn()
      },
      settingsManager: {
        fullResyncFromDisk: settingsResync,
        get: settingsGet,
        set: vi.fn().mockResolvedValue(undefined)
      },
      getActiveVaultName: vi.fn().mockResolvedValue('Work'),
      getActiveVaultId: vi.fn().mockResolvedValue('vlt_work_demo'),
      getDiskVaultNames
    } as unknown as MobileBootstrapperDeps

    await bootstrapper.runWhenVaultReady(deps, {
      force: true,
      skipAutoHeal: true,
      activeVaultOnly: true
    })

    expect(getDiskVaultNames).not.toHaveBeenCalled()
    expect(fullScanVault).toHaveBeenCalledWith(true)
    expect(sessionReconcile).toHaveBeenCalledWith(
      expect.objectContaining({
        activeVaultName: 'Work',
        activeVaultId: 'vlt_work_demo'
      })
    )
    expect(sessionReconcile.mock.calls[0]?.[0]?.diskVaultNames).toBeUndefined()
    expect(fullScanArchives).toHaveBeenCalledWith(
      expect.objectContaining({
        activeVaultName: 'Work',
        activeVaultId: 'vlt_work_demo'
      })
    )
    expect(fullScanArchives.mock.calls[0]?.[0]?.diskVaultNames).toBeUndefined()

    vi.clearAllMocks()
    await bootstrapper.runWhenVaultReady(deps, {
      force: true,
      skipAutoHeal: true,
      activeVaultOnly: true,
      shouldAbort: () => true
    })
    expect(fullScanVault).not.toHaveBeenCalled()
    expect(sessionReconcile).not.toHaveBeenCalled()
    expect(fullScanArchives).not.toHaveBeenCalled()
  })

  it('resyncActiveVaultSummaryStats({ summariesOnly: true }) only scans summaries without shadow or session scans', async () => {
    const bootstrapper = new MobileDataBootstrapper()
    const fullScanVault = vi.fn().mockResolvedValue(undefined)
    const fullScanArchives = vi.fn().mockResolvedValue(undefined)
    const sessionReconcile = vi.fn()

    bootstrapper.registerDeps({
      shadowIndexSyncService: { fullScanVault },
      summarySyncService: { fullScanArchives },
      assistantManager: { fullResyncFromDisks: vi.fn() },
      sessionManager: { reconcileFromDisks: sessionReconcile, fullResyncFromDisks: vi.fn() },
      settingsManager: { fullResyncFromDisk: vi.fn() },
      getActiveVaultName: vi.fn().mockResolvedValue('Personal'),
      getActiveVaultId: vi.fn().mockResolvedValue('vlt_personal_demo')
    } as unknown as MobileBootstrapperDeps)

    await bootstrapper.resyncActiveVaultSummaryStats({ summariesOnly: true })

    expect(fullScanArchives).toHaveBeenCalledTimes(1)
    expect(fullScanVault).not.toHaveBeenCalled()
    expect(sessionReconcile).not.toHaveBeenCalled()
  })

  it('createThrottledSessionImportNotifier ignores non-active vault session imports', () => {
    mockNotifySessionChanged.mockClear()
    const notify = createThrottledSessionImportNotifier('Personal')

    notify({ sessionId: 's-other-1', vaultName: 'Work', importedCount: 1 })
    notify({ sessionId: 's-other-2', vaultName: 'Archive', importedCount: 2 })
    expect(mockNotifySessionChanged).not.toHaveBeenCalled()

    notify({ sessionId: 's-active-1', vaultName: 'Personal', importedCount: 3 })
    expect(mockNotifySessionChanged).toHaveBeenCalledTimes(1)
    expect(mockNotifySessionChanged).toHaveBeenCalledWith('s-active-1')
  })

  it('runWhenVaultReady executes resync stages sequentially to cap memory peak and aborts cleanly between stages', async () => {
    const bootstrapper = new MobileDataBootstrapper()
    const order: string[] = []
    let activeStages = 0
    let maxConcurrentStages = 0
    let aborted = false

    const wrapStage = (label: string, onDone?: () => void) =>
      vi.fn(async () => {
        activeStages += 1
        maxConcurrentStages = Math.max(maxConcurrentStages, activeStages)
        order.push(`${label}:start`)
        await new Promise((r) => setTimeout(r, 5))
        order.push(`${label}:end`)
        activeStages -= 1
        onDone?.()
      })

    const deps = {
      shadowIndexSyncService: {
        fullScanVault: wrapStage('shadow', () => {
          aborted = true
        })
      },
      summarySyncService: { fullScanArchives: wrapStage('summary') },
      assistantManager: { fullResyncFromDisks: wrapStage('assistant') },
      sessionManager: {
        reconcileFromDisks: wrapStage('session'),
        fullResyncFromDisks: vi.fn()
      },
      settingsManager: {
        fullResyncFromDisk: wrapStage('settings'),
        get: vi.fn().mockResolvedValue({}),
        set: vi.fn().mockResolvedValue(undefined)
      },
      getActiveVaultName: vi.fn().mockResolvedValue('Personal'),
      getActiveVaultId: vi.fn().mockResolvedValue('vlt_personal_demo')
    } as unknown as MobileBootstrapperDeps

    await bootstrapper.runWhenVaultReady(deps, {
      force: true,
      skipAutoHeal: true,
      activeVaultOnly: true,
      shouldAbort: () => aborted
    })

    expect(maxConcurrentStages).toBe(1)
    expect(order).toEqual([
      'settings:start',
      'settings:end',
      'assistant:start',
      'assistant:end',
      'shadow:start',
      'shadow:end'
    ])
    expect(deps.summarySyncService.fullScanArchives).not.toHaveBeenCalled()
    expect(deps.sessionManager.reconcileFromDisks).not.toHaveBeenCalled()
  })
})
