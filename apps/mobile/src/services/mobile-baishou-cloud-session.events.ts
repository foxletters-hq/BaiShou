export type CloudAutoSyncTriggerListener = (reason: string) => void
export type CloudAuthRevokedListener = (reason: { code: string; message: string }) => void

const ACTIVATION_AUTO_SYNC_REASONS = new Set([
  'dek-unlocked',
  'cloud-sync-enabled',
  'subscription-renewed'
])

/** 激活类触发事件（解锁/开开关/切目录/续费）的短期 pending 窗口，防止状态提交前丢事件 */
export const MOBILE_CLOUD_AUTO_SYNC_PENDING_TTL_MS = 15_000

const autoSyncTriggerListeners = new Set<CloudAutoSyncTriggerListener>()
const sessionStateListeners = new Set<() => void>()
const authRevokedListeners = new Set<CloudAuthRevokedListener>()
let pendingActivationAutoSyncTrigger: { reason: string; emittedAtMs: number } | null = null

export function isMobileCloudActivationAutoSyncReason(reason: string): boolean {
  return ACTIVATION_AUTO_SYNC_REASONS.has(reason)
}

export function consumePendingMobileCloudAutoSyncTrigger(nowMs = Date.now()): string | null {
  const pending = pendingActivationAutoSyncTrigger
  pendingActivationAutoSyncTrigger = null
  if (!pending) return null
  if (nowMs - pending.emittedAtMs > MOBILE_CLOUD_AUTO_SYNC_PENDING_TTL_MS) {
    return null
  }
  return pending.reason
}

export function clearPendingMobileCloudAutoSyncTrigger(): void {
  pendingActivationAutoSyncTrigger = null
}

export function subscribeMobileCloudAutoSyncTrigger(
  listener: CloudAutoSyncTriggerListener
): () => void {
  autoSyncTriggerListeners.add(listener)
  return () => {
    autoSyncTriggerListeners.delete(listener)
  }
}

export function emitMobileCloudAutoSyncTrigger(reason: string, nowMs = Date.now()): void {
  if (isMobileCloudActivationAutoSyncReason(reason)) {
    pendingActivationAutoSyncTrigger = { reason, emittedAtMs: nowMs }
  }
  for (const listener of autoSyncTriggerListeners) {
    try {
      listener(reason)
    } catch {
      // ignore listener errors
    }
  }
}

export function subscribeMobileCloudSessionChange(listener: () => void): () => void {
  sessionStateListeners.add(listener)
  return () => {
    sessionStateListeners.delete(listener)
  }
}

export function emitMobileCloudSessionStateChange(): void {
  for (const listener of sessionStateListeners) {
    try {
      listener()
    } catch {
      // ignore listener errors
    }
  }
}

export function subscribeMobileCloudAuthRevoked(listener: CloudAuthRevokedListener): () => void {
  authRevokedListeners.add(listener)
  return () => {
    authRevokedListeners.delete(listener)
  }
}

export function emitMobileCloudAuthRevoked(reason: { code: string; message: string }): void {
  for (const listener of authRevokedListeners) {
    try {
      listener(reason)
    } catch {
      // ignore listener errors
    }
  }
}
