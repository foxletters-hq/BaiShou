import { renderHook, act } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useSyncStore } from '@baishou/store'

const toastMock = vi.hoisted(() => ({
  showSuccess: vi.fn(),
  showWarning: vi.fn(),
  showError: vi.fn(),
  showInfo: vi.fn()
}))

const dialogMock = vi.hoisted(() => ({
  confirm: vi.fn(),
  alert: vi.fn()
}))

vi.mock('@baishou/ui', () => ({
  useToast: () => toastMock,
  useDialog: () => dialogMock
}))

vi.mock('react-i18next', async (importOriginal) => {
  const actual = await importOriginal<typeof import('react-i18next')>()
  return {
    ...actual,
    useTranslation: () => ({
      t: (_k: string, fallback?: string) => fallback ?? _k
    })
  }
})

import { resetDesktopSubscriptionGateCacheForTesting } from '../official-cloud-sync-guard.helper'
import {
  resetOrchestratedSyncCoordinatorForTesting,
  useOrchestratedSync
} from '../useOrchestratedSync'

describe('desktop official cloud remote-head immediate follow-up sync', () => {
  beforeEach(() => {
    resetDesktopSubscriptionGateCacheForTesting()
    resetOrchestratedSyncCoordinatorForTesting()
    useSyncStore.getState().reset()
    vi.clearAllMocks()
  })

  afterEach(() => {
    resetDesktopSubscriptionGateCacheForTesting()
    resetOrchestratedSyncCoordinatorForTesting()
    useSyncStore.getState().reset()
    vi.useRealTimers()
  })

  it('immediately runs round-2 follow-up sync when round-1 pulls Phase 1 image and newer remote headRevision is pending', async () => {
    vi.useFakeTimers()
    let round = 0
    const planSync = vi.fn(async () => {
      round += 1
      if (round === 1) {
        return {
          changeCount: 1,
          warnings: [],
          requiresDeletePropagationChoice: false,
          deletePropagationBlocked: false,
          requiresHighDivergenceConfirm: false,
          boundaryIssues: { unknownVaultPaths: [] },
          items: [
            {
              filePath: 'Personal/Journals/2026/11/attachment/img-1.jpg',
              action: 'download',
              vaultScope: 'Personal',
              sizeBytes: 1024
            }
          ]
        }
      }
      return {
        changeCount: 2,
        warnings: [],
        requiresDeletePropagationChoice: false,
        deletePropagationBlocked: false,
        requiresHighDivergenceConfirm: false,
        boundaryIssues: { unknownVaultPaths: [] },
        items: [
          {
            filePath: 'Personal/Journals/2026/11/attachment/img-2.jpg',
            action: 'download',
            vaultScope: 'Personal',
            sizeBytes: 1024
          },
          {
            filePath: 'Personal/Journals/2026/11/28.md',
            action: 'download',
            vaultScope: 'Personal',
            sizeBytes: 512
          }
        ]
      }
    })
    const orchestratedSync = vi
      .fn()
      .mockResolvedValueOnce({
        uploaded: [],
        downloaded: ['Personal/Journals/2026/11/attachment/img-1.jpg'],
        deletedRemote: [],
        deletedLocal: [],
        conflicted: [],
        skipped: [],
        duration: 80,
        sessionId: 'sess-phase-1',
        pendingRemoteHeadRevision: 13
      })
      .mockResolvedValueOnce({
        uploaded: [],
        downloaded: [
          'Personal/Journals/2026/11/attachment/img-2.jpg',
          'Personal/Journals/2026/11/28.md'
        ],
        deletedRemote: [],
        deletedLocal: [],
        conflicted: [],
        skipped: [],
        duration: 95,
        sessionId: 'sess-phase-2'
      })

    Object.assign(window, {
      api: {
        incrementalSync: {
          getConfig: vi.fn().mockResolvedValue({
            target: 'baishou-cloud',
            enabled: true,
            cloudReady: true,
            cloudApiBaseUrl: 'https://api.example.com'
          }),
          planSync,
          orchestratedSync,
          onSyncProgress: vi.fn(() => () => {})
        },
        baishouCloud: {
          getSessionState: vi.fn().mockResolvedValue({
            apiBaseUrl: 'https://api.example.com',
            loggedIn: true,
            unlocked: true,
            user: { id: 'user-phase-1', email: 'user@example.com' },
            subscriptionStatus: 'active'
          }),
          getAccountOverview: vi.fn().mockResolvedValue({
            subscription: { status: 'active' }
          }),
          recordLastSyncedAt: vi.fn().mockResolvedValue(undefined)
        }
      }
    })

    const { result } = renderHook(() => useOrchestratedSync())

    await act(async () => {
      await result.current.runBackgroundOfficialCloudSync('remote-head')
    })

    expect(orchestratedSync).toHaveBeenCalledTimes(1)

    // 仅需 150ms 即刻续跑第 2 轮把 img-2 与 28.md 拉齐，不再干等 90s 定时巡检
    await act(async () => {
      await vi.advanceTimersByTimeAsync(200)
    })

    expect(planSync).toHaveBeenCalledTimes(2)
    expect(orchestratedSync).toHaveBeenCalledTimes(2)
  })

  it('caps consecutive pendingRemoteHeadRevision follow-ups to prevent infinite loops', async () => {
    vi.useFakeTimers()
    const planSync = vi.fn().mockResolvedValue({
      changeCount: 0,
      warnings: [],
      requiresDeletePropagationChoice: false,
      deletePropagationBlocked: false,
      requiresHighDivergenceConfirm: false,
      boundaryIssues: { unknownVaultPaths: [] },
      items: [],
      pendingRemoteHeadRevision: 99
    })

    Object.assign(window, {
      api: {
        incrementalSync: {
          getConfig: vi.fn().mockResolvedValue({
            target: 'baishou-cloud',
            enabled: true,
            cloudReady: true,
            cloudApiBaseUrl: 'https://api.example.com'
          }),
          planSync,
          onSyncProgress: vi.fn(() => () => {})
        },
        baishouCloud: {
          getSessionState: vi.fn().mockResolvedValue({
            apiBaseUrl: 'https://api.example.com',
            loggedIn: true,
            unlocked: true,
            user: { id: 'user-cap-1', email: 'user@example.com' },
            subscriptionStatus: 'active'
          }),
          getAccountOverview: vi.fn().mockResolvedValue({
            subscription: { status: 'active' }
          }),
          recordLastSyncedAt: vi.fn().mockResolvedValue(undefined)
        }
      }
    })

    const { result } = renderHook(() => useOrchestratedSync())

    await act(async () => {
      await result.current.runBackgroundOfficialCloudSync('remote-head')
      await vi.advanceTimersByTimeAsync(2_000)
    })

    // 首次 + 最多 3 次连续追平 = 4 次，不会死循环
    expect(planSync).toHaveBeenCalledTimes(4)
  })
})
