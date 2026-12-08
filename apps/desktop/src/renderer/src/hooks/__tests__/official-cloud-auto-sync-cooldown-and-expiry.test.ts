import { renderHook, act } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useSyncStore } from '@baishou/store'
import type { BaiShouCloudSessionStateDto } from '@baishou/shared'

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

import { setDesktopVaultScopeKey } from '../../cache/desktop-vault-scope'
import { notifyOfficialCloudStatusChanged } from '../../lib/incremental-sync-config-events'
import {
  canRunDesktopAutoSync,
  createDesktopAutoSyncCooldownController,
  DESKTOP_AUTO_SYNC_ERROR_COOLDOWN_MS,
  resetDesktopSubscriptionGateCacheForTesting,
  shouldProceedAfterDesktopPatrolHeadCheck,
  verifyOfficialCloudSubscriptionForSync
} from '../official-cloud-sync-guard.helper'
import {
  resetOrchestratedSyncCoordinatorForTesting,
  useOrchestratedSync
} from '../useOrchestratedSync'

function buildSafeSingleUploadPlan() {
  return {
    changeCount: 1,
    warnings: [],
    requiresDeletePropagationChoice: false,
    deletePropagationBlocked: false,
    requiresHighDivergenceConfirm: false,
    boundaryIssues: { unknownVaultPaths: [] },
    items: [
      {
        filePath: '默认小窝/Journals/2026/11/2026-11-29.md',
        action: 'upload',
        vaultScope: '默认小窝',
        sizeBytes: 256
      }
    ]
  }
}

describe('desktop official-cloud 5-min error cooldown & real-time subscription expiry guard', () => {
  beforeEach(() => {
    resetDesktopSubscriptionGateCacheForTesting()
    resetOrchestratedSyncCoordinatorForTesting()
    useSyncStore.getState().reset()
    setDesktopVaultScopeKey('vlt_default')
    vi.clearAllMocks()
  })

  afterEach(() => {
    resetDesktopSubscriptionGateCacheForTesting()
    resetOrchestratedSyncCoordinatorForTesting()
    useSyncStore.getState().reset()
    vi.useRealTimers()
  })

  it('enforces 5-minute auto-sync cooldown on quota/subscription/network errors while allowing manual sync and resetting on renew/account-switch/vault-switch', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-11-29T10:00:00.000Z'))

    const controller = createDesktopAutoSyncCooldownController()
    const t0 = Date.now()
    controller.recordError(DESKTOP_AUTO_SYNC_ERROR_COOLDOWN_MS, t0)
    expect(controller.canRunAutoSync(t0 + 60_000)).toBe(false)
    expect(controller.canRunAutoSync(t0 + DESKTOP_AUTO_SYNC_ERROR_COOLDOWN_MS)).toBe(true)

    let sessionListener: ((s: BaiShouCloudSessionStateDto) => void) | null = null
    const planSync = vi.fn().mockResolvedValue(buildSafeSingleUploadPlan())
    const orchestratedSync = vi.fn()

    Object.assign(window, {
      api: {
        incrementalSync: {
          getConfig: vi.fn().mockResolvedValue({
            target: 'baishou-cloud',
            enabled: true,
            cloudReady: true,
            cloudApiBaseUrl: 'https://cloud.baishou.test'
          }),
          planSync,
          orchestratedSync,
          onSyncProgress: vi.fn(() => () => {})
        },
        baishouCloud: {
          getSessionState: vi.fn().mockResolvedValue({
            apiBaseUrl: 'https://cloud.baishou.test',
            loggedIn: true,
            unlocked: true,
            deviceId: 'dev-1',
            user: {
              id: 'usr_1',
              email: 'user@example.com',
              nickname: null,
              avatarUrl: null,
              hasE2eeMasterKey: true
            },
            subscriptionStatus: 'active'
          }),
          getAccountOverview: vi.fn().mockResolvedValue({
            subscription: {
              status: 'active',
              currentPeriodEnd: '2026-12-31T00:00:00.000Z'
            }
          }),
          recordLastSyncedAt: vi.fn().mockResolvedValue(undefined),
          onSessionUpdated: vi.fn((cb: (s: BaiShouCloudSessionStateDto) => void) => {
            sessionListener = cb
            return () => {
              sessionListener = null
            }
          })
        }
      }
    })

    const { result } = renderHook(() => useOrchestratedSync())

    for (const errCode of [
      'STORAGE_QUOTA_EXCEEDED',
      'SYNC_STORAGE_QUOTA_EXCEEDED',
      'SUBSCRIPTION_EXPIRED_READONLY',
      'SUBSCRIPTION_FROZEN',
      'SUBSCRIPTION_REQUIRED',
      'FILE_TOO_LARGE_FOR_PLAN'
    ]) {
      orchestratedSync.mockRejectedValueOnce(
        new Error(`[BaiShouCloud] POST /v1/sync/upload-prepare failed (403 ${errCode}): 受限`)
      )
      await act(async () => {
        await result.current.runBackgroundOfficialCloudSync('local-mutation')
      })
      expect(canRunDesktopAutoSync()).toBe(false)

      // 冷却期内的防抖、90s 巡检、切前台均直接跳过，不请求 planSync
      const callsBefore = planSync.mock.calls.length
      await act(async () => {
        await result.current.runBackgroundOfficialCloudSync('local-mutation')
        await result.current.runBackgroundOfficialCloudSync('patrol')
        await result.current.runBackgroundOfficialCloudSync('remote-head')
      })
      expect(planSync).toHaveBeenCalledTimes(callsBefore)

      // 推进满 5 分钟后自动解除冷却
      await act(async () => {
        await vi.advanceTimersByTimeAsync(DESKTOP_AUTO_SYNC_ERROR_COOLDOWN_MS)
      })
      expect(canRunDesktopAutoSync()).toBe(true)
    }

    // 触发报错进入冷却后：1) 手动点击同步按钮不受冷却限制并清零冷却
    orchestratedSync.mockRejectedValueOnce(new Error('STORAGE_QUOTA_EXCEEDED'))
    await act(async () => {
      await result.current.runBackgroundOfficialCloudSync('local-mutation')
    })
    expect(canRunDesktopAutoSync()).toBe(false)

    orchestratedSync.mockResolvedValueOnce({
      uploaded: ['默认小窝/Journals/2026/11/2026-11-29.md'],
      downloaded: [],
      deletedRemote: [],
      deletedLocal: [],
      conflicted: [],
      skipped: [],
      duration: 50,
      sessionId: 'sess-manual-ok'
    })
    await act(async () => {
      await result.current.startSync()
    })
    expect(canRunDesktopAutoSync()).toBe(true)

    // 2) 用户续费事件立即重置冷却
    orchestratedSync.mockRejectedValueOnce(new Error('FILE_TOO_LARGE_FOR_PLAN'))
    await act(async () => {
      await result.current.runBackgroundOfficialCloudSync('local-mutation')
    })
    expect(canRunDesktopAutoSync()).toBe(false)
    act(() => {
      notifyOfficialCloudStatusChanged()
    })
    expect(canRunDesktopAutoSync()).toBe(true)

    // 3) 切换小窝立即重置冷却
    orchestratedSync.mockRejectedValueOnce(new Error('STORAGE_QUOTA_EXCEEDED'))
    await act(async () => {
      await result.current.runBackgroundOfficialCloudSync('local-mutation')
    })
    expect(canRunDesktopAutoSync()).toBe(false)
    act(() => {
      setDesktopVaultScopeKey('vlt_work')
    })
    expect(canRunDesktopAutoSync()).toBe(true)

    // 4) 切换账号立即重置冷却
    sessionListener?.({
      apiBaseUrl: 'https://cloud.baishou.test',
      loggedIn: true,
      unlocked: true,
      deviceId: 'dev-1',
      user: {
        id: 'usr_1',
        email: 'user@example.com',
        nickname: null,
        avatarUrl: null,
        hasE2eeMasterKey: true
      },
      subscriptionStatus: 'expired_readonly'
    })
    orchestratedSync.mockRejectedValueOnce(new Error('403 SUBSCRIPTION_EXPIRED_READONLY'))
    await act(async () => {
      await result.current.runBackgroundOfficialCloudSync('local-mutation')
    })
    expect(canRunDesktopAutoSync()).toBe(false)
    act(() => {
      sessionListener?.({
        apiBaseUrl: 'https://cloud.baishou.test',
        loggedIn: true,
        unlocked: true,
        deviceId: 'dev-1',
        user: {
          id: 'usr_2',
          email: 'other@example.com',
          nickname: null,
          avatarUrl: null,
          hasE2eeMasterKey: true
        },
        subscriptionStatus: 'active'
      })
    })
    expect(canRunDesktopAutoSync()).toBe(true)
  })

  it('immediately invalidates cached active subscription on 403 SUBSCRIPTION_* and locally treats active with past currentPeriodEnd as expired_readonly', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-11-29T10:00:00.000Z'))

    let serverOverview = {
      subscription: {
        status: 'active' as const,
        currentPeriodEnd: '2026-12-10T00:00:00.000Z'
      }
    }

    const getAccountOverview = vi.fn(async () => serverOverview)
    const getSessionState = vi.fn(async () => ({
      apiBaseUrl: 'https://cloud.baishou.test',
      loggedIn: true,
      unlocked: true,
      deviceId: 'dev-1',
      user: { id: 'usr_cache_1', email: 'user@example.com' },
      subscriptionStatus: 'active'
    }))
    const planSync = vi.fn().mockResolvedValue(buildSafeSingleUploadPlan())
    const orchestratedSync = vi
      .fn()
      .mockRejectedValueOnce(
        new Error(
          'Error: Three-way sync failed ([BaiShouCloud] POST /v1/sync/upload-prepare failed (403 SUBSCRIPTION_EXPIRED_READONLY): 会员刚到期)'
        )
      )

    Object.assign(window, {
      api: {
        incrementalSync: {
          getConfig: vi.fn().mockResolvedValue({
            target: 'baishou-cloud',
            enabled: true,
            cloudReady: true,
            cloudApiBaseUrl: 'https://cloud.baishou.test'
          }),
          planSync,
          orchestratedSync,
          onSyncProgress: vi.fn(() => () => {})
        },
        baishouCloud: {
          getSessionState,
          getAccountOverview,
          recordLastSyncedAt: vi.fn().mockResolvedValue(undefined),
          checkRemoteHead: vi.fn().mockResolvedValue({
            headRevision: 0,
            localHeadRevision: 150,
            hasRemoteChanges: false,
            subscriptionStatus: 'active'
          })
        }
      }
    })

    // 巡检遇到云端 expired_purged 重置（headRevision=0 < localHeadRevision=150）时必须放行进入规划重传
    expect(await shouldProceedAfterDesktopPatrolHeadCheck()).toBe(true)

    const { result } = renderHook(() => useOrchestratedSync())

    // 第 1 次静默自动同步：填充 active 订阅缓存，但 orchestratedSync 抛出 403 SUBSCRIPTION_EXPIRED_READONLY
    await act(async () => {
      await result.current.runBackgroundOfficialCloudSync('local-mutation')
    })
    expect(getAccountOverview).toHaveBeenCalledTimes(1)

    // 服务端概览虽然仍滞后返回 status: 'active'，但 currentPeriodEnd 已早于当前时间
    serverOverview = {
      subscription: {
        status: 'active',
        currentPeriodEnd: '2026-11-29T09:59:00.000Z'
      }
    }

    const mockT = ((_k: string, fallback?: string) => fallback ?? _k) as never
    // 因为 403 SUBSCRIPTION_* 已立即清除缓存，此处必定重新请求 getAccountOverview（第 2 次调用）
    // 且本地实时将过期的 active 识别为 expired_readonly：静默自动同步直接被拦截
    const silentGate = await verifyOfficialCloudSubscriptionForSync(true, mockT)
    expect(getAccountOverview).toHaveBeenCalledTimes(2)
    expect(silentGate).toEqual({ allowed: false, status: 'expired_readonly' })

    // 手动同步同样本地实时识别为 expired_readonly 并进入只读拉取宽限期保护
    const manualGate = await verifyOfficialCloudSubscriptionForSync(false, mockT)
    expect(getAccountOverview).toHaveBeenCalledTimes(3)
    expect(manualGate).toEqual({
      allowed: true,
      status: 'expired_readonly',
      readonlyGrace: true
    })
  })
})
