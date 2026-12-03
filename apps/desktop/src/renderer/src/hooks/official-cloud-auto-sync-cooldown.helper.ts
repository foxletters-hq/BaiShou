import { isBaiShouCloudSubscriptionError } from '@baishou/shared'

/** 桌面端用户取消自动同步确认弹窗后的冷却时间（15 分钟），避免切前台/巡检反复打断 */
export const DESKTOP_AUTO_SYNC_PROMPT_COOLDOWN_MS = 15 * 60 * 1000
/** 桌面端静默自动同步发生异常后的冷却时间（5 分钟），避免防抖/巡检/切前台循环打爆错误请求 */
export const DESKTOP_AUTO_SYNC_ERROR_COOLDOWN_MS = 5 * 60 * 1000

/** 桌面端自动同步弹窗与失败退避控制器（对齐移动端 `createAutoSyncCooldownController`） */
export function createDesktopAutoSyncCooldownController() {
  let promptSuppressedUntil = 0
  let errorCooldownUntil = 0

  return {
    canRunAutoSync(nowMs = Date.now()): boolean {
      return nowMs >= errorCooldownUntil
    },
    canSurfacePrompt(nowMs = Date.now()): boolean {
      return nowMs >= promptSuppressedUntil && nowMs >= errorCooldownUntil
    },
    suppressPrompt(durationMs = DESKTOP_AUTO_SYNC_PROMPT_COOLDOWN_MS, nowMs = Date.now()): void {
      promptSuppressedUntil = Math.max(promptSuppressedUntil, nowMs + Math.max(0, durationMs))
    },
    recordError(durationMs = DESKTOP_AUTO_SYNC_ERROR_COOLDOWN_MS, nowMs = Date.now()): void {
      const nextPromptUntil = nowMs + DESKTOP_AUTO_SYNC_PROMPT_COOLDOWN_MS
      promptSuppressedUntil = Math.max(promptSuppressedUntil, nextPromptUntil)
      errorCooldownUntil = Math.max(errorCooldownUntil, nowMs + Math.max(0, durationMs))
    },
    clear(): void {
      promptSuppressedUntil = 0
      errorCooldownUntil = 0
    }
  }
}

const sharedDesktopCooldownController = createDesktopAutoSyncCooldownController()

let lastDesktopAuthRevokedToastMs = 0
let lastActiveSubVerifiedAtMs = 0
let lastActiveSubScopeKey = ''
let lastActiveSubPeriodEndMs: number | null = null

export function canRunDesktopAutoSync(nowMs = Date.now()): boolean {
  return sharedDesktopCooldownController.canRunAutoSync(nowMs)
}

export function canSurfaceDesktopAutoSyncPrompt(nowMs = Date.now()): boolean {
  return sharedDesktopCooldownController.canSurfacePrompt(nowMs)
}

export function suppressDesktopAutoSyncPrompt(
  durationMs = DESKTOP_AUTO_SYNC_PROMPT_COOLDOWN_MS,
  nowMs = Date.now()
): void {
  sharedDesktopCooldownController.suppressPrompt(durationMs, nowMs)
}

export function recordDesktopAutoSyncError(
  durationMs = DESKTOP_AUTO_SYNC_ERROR_COOLDOWN_MS,
  nowMs = Date.now()
): void {
  sharedDesktopCooldownController.recordError(durationMs, nowMs)
}

export function clearDesktopAutoSyncCooldown(): void {
  sharedDesktopCooldownController.clear()
}

export function clearDesktopAutoSyncPromptSuppression(): void {
  sharedDesktopCooldownController.clear()
}

export function invalidateDesktopSubscriptionGateCache(): void {
  lastActiveSubVerifiedAtMs = 0
  lastActiveSubScopeKey = ''
  lastActiveSubPeriodEndMs = null
}

export function markDesktopSubscriptionActiveVerified(
  scopeKey: string,
  nowMs = Date.now(),
  currentPeriodEnd?: string | null
): void {
  if (!scopeKey) return
  let parsedEndMs: number | null = null
  if (typeof currentPeriodEnd === 'string' && currentPeriodEnd.trim().length > 0) {
    const candidate = Date.parse(currentPeriodEnd)
    if (Number.isFinite(candidate)) {
      if (candidate < nowMs) {
        invalidateDesktopSubscriptionGateCache()
        return
      }
      parsedEndMs = candidate
    }
  }
  lastActiveSubScopeKey = scopeKey
  lastActiveSubVerifiedAtMs = nowMs
  lastActiveSubPeriodEndMs = parsedEndMs
}

export function hasValidDesktopSubscriptionActiveCache(
  scopeKey: string,
  ttlMs: number,
  nowMs = Date.now()
): boolean {
  if (!scopeKey || lastActiveSubScopeKey !== scopeKey) return false
  if (nowMs - lastActiveSubVerifiedAtMs >= ttlMs) return false
  if (lastActiveSubPeriodEndMs !== null && lastActiveSubPeriodEndMs < nowMs) {
    invalidateDesktopSubscriptionGateCache()
    return false
  }
  return true
}

export function handleDesktopSyncOperationError(
  err: unknown,
  options?: {
    isOfficialCloud?: boolean
    recordCooldown?: boolean
  },
  nowMs = Date.now()
): void {
  if (options?.isOfficialCloud !== false && isBaiShouCloudSubscriptionError(err)) {
    invalidateDesktopSubscriptionGateCache()
  }
  if (options?.recordCooldown !== false) {
    recordDesktopAutoSyncError(DESKTOP_AUTO_SYNC_ERROR_COOLDOWN_MS, nowMs)
  }
}

export function shouldNotifyDesktopAuthRevokedToast(nowMs = Date.now()): boolean {
  if (nowMs - lastDesktopAuthRevokedToastMs < 2_000) return false
  lastDesktopAuthRevokedToastMs = nowMs
  return true
}

export function resetDesktopSubscriptionGateCacheForTesting(): void {
  invalidateDesktopSubscriptionGateCache()
  sharedDesktopCooldownController.clear()
  lastDesktopAuthRevokedToastMs = 0
}
