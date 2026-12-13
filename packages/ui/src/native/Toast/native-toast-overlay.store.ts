import type { ToastType } from './toast-context'

export interface ActiveNativeModalToast {
  id: string
  message: string
  type: ToastType
  duration: number
  expiresAt: number
  onDismiss?: () => void
}

export interface NativeToastOverlaySnapshot {
  topModalId: string | null
  activeToast: ActiveNativeModalToast | null
}

let modalStack: string[] = []
let activeToast: ActiveNativeModalToast | null = null
let snapshot: NativeToastOverlaySnapshot = {
  topModalId: null,
  activeToast: null
}
const listeners = new Set<() => void>()

function emitChange(): void {
  const nextTopModalId = modalStack.length > 0 ? (modalStack[modalStack.length - 1] ?? null) : null
  if (snapshot.topModalId === nextTopModalId && snapshot.activeToast === activeToast) {
    return
  }
  snapshot = {
    topModalId: nextTopModalId,
    activeToast
  }
  for (const listener of listeners) {
    listener()
  }
}

/**
 * 登记一个当前可见的原生 Modal / FloatingModal 窗口，返回卸载清理函数。
 * 后打开的 Modal 位于栈顶，负责在其独立原生 Window 内承接全局 Toast，
 * 避免 Android `<RNModal>` 原生窗口将主视图中的 Toast 遮挡在底层。
 */
export function registerActiveNativeModal(modalId: string): () => void {
  modalStack = [...modalStack.filter((id) => id !== modalId), modalId]
  emitChange()
  return () => {
    const next = modalStack.filter((id) => id !== modalId)
    if (next.length === modalStack.length) return
    modalStack = next
    emitChange()
  }
}

export function getTopActiveNativeModalId(): string | null {
  return snapshot.topModalId
}

export function hasActiveNativeModal(): boolean {
  return modalStack.length > 0
}

export function setActiveNativeModalToast(nextToast: ActiveNativeModalToast | null): void {
  activeToast = nextToast
  emitChange()
}

export function dismissActiveNativeModalToast(id?: string): void {
  if (!activeToast) return
  if (id !== undefined && activeToast.id !== id) return
  activeToast = null
  emitChange()
}

export function getActiveNativeModalToast(): ActiveNativeModalToast | null {
  return activeToast
}

export function getNativeToastOverlaySnapshot(): NativeToastOverlaySnapshot {
  return snapshot
}

export function subscribeNativeToastOverlay(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

export function resetNativeToastOverlayStoreForTesting(): void {
  modalStack = []
  activeToast = null
  snapshot = {
    topModalId: null,
    activeToast: null
  }
  listeners.clear()
}
