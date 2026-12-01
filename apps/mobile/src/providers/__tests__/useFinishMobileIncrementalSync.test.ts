import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const { mockNotifyServerReachable, mockRecordSyncCompleted } = vi.hoisted(() => ({
  mockNotifyServerReachable: vi.fn(),
  mockRecordSyncCompleted: vi.fn()
}))

vi.mock('react', () => ({
  useCallback: <T extends (...args: unknown[]) => unknown>(fn: T) => fn
}))

vi.mock('../../services/mobile-baishou-cloud-realtime.service', () => ({
  mobileBaiShouCloudRealtimeClient: {
    notifyServerReachable: (...args: unknown[]) => mockNotifyServerReachable(...args)
  }
}))

vi.mock('../../services/mobile-baishou-cloud-session.store', () => ({
  mobileBaiShouCloudSessionStore: {
    recordSyncCompleted: (...args: unknown[]) => mockRecordSyncCompleted(...args)
  }
}))

import { useFinishMobileIncrementalSync } from '../useFinishMobileIncrementalSync'

const fakeT = ((key: string, fallbackOrOpts?: unknown) =>
  typeof fallbackOrOpts === 'string' ? fallbackOrOpts : key) as any

describe('useFinishMobileIncrementalSync', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.useFakeTimers()
    mockRecordSyncCompleted.mockResolvedValue(undefined)
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('records official-cloud sync summary, clears errors, and shows success toast after post-sync maintenance', async () => {
    const awaitPostSyncMaintenance = vi.fn().mockResolvedValue(undefined)
    const getConfig = vi.fn().mockResolvedValue({ target: 'baishou-cloud' })
    const clearPendingWifi = vi.fn()
    const markSyncCompletedRef = { current: vi.fn() }
    const setLastSelfHostedSyncDurationMs = vi.fn()
    const setLastSyncError = vi.fn()
    const setManualServerUnreachable = vi.fn()
    const toast = { showWarning: vi.fn(), showSuccess: vi.fn() }
    const dialog = { alert: vi.fn().mockResolvedValue(undefined) }

    const finishSync = useFinishMobileIncrementalSync({
      services: { incrementalSyncService: { awaitPostSyncMaintenance, getConfig } } as any,
      t: fakeT,
      dialog,
      toast,
      clearPendingWifi,
      markSyncCompletedRef,
      setLastSelfHostedSyncDurationMs,
      setLastSyncError,
      setManualServerUnreachable
    })

    await finishSync({
      uploaded: 2,
      downloaded: 1,
      conflicts: 0,
      skipped: 3,
      deletedLocal: 0,
      deletedRemote: 1,
      failed: 0,
      failedPaths: [],
      duration: 820
    } as any)

    expect(clearPendingWifi).toHaveBeenCalledTimes(1)
    expect(awaitPostSyncMaintenance).toHaveBeenCalledTimes(1)
    expect(mockNotifyServerReachable).toHaveBeenCalledTimes(1)
    expect(mockRecordSyncCompleted).toHaveBeenCalledWith(
      expect.objectContaining({
        uploaded: 2,
        downloaded: 1,
        deletedRemote: 1,
        durationMs: 820
      })
    )
    expect(setLastSelfHostedSyncDurationMs).not.toHaveBeenCalled()
    expect(setLastSyncError).toHaveBeenCalledWith(null)
    expect(setManualServerUnreachable).toHaveBeenCalledWith(false)
    expect(markSyncCompletedRef.current).toHaveBeenCalledTimes(1)
    expect(toast.showSuccess).toHaveBeenCalledWith('data_sync.sync_completed')
    expect(toast.showWarning).not.toHaveBeenCalled()
  })

  it('records self-hosted duration, survives post-sync maintenance errors, and shows conflict warning toast when conflicts exist', async () => {
    const awaitPostSyncMaintenance = vi.fn().mockRejectedValue(new Error('maintenance transient'))
    const getConfig = vi.fn().mockResolvedValue({ target: 's3' })
    const setLastSelfHostedSyncDurationMs = vi.fn()
    const toast = { showWarning: vi.fn(), showSuccess: vi.fn() }

    const finishSync = useFinishMobileIncrementalSync({
      services: { incrementalSyncService: { awaitPostSyncMaintenance, getConfig } } as any,
      t: fakeT,
      dialog: { alert: vi.fn().mockResolvedValue(undefined) },
      toast,
      clearPendingWifi: vi.fn(),
      markSyncCompletedRef: { current: vi.fn() },
      setLastSelfHostedSyncDurationMs,
      setLastSyncError: vi.fn(),
      setManualServerUnreachable: vi.fn()
    })

    await finishSync({
      uploaded: 1,
      downloaded: 1,
      conflicts: 1,
      skipped: 0,
      conflictedPaths: ['Personal/Journals/2026/12/2026-12-01.md'],
      duration: 1500
    } as any)

    expect(mockRecordSyncCompleted).not.toHaveBeenCalled()
    expect(setLastSelfHostedSyncDurationMs).toHaveBeenCalledWith(1500)
    expect(toast.showWarning).toHaveBeenCalledTimes(1)
    expect(toast.showSuccess).not.toHaveBeenCalled()
  })

  it('dismisses overlay first and defers completion dialog by 80ms to prevent RN dual-modal overlap', async () => {
    const order: string[] = []
    const dialog = {
      alert: vi.fn(async () => {
        order.push('dialog.alert')
      })
    }
    const toast = { showWarning: vi.fn(), showSuccess: vi.fn() }

    const finishSync = useFinishMobileIncrementalSync({
      services: {
        incrementalSyncService: {
          awaitPostSyncMaintenance: vi.fn().mockResolvedValue(undefined),
          getConfig: vi.fn().mockResolvedValue({ target: 'baishou-cloud' })
        }
      } as any,
      t: fakeT,
      dialog,
      toast,
      clearPendingWifi: vi.fn(),
      markSyncCompletedRef: { current: vi.fn() },
      setLastSelfHostedSyncDurationMs: vi.fn(),
      setLastSyncError: vi.fn(),
      setManualServerUnreachable: vi.fn()
    })

    await finishSync(
      {
        uploaded: 4,
        downloaded: 2,
        conflicts: 0,
        skipped: 0,
        duration: 900
      } as any,
      {
        showCompletionDialog: true,
        isFirstSync: true,
        onBeforeShowDialog: () => order.push('onBeforeShowDialog')
      }
    )

    expect(order).toEqual(['onBeforeShowDialog'])
    expect(dialog.alert).not.toHaveBeenCalled()

    await vi.advanceTimersByTimeAsync(80)

    expect(order).toEqual(['onBeforeShowDialog', 'dialog.alert'])
    expect(toast.showSuccess).not.toHaveBeenCalled()
  })
})
