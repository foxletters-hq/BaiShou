import { AppState, Platform, type AppStateStatus } from 'react-native'
import type { TFunction } from 'i18next'
import {
  getMobileBackgroundKeepAliveStatus,
  isAggressiveBackgroundOem
} from '../services/mobile-agent-keep-alive.service'

const FOREGROUND_BACKOFF_BASE_MS = 800
const BACKGROUND_INTERMEDIATE_WAIT_MS = 1_500
const BACKGROUND_RESUME_MAX_WAIT_MS = 5 * 60 * 1000
const FOREGROUND_SOCKET_THAW_MS = 350
const DISCONNECT_HINT_COOLDOWN_MS = 10 * 60 * 1000

let lastBackgroundDisconnectHintAt = 0

export interface MobileStreamRetryWaitOptions {
  /** 1-based retry index (1, 2, ...) */
  attempt: number
  maxRetries: number
  signal?: AbortSignal
  isStopped?: () => boolean
  /** 仅供测试注入自定义等待时长 */
  delays?: {
    foregroundBaseMs?: number
    backgroundIntermediateMs?: number
    backgroundResumeMaxMs?: number
    foregroundThawMs?: number
  }
}

/**
 * 移动端 0 输出瞬时断网重试等待策略：
 * - 前台态：指数退避（800ms / 1600ms），避免瞬间打满重连；
 * - 后台态（非最后一次重试）：短暂等待 1.5s 或提前切回前台后重试，兼顾后台网络瞬时抖动；
 * - 后台态（最后一次重试）：挂起等待用户切回前台后再自动重试，避免系统冻结后台网络时把重试次数瞬间耗尽。
 */
export function waitForMobileStreamRetryWindow(
  options: MobileStreamRetryWaitOptions
): Promise<boolean> {
  const { attempt, maxRetries, signal, isStopped, delays } = options
  if (isStopped?.() || signal?.aborted) {
    return Promise.resolve(false)
  }

  const fgBaseMs = delays?.foregroundBaseMs ?? FOREGROUND_BACKOFF_BASE_MS
  const bgMidMs = delays?.backgroundIntermediateMs ?? BACKGROUND_INTERMEDIATE_WAIT_MS
  const bgMaxMs = delays?.backgroundResumeMaxMs ?? BACKGROUND_RESUME_MAX_WAIT_MS
  const thawMs = delays?.foregroundThawMs ?? FOREGROUND_SOCKET_THAW_MS

  const currentState: AppStateStatus = AppState?.currentState ?? 'active'
  const isBackground = currentState !== 'active'
  const waitMs = isBackground
    ? attempt >= maxRetries
      ? bgMaxMs
      : bgMidMs
    : fgBaseMs * Math.max(1, attempt)

  return new Promise<boolean>((resolve) => {
    let settled = false
    let mainTimer: ReturnType<typeof setTimeout> | null = null
    let thawTimer: ReturnType<typeof setTimeout> | null = null
    let appStateSub: { remove: () => void } | null = null

    const finish = (shouldRetry: boolean) => {
      if (settled) return
      settled = true
      if (mainTimer) clearTimeout(mainTimer)
      if (thawTimer) clearTimeout(thawTimer)
      appStateSub?.remove()
      signal?.removeEventListener('abort', onAbort)
      resolve(shouldRetry && !isStopped?.() && !signal?.aborted)
    }

    const onAbort = () => finish(false)
    signal?.addEventListener('abort', onAbort, { once: true })

    if (isBackground && typeof AppState?.addEventListener === 'function') {
      appStateSub = AppState.addEventListener('change', (nextState) => {
        if (nextState !== 'active' || settled) return
        if (mainTimer) {
          clearTimeout(mainTimer)
          mainTimer = null
        }
        if (!thawTimer) {
          thawTimer = setTimeout(() => finish(true), thawMs)
        }
      })
    }

    mainTimer = setTimeout(() => {
      // 最后一次重试若等待超时仍未回到前台，不再在后台空打请求
      if (isBackground && attempt >= maxRetries && AppState?.currentState !== 'active') {
        finish(false)
        return
      }
      finish(true)
    }, waitMs)
  })
}

/**
 * 监听本次流式请求期间应用是否进入过后台，用于识别后台断网并给出保活配置引导。
 */
export function trackStreamBackgroundExposure(): {
  wasBackgrounded: () => boolean
  dispose: () => void
} {
  let exposed = (AppState?.currentState ?? 'active') !== 'active'
  const sub =
    typeof AppState?.addEventListener === 'function'
      ? AppState.addEventListener('change', (nextState) => {
          if (nextState !== 'active') {
            exposed = true
          }
        })
      : null

  return {
    wasBackgrounded: () => exposed,
    dispose: () => {
      sub?.remove()
    }
  }
}

/**
 * 若本次流式请求因切到后台发生断网且系统保活权限尚未完整配置，弹出节流提示引导至「后台运行保活」。
 */
export function maybeShowBackgroundDisconnectKeepAliveHint(params: {
  wentBackground: boolean
  toast: { showWarning: (msg: string) => void }
  t: TFunction
  nowMs?: number
}): boolean {
  if (Platform.OS !== 'android' || !params.wentBackground) return false

  const now = params.nowMs ?? Date.now()
  if (now - lastBackgroundDisconnectHintAt < DISCONNECT_HINT_COOLDOWN_MS) {
    return false
  }

  const status = getMobileBackgroundKeepAliveStatus()
  const needsGuidance =
    !status.ignoringBatteryOptimizations ||
    !status.notificationsEnabled ||
    isAggressiveBackgroundOem(status.oemKey)
  if (!needsGuidance) return false

  lastBackgroundDisconnectHintAt = now
  const hint = params.t(
    'settings.keep_alive.disconnect_hint_generic',
    '检测到切后台时连接被系统限制，建议前往「设置 → 后台运行保活」开启后台保活权限'
  )
  params.toast.showWarning(hint)
  return true
}

export function resetMobileStreamRetryHintsForTests(): void {
  lastBackgroundDisconnectHintAt = 0
}
