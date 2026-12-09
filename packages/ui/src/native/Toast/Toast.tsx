import React, { useCallback, useEffect, useMemo, useRef, useSyncExternalStore } from 'react'
import { useToast } from 'heroui-native'
import type { ToastComponentProps } from 'heroui-native'
import { BaishouToastCard } from './BaishouToastCard'
import {
  dismissActiveNativeModalToast,
  getActiveNativeModalToast,
  getNativeToastOverlaySnapshot,
  hasActiveNativeModal,
  setActiveNativeModalToast,
  subscribeNativeToastOverlay,
  type ActiveNativeModalToast
} from './native-toast-overlay.store'
import {
  ToastContext,
  type ToastContextType,
  type ToastShowOptions,
  type ToastType
} from './toast-context'

export type { ToastShowOptions, ToastType } from './toast-context'
export { useNativeToast } from './toast-context'

const STATUS_TOAST_ID_PREFIX = 'baishou-status-toast'
/** hide('all') 后须等旧实例卸载缓冲再 show，避免连续弹出时的视图切换竞态 */
const TOAST_EXIT_MS = 220
/** Modal 关闭/打开交接 Toast 时的最小剩余展示时长（ms），避免闪烁 */
const TOAST_HANDOFF_MIN_REMAINING_MS = 250

function durationForType(type: ToastType): number {
  if (type === 'error') return 5000
  if (type === 'success') return 3000
  return 2000
}

type BaishouHeroToastProps = ToastComponentProps & {
  message: string
  type: ToastType
  onDismiss?: () => void
}

const BaishouHeroToast: React.FC<BaishouHeroToastProps> = ({
  id,
  message,
  type,
  hide,
  onDismiss
}) => (
  <BaishouToastCard
    id={id}
    message={message}
    type={type}
    onHide={hide}
    onDismiss={onDismiss}
    topOffset={12}
  />
)

/**
 * 桥接 HeroUI Native Toast，保留项目现有 `useNativeToast` 调用 API。
 *
 * 当存在打开的 `<Modal>` / `<FloatingModal>` 时，由于 React Native（尤其是 Android）的
 * `<RNModal>` 会创建独立的顶层原生 Dialog Window，挂在主视图里的 Toast 会被遮挡在弹窗背后；
 * 因此在此期间自动把 Toast 路由至栈顶 Modal 内部的 `NativeModalToastHost` 顶层渲染，
 * 并在 Modal 关闭时把尚未到期的 Toast 无缝交接回主视图继续展示。
 */
export const ToastProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { toast, isToastVisible } = useToast()
  const overlaySnapshot = useSyncExternalStore(
    subscribeNativeToastOverlay,
    getNativeToastOverlaySnapshot,
    getNativeToastOverlaySnapshot
  )
  // 使用 ref 持有最新 toast/isToastVisible 引用：hide('all') 后延迟 show 时，
  // heroui-native 的 toast.show 会闭合旧 render 的 toasts 数组，使用旧闭包与固定 id 会静默丢弃第二条 Toast。
  const toastRef = useRef(toast)
  const isToastVisibleRef = useRef(isToastVisible)
  const pendingTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const modalDismissTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const rootExpireTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const activeRootToastRef = useRef<ActiveNativeModalToast | null>(null)
  const syncShownPendingRef = useRef(false)
  const toastSeqRef = useRef(0)
  const prevTopModalIdRef = useRef<string | null>(overlaySnapshot.topModalId)

  toastRef.current = toast
  isToastVisibleRef.current = isToastVisible

  useEffect(() => {
    if (isToastVisible) {
      syncShownPendingRef.current = false
    } else if (!pendingTimerRef.current && !syncShownPendingRef.current) {
      activeRootToastRef.current = null
    }
  }, [isToastVisible])

  const clearModalDismissTimer = useCallback(() => {
    if (modalDismissTimerRef.current) {
      clearTimeout(modalDismissTimerRef.current)
      modalDismissTimerRef.current = null
    }
  }, [])

  const clearRootExpireTimer = useCallback(() => {
    if (rootExpireTimerRef.current) {
      clearTimeout(rootExpireTimerRef.current)
      rootExpireTimerRef.current = null
    }
  }, [])

  useEffect(() => {
    return () => {
      if (pendingTimerRef.current) {
        clearTimeout(pendingTimerRef.current)
        pendingTimerRef.current = null
      }
      clearModalDismissTimer()
      clearRootExpireTimer()
      activeRootToastRef.current = null
      setActiveNativeModalToast(null)
    }
  }, [clearModalDismissTimer, clearRootExpireTimer])

  const presentInModal = useCallback(
    (message: string, type: ToastType, duration: number, onDismiss?: () => void) => {
      if (pendingTimerRef.current) {
        clearTimeout(pendingTimerRef.current)
        pendingTimerRef.current = null
      }
      clearRootExpireTimer()
      activeRootToastRef.current = null
      if (isToastVisibleRef.current || syncShownPendingRef.current) {
        syncShownPendingRef.current = false
        toastRef.current.hide('all')
      }

      clearModalDismissTimer()
      const id = `${STATUS_TOAST_ID_PREFIX}-${++toastSeqRef.current}`
      const entry: ActiveNativeModalToast = {
        id,
        message,
        type,
        duration,
        expiresAt: Date.now() + duration,
        onDismiss
      }
      setActiveNativeModalToast(entry)
      modalDismissTimerRef.current = setTimeout(() => {
        modalDismissTimerRef.current = null
        dismissActiveNativeModalToast(id)
      }, duration)
    },
    [clearModalDismissTimer, clearRootExpireTimer]
  )

  const presentOnRoot = useCallback(
    (message: string, type: ToastType, duration: number, onDismiss?: () => void) => {
      clearModalDismissTimer()
      setActiveNativeModalToast(null)

      const hadPendingTimer = pendingTimerRef.current !== null
      if (pendingTimerRef.current) {
        clearTimeout(pendingTimerRef.current)
        pendingTimerRef.current = null
      }
      clearRootExpireTimer()

      const showNext = () => {
        pendingTimerRef.current = null
        syncShownPendingRef.current = true
        const id = `${STATUS_TOAST_ID_PREFIX}-${++toastSeqRef.current}`
        const expiresAt = Date.now() + duration
        activeRootToastRef.current = { id, message, type, duration, expiresAt, onDismiss }
        rootExpireTimerRef.current = setTimeout(() => {
          rootExpireTimerRef.current = null
          if (activeRootToastRef.current?.id === id) {
            activeRootToastRef.current = null
          }
        }, duration)
        toastRef.current.show({
          id,
          duration,
          component: (props) => (
            <BaishouHeroToast
              {...props}
              message={message}
              type={type}
              onDismiss={() => {
                if (activeRootToastRef.current?.id === id) {
                  activeRootToastRef.current = null
                }
                clearRootExpireTimer()
                onDismiss?.()
              }}
            />
          )
        })
      }

      if (hadPendingTimer || isToastVisibleRef.current || syncShownPendingRef.current) {
        syncShownPendingRef.current = false
        activeRootToastRef.current = null
        toastRef.current.hide('all')
        pendingTimerRef.current = setTimeout(showNext, TOAST_EXIT_MS)
        return
      }

      showNext()
    },
    [clearModalDismissTimer, clearRootExpireTimer]
  )

  useEffect(() => {
    const prevTop = prevTopModalIdRef.current
    const nextTop = overlaySnapshot.topModalId
    prevTopModalIdRef.current = nextTop

    if (prevTop !== null && nextTop === null) {
      const pending = getActiveNativeModalToast()
      if (!pending) return
      const remaining = pending.expiresAt - Date.now()
      clearModalDismissTimer()
      setActiveNativeModalToast(null)
      if (remaining > TOAST_HANDOFF_MIN_REMAINING_MS) {
        presentOnRoot(pending.message, pending.type, remaining, pending.onDismiss)
      }
      return
    }

    if (prevTop === null && nextTop !== null) {
      const rootToast = activeRootToastRef.current
      if (!rootToast) return
      const remaining = rootToast.expiresAt - Date.now()
      if (remaining > TOAST_HANDOFF_MIN_REMAINING_MS) {
        presentInModal(rootToast.message, rootToast.type, remaining, rootToast.onDismiss)
      } else {
        activeRootToastRef.current = null
        clearRootExpireTimer()
      }
    }
  }, [
    clearModalDismissTimer,
    clearRootExpireTimer,
    overlaySnapshot.topModalId,
    presentInModal,
    presentOnRoot
  ])

  const presentToast = useCallback(
    (message: string, type: ToastType = 'info', options?: ToastShowOptions) => {
      const duration = options?.duration ?? durationForType(type)
      const onDismiss = options?.onDismiss
      if (hasActiveNativeModal()) {
        presentInModal(message, type, duration, onDismiss)
        return
      }
      presentOnRoot(message, type, duration, onDismiss)
    },
    [presentInModal, presentOnRoot]
  )

  const ctx = useMemo<ToastContextType>(
    () => ({
      showToast: presentToast,
      showSuccess: (message, options) => presentToast(message, 'success', options),
      showError: (message, options) => presentToast(message, 'error', options),
      showInfo: (message, options) => presentToast(message, 'info', options),
      showWarning: (message, options) => presentToast(message, 'warning', options)
    }),
    [presentToast]
  )

  return <ToastContext.Provider value={ctx}>{children}</ToastContext.Provider>
}
