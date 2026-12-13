import React from 'react'
import * as rtl from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { BaiShouCloudRealtimeConnectionStatus } from '@baishou/shared'

vi.mock('react-i18next', async (importOriginal) => {
  const actual = await importOriginal<typeof import('react-i18next')>()
  return {
    ...actual,
    useTranslation: () => ({
      t: (_key: string, fallbackText?: string | { defaultValue?: string }) => {
        if (typeof fallbackText === 'string') return fallbackText
        if (fallbackText && typeof fallbackText.defaultValue === 'string') {
          return fallbackText.defaultValue
        }
        return _key
      }
    })
  }
})

vi.mock('@baishou/ui', () => ({
  useToast: () => ({
    showError: vi.fn(),
    showSuccess: vi.fn(),
    showWarning: vi.fn(),
    showInfo: vi.fn()
  })
}))

import {
  BAISHOU_CLOUD_AUTO_SYNC_UPDATED_EVENT,
  BAISHOU_CLOUD_PENDING_CHANGES_EVENT,
  canSurfaceDesktopAutoSyncPrompt,
  DESKTOP_AUTO_SYNC_PROMPT_COOLDOWN_MS,
  emitDesktopCloudAutoSyncTrigger,
  resetDesktopSubscriptionGateCacheForTesting,
  resetOrchestratedSyncCoordinatorForTesting,
  sharedDesktopSyncCoordinator,
  suppressDesktopAutoSyncPrompt
} from '../../../hooks/official-cloud-sync-guard.helper'
import { OfficialCloudTitleBarPill } from '../OfficialCloudTitleBarPill'
import styles from '../TitleBar.module.css'

describe('OfficialCloudTitleBarPill three-color status indicator', () => {
  let statusListeners: Array<
    (ev: { status: BaiShouCloudRealtimeConnectionStatus; failedAttempts: number }) => void
  > = []
  let headListeners: Array<
    (ev: {
      type: 'connected' | 'head'
      headRevision: number
      hasRemoteChanges: boolean
      sourceDeviceId?: string
    }) => void
  > = []
  let mutationListeners: Array<
    (ev: { domain?: string; action?: string; reason?: string }) => void
  > = []
  let diarySyncListeners: Array<(ev: { type?: string }) => void> = []
  let setRealtimeActiveMock: ReturnType<typeof vi.fn>
  let currentStatus: BaiShouCloudRealtimeConnectionStatus = 'connected'

  beforeEach(() => {
    resetOrchestratedSyncCoordinatorForTesting()
    statusListeners = []
    headListeners = []
    mutationListeners = []
    diarySyncListeners = []
    currentStatus = 'connected'
    setRealtimeActiveMock = vi.fn(async (_active: boolean, _opts?: { forceRetry?: boolean }) => ({
      active: _active,
      status: currentStatus
    }))

    Reflect.set(window, 'api', {
      baishouCloud: {
        getSessionState: async () => ({
          loggedIn: true,
          unlocked: true,
          subscriptionStatus: 'active',
          lastSyncedAt: null
        }),
        setRealtimeActive: setRealtimeActiveMock,
        onRealtimeStatus: (
          cb: (ev: { status: BaiShouCloudRealtimeConnectionStatus; failedAttempts: number }) => void
        ) => {
          statusListeners.push(cb)
          return () => {
            statusListeners = statusListeners.filter((x) => x !== cb)
          }
        },
        onRealtimeHead: (
          cb: (ev: {
            type: 'connected' | 'head'
            headRevision: number
            hasRemoteChanges: boolean
            sourceDeviceId?: string
          }) => void
        ) => {
          headListeners.push(cb)
          return () => {
            headListeners = headListeners.filter((x) => x !== cb)
          }
        },
        onAuthRevoked: () => () => {}
      },
      cache: {
        onDomainMutation: (
          cb: (ev: { domain?: string; action?: string; reason?: string }) => void
        ) => {
          mutationListeners.push(cb)
          return () => {
            mutationListeners = mutationListeners.filter((x) => x !== cb)
          }
        }
      },
      diary: {
        onSyncEvent: (cb: (ev: { type?: string }) => void) => {
          diarySyncListeners.push(cb)
          return () => {
            diarySyncListeners = diarySyncListeners.filter((x) => x !== cb)
          }
        }
      }
    })
  })

  afterEach(() => {
    resetOrchestratedSyncCoordinatorForTesting()
    rtl.cleanup()
    Reflect.deleteProperty(window, 'api')
  })

  it('shows green when connected & synced, yellow when pending changes exist, and red when server is unreachable after 3 attempts', async () => {
    const onManualSync = vi.fn()
    const onAutoSyncTick = vi.fn(async () => undefined)

    const { container, rerender } = rtl.render(
      <OfficialCloudTitleBarPill
        isSyncing={false}
        onManualSync={onManualSync}
        onAutoSyncTick={onAutoSyncTick}
      />
    )

    await rtl.act(async () => {
      await Promise.resolve()
    })

    const getDot = () => container.querySelector(`.${styles.officialAutoSyncDot}`)!
    const getButton = () => container.querySelector('button')!

    // 1. 初始已连通且全部同步好 -> 绿色圆点（不含黄色或红色修饰类）
    expect(getDot()).toBeTruthy()
    expect(getDot().classList.contains(styles.officialAutoSyncDotPending)).toBe(false)
    expect(getDot().classList.contains(styles.officialAutoSyncDotDisconnected)).toBe(false)
    expect(getButton().textContent).toContain('官方自动同步')

    // 2. 产生待同步变更 -> 黄色圆点（待同步）
    rtl.act(() => {
      window.dispatchEvent(new CustomEvent(BAISHOU_CLOUD_PENDING_CHANGES_EVENT))
    })
    expect(getDot().classList.contains(styles.officialAutoSyncDotPending)).toBe(true)
    expect(getDot().classList.contains(styles.officialAutoSyncDotDisconnected)).toBe(false)
    expect(getButton().textContent).toContain('待同步')

    // 若进入规划/同步后取消（未收到同步完成事件），退出 isSyncing 后仍保持黄色待同步，绝不假变绿
    rerender(
      <OfficialCloudTitleBarPill
        isSyncing={true}
        onManualSync={onManualSync}
        onAutoSyncTick={onAutoSyncTick}
      />
    )
    rerender(
      <OfficialCloudTitleBarPill
        isSyncing={false}
        onManualSync={onManualSync}
        onAutoSyncTick={onAutoSyncTick}
      />
    )
    expect(getDot().classList.contains(styles.officialAutoSyncDotPending)).toBe(true)

    // 3. 连续 3 次未连上服务器 -> 红色圆点（优先级高于待同步黄色）
    currentStatus = 'disconnected'
    rtl.act(() => {
      for (const fn of statusListeners) {
        fn({ status: 'disconnected', failedAttempts: 3 })
      }
    })
    expect(getDot().classList.contains(styles.officialAutoSyncDotDisconnected)).toBe(true)
    expect(getButton().textContent).toContain('未连接')

    // 4. 点击红色胶囊 -> 携带 forceRetry 重新连接并触发手动同步；恢复连通与同步完成后回到绿色
    await rtl.act(async () => {
      rtl.fireEvent.click(getButton())
      await Promise.resolve()
    })
    expect(setRealtimeActiveMock).toHaveBeenCalledWith(true, { forceRetry: true })
    expect(onManualSync).toHaveBeenCalledTimes(1)

    currentStatus = 'connected'
    rtl.act(() => {
      for (const fn of statusListeners) {
        fn({ status: 'connected', failedAttempts: 0 })
      }
      window.dispatchEvent(
        new CustomEvent(BAISHOU_CLOUD_AUTO_SYNC_UPDATED_EVENT, {
          detail: { lastSyncedAt: '2026-11-27T10:00:00.000Z' }
        })
      )
    })
    // 刚完成 2.5s 内展示绿色对勾与「已同步」
    expect(getButton().textContent).toContain('已同步')
  })

  it('advances horizontal wave step-by-step from left to right and fills 100% on completion', async () => {
    vi.useFakeTimers()
    try {
      const onManualSync = vi.fn()
      const onAutoSyncTick = vi.fn(async () => undefined)

      const { container, rerender } = rtl.render(
        <OfficialCloudTitleBarPill
          isSyncing={false}
          onManualSync={onManualSync}
          onAutoSyncTick={onAutoSyncTick}
        />
      )
      await rtl.act(async () => {
        await Promise.resolve()
      })

      const getWave = () =>
        container.querySelector('[data-testid="official-cloud-pill-wave"]') as HTMLElement | null

      // 常态不挂载波浪层
      expect(getWave()).toBeNull()

      // 刚进入规划阶段（尚未收到百分比）-> 展示 10% 起步水波
      rerender(
        <OfficialCloudTitleBarPill
          isSyncing={true}
          progressPercent={null}
          onManualSync={onManualSync}
          onAutoSyncTick={onAutoSyncTick}
        />
      )
      expect(getWave()?.getAttribute('data-wave-pct')).toBe('10')

      // 进度向右推进：35% -> 82%（单调不回跳）
      rerender(
        <OfficialCloudTitleBarPill
          isSyncing={true}
          progressPercent={35}
          onManualSync={onManualSync}
          onAutoSyncTick={onAutoSyncTick}
        />
      )
      expect(getWave()?.getAttribute('data-wave-pct')).toBe('35')

      rerender(
        <OfficialCloudTitleBarPill
          isSyncing={true}
          progressPercent={82}
          onManualSync={onManualSync}
          onAutoSyncTick={onAutoSyncTick}
        />
      )
      expect(getWave()?.getAttribute('data-wave-pct')).toBe('82')

      // 同步成功完成 -> 横向水波冲顶填满 100%，随后柔和淡出卸载
      rerender(
        <OfficialCloudTitleBarPill
          isSyncing={false}
          syncCompleted={true}
          progressPercent={null}
          onManualSync={onManualSync}
          onAutoSyncTick={onAutoSyncTick}
        />
      )
      expect(getWave()?.getAttribute('data-wave-pct')).toBe('100')

      rtl.act(() => {
        vi.advanceTimersByTime(420)
      })
      expect(getWave()).toBeNull()
    } finally {
      vi.useRealTimers()
    }
  })

  it('prevents duplicate second-round sync from healthy click forceRetry, pre-sync debounce timer, sync-echo mutations, and stale SSE events', async () => {
    vi.useFakeTimers()
    try {
      const onManualSync = vi.fn()
      const onAutoSyncTick = vi.fn(async () => undefined)

      const { container, rerender } = rtl.render(
        <OfficialCloudTitleBarPill
          isSyncing={false}
          onManualSync={onManualSync}
          onAutoSyncTick={onAutoSyncTick}
        />
      )

      await rtl.act(async () => {
        await Promise.resolve()
      })
      setRealtimeActiveMock.mockClear()

      // 1. 已处于 connected 健康状态时点击胶囊手动同步，不应传 forceRetry 撕毁重连 SSE
      rtl.fireEvent.click(container.querySelector('button')!)
      expect(onManualSync).toHaveBeenCalledTimes(1)
      expect(setRealtimeActiveMock).not.toHaveBeenCalled()

      // 2. 编辑器保存触发 800ms 防抖计时器后立刻进入同步：启动同步时应取消旧计时器，避免同步中排队第二轮
      rtl.act(() => {
        for (const fn of diarySyncListeners) fn({ type: 'saved' })
      })
      rerender(
        <OfficialCloudTitleBarPill
          isSyncing={true}
          progressPercent={25}
          onManualSync={onManualSync}
          onAutoSyncTick={onAutoSyncTick}
        />
      )

      // 3. 同步进行中收到同步写盘回声、connected 快照以及 hasRemoteChanges=false 的滞后 head：一律不排队第二轮
      rtl.act(() => {
        for (const fn of mutationListeners) {
          fn({ domain: 'diary', action: 'update', reason: 'diary-watcher-sync-echo' })
          fn({ domain: 'summary', action: 'update', reason: 'summary-watcher-sync-echo' })
        }
        for (const fn of headListeners) {
          fn({ type: 'connected', headRevision: 42, hasRemoteChanges: true })
          fn({ type: 'head', headRevision: 42, hasRemoteChanges: false })
        }
        vi.advanceTimersByTime(1000)
      })

      expect(sharedDesktopSyncCoordinator.followUpMode).toBe('none')
      expect(onAutoSyncTick).not.toHaveBeenCalled()
    } finally {
      vi.useRealTimers()
    }
  })

  it('clears prompt suppression cooldown and triggers local-mutation sync immediately when auto-sync trigger event fires', async () => {
    vi.useFakeTimers()
    try {
      resetDesktopSubscriptionGateCacheForTesting()
      const onManualSync = vi.fn()
      const onAutoSyncTick = vi.fn(async () => undefined)

      const { rerender } = rtl.render(
        <OfficialCloudTitleBarPill
          isSyncing={false}
          onManualSync={onManualSync}
          onAutoSyncTick={onAutoSyncTick}
        />
      )

      await rtl.act(async () => {
        await Promise.resolve()
      })

      // 模拟此前用户取消过确认弹窗，进入 15 分钟冷却
      const now = Date.now()
      suppressDesktopAutoSyncPrompt(DESKTOP_AUTO_SYNC_PROMPT_COOLDOWN_MS, now)
      expect(canSurfaceDesktopAutoSyncPrompt(now + 1000)).toBe(false)

      // 解锁加密密码或开启同步派发触发事件 -> 立刻清除冷却并调用 local-mutation（不等待 1.2s/90s）
      rtl.act(() => {
        emitDesktopCloudAutoSyncTrigger('dek-unlocked', now + 1000)
      })
      expect(canSurfaceDesktopAutoSyncPrompt(now + 1000)).toBe(true)
      expect(onAutoSyncTick).toHaveBeenCalledTimes(1)
      expect(onAutoSyncTick).toHaveBeenCalledWith('local-mutation')

      // 正在同步中再次收到触发事件 -> 排队完整后续同步
      rerender(
        <OfficialCloudTitleBarPill
          isSyncing={true}
          onManualSync={onManualSync}
          onAutoSyncTick={onAutoSyncTick}
        />
      )
      rtl.act(() => {
        emitDesktopCloudAutoSyncTrigger('workspace-switched', now + 2000)
      })
      expect(sharedDesktopSyncCoordinator.followUpMode).toBe('full')
      expect(sharedDesktopSyncCoordinator.followUpReason).toBe('local-mutation')
    } finally {
      resetDesktopSubscriptionGateCacheForTesting()
      vi.useRealTimers()
    }
  })

  it('consumes a pending auto-sync trigger immediately on mount without waiting for patrol timer', async () => {
    vi.useFakeTimers()
    try {
      resetDesktopSubscriptionGateCacheForTesting()
      const onManualSync = vi.fn()
      const onAutoSyncTick = vi.fn(async () => undefined)

      // 模拟 OfficialCloudSyncPage 在胶囊挂载前刚派发过开启同步触发事件
      emitDesktopCloudAutoSyncTrigger('cloud-sync-enabled')

      rtl.render(
        <OfficialCloudTitleBarPill
          isSyncing={false}
          onManualSync={onManualSync}
          onAutoSyncTick={onAutoSyncTick}
        />
      )

      expect(onAutoSyncTick).toHaveBeenCalledTimes(1)
      expect(onAutoSyncTick).toHaveBeenCalledWith('local-mutation')
    } finally {
      resetDesktopSubscriptionGateCacheForTesting()
      vi.useRealTimers()
    }
  })
})
