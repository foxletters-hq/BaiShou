import { useCallback, useEffect, type MutableRefObject } from 'react'
import { Keyboard, Platform, type KeyboardEvent } from 'react-native'
import type { SharedValue } from 'react-native-reanimated'
import {
  BLUR_DISMISS_ANIM_MS,
  normalizeJsKeyboardHeight,
  readKeyboardHeightFromMetrics,
  useKeyboardAppStateSync
} from './agent-chat-keyboard-insets.helpers'

export interface ResetKeyboardTrackingOptions {
  animated?: boolean
  durationMs?: number
  preserveRunningAnim?: boolean
}

export interface UseAgentChatKeyboardEventsParams {
  keyboard: {
    height: SharedValue<number>
    state: SharedValue<number>
  }
  enableComposerKeyboardLift: boolean
  isBubbleEditing: boolean
  bottomInsetRef: MutableRefObject<number>
  composerFocusedRef: MutableRefObject<boolean>
  isNativeInputFocusedRef: MutableRefObject<(() => boolean) | undefined>
  onKeyboardShowRef: MutableRefObject<(() => void) | undefined>
  suppressShowUntilRef: MutableRefObject<number>
  composerFocusedSv: SharedValue<number>
  keyboardVisibleSv: SharedValue<number>
  keyboardMotionSv: SharedValue<number>
  peakKeyboardHeightSv: SharedValue<number>
  fallbackKeyboardHeightSv: SharedValue<number>
  jsFallbackActiveSv: SharedValue<number>
  nativeKeyboardDirtySv: SharedValue<number>
  closingAnimActiveSv: SharedValue<number>
  syncKeyboardInset: (rawHeight: number) => void
  applyComposerLift: (rawHeight: number) => void
  applyListSpacerForBubbleEdit: (rawHeight: number, durationMs?: number) => void
  resetListSpacerForBubbleEdit: (durationMs?: number) => void
  resetKeyboardTracking: (options?: ResetKeyboardTrackingOptions) => void
}

/**
 * 订阅 JS 侧 Keyboard 事件与 AppState 前后台切换事件，与 UI 线程 Reanimated 状态机协同：
 * - Android 11+ 下若 WindowInsetsAnimationCompat 已在流畅上行，不抢跑跳满高再被下一帧拉回；
 * - 切后台/相册返回时隔离 Android Keyboard.java 静态滞留高度，iOS 短暂 inactive 返回若仍持焦且键盘可见则无损恢复。
 */
export function useAgentChatKeyboardEvents({
  keyboard,
  enableComposerKeyboardLift,
  isBubbleEditing,
  bottomInsetRef,
  composerFocusedRef,
  isNativeInputFocusedRef,
  onKeyboardShowRef,
  suppressShowUntilRef,
  composerFocusedSv,
  keyboardVisibleSv,
  keyboardMotionSv,
  peakKeyboardHeightSv,
  fallbackKeyboardHeightSv,
  jsFallbackActiveSv,
  nativeKeyboardDirtySv,
  closingAnimActiveSv,
  syncKeyboardInset,
  applyComposerLift,
  applyListSpacerForBubbleEdit,
  resetListSpacerForBubbleEdit,
  resetKeyboardTracking
}: UseAgentChatKeyboardEventsParams) {
  useEffect(() => {
    const showEvent = Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow'
    const hideEvent = Platform.OS === 'ios' ? 'keyboardWillHide' : 'keyboardDidHide'

    const onShow = (event: KeyboardEvent) => {
      const height = normalizeJsKeyboardHeight(event.endCoordinates.height, bottomInsetRef.current)
      if (height <= 0) return
      const now = Date.now()
      if (now < suppressShowUntilRef.current) return
      const actuallyFocused =
        composerFocusedRef.current || Boolean(isNativeInputFocusedRef.current?.())
      // 非气泡编辑且主输入框未聚焦时，拦截 Android 切回前台或其他窗口引起的幽灵 keyboardDidShow
      if (!isBubbleEditing && !actuallyFocused) {
        return
      }
      if (!isBubbleEditing && !composerFocusedRef.current && actuallyFocused) {
        composerFocusedRef.current = true
        composerFocusedSv.value = 1
      }
      const isDeepClosing =
        nativeKeyboardDirtySv.value === 0 &&
        keyboard.state.value === 3 &&
        keyboardMotionSv.value === -1 &&
        peakKeyboardHeightSv.value > 0 &&
        keyboard.height.value < peakKeyboardHeightSv.value * 0.6
      if (Platform.OS === 'android' && (Keyboard.isVisible?.() === false || isDeepClosing)) {
        return
      }
      const nativeActivelyOpening =
        Platform.OS === 'android' &&
        nativeKeyboardDirtySv.value === 0 &&
        keyboard.state.value === 1 &&
        keyboard.height.value > 0
      const nativeAlreadyOpen =
        Platform.OS === 'android' &&
        nativeKeyboardDirtySv.value === 0 &&
        keyboard.state.value === 2 &&
        keyboard.height.value > 0
      if (
        !nativeActivelyOpening &&
        (keyboard.height.value <= 0 ||
          nativeKeyboardDirtySv.value === 1 ||
          keyboard.state.value === 4)
      ) {
        keyboardMotionSv.value = 1
        jsFallbackActiveSv.value = 1
      }
      const effectiveShowHeight = nativeAlreadyOpen ? keyboard.height.value : height
      closingAnimActiveSv.value = 0
      fallbackKeyboardHeightSv.value = effectiveShowHeight
      peakKeyboardHeightSv.value = Math.max(
        peakKeyboardHeightSv.value,
        effectiveShowHeight,
        nativeKeyboardDirtySv.value === 1 ? 0 : keyboard.height.value
      )
      keyboardVisibleSv.value = 1
      syncKeyboardInset(effectiveShowHeight)
      if (enableComposerKeyboardLift && !isBubbleEditing) {
        // 若 Android WindowInsetsAnimationCompat 已在流畅上行，不抢跑跳满高再被下一帧拉回，交由原生动画跟帧
        if (!nativeActivelyOpening) {
          applyComposerLift(effectiveShowHeight)
        }
        onKeyboardShowRef.current?.()
      } else if (isBubbleEditing) {
        applyListSpacerForBubbleEdit(effectiveShowHeight, event.duration ?? 250)
      }
    }

    const onHide = (event?: KeyboardEvent) => {
      if (!isNativeInputFocusedRef.current?.()) {
        composerFocusedRef.current = false
        composerFocusedSv.value = 0
      }
      if (Platform.OS === 'ios' && event) {
        resetKeyboardTracking({
          animated: true,
          durationMs: event.duration || BLUR_DISMISS_ANIM_MS,
          preserveRunningAnim: true
        })
      } else {
        resetKeyboardTracking({ animated: false, preserveRunningAnim: true })
      }
      if (isBubbleEditing) resetListSpacerForBubbleEdit(event?.duration ?? 250)
    }

    const showSub = Keyboard.addListener(showEvent, onShow)
    const hideSub = Keyboard.addListener(hideEvent, onHide)
    const didHideExtraSub =
      Platform.OS === 'ios'
        ? Keyboard.addListener('keyboardDidHide', () => {
            if (!isNativeInputFocusedRef.current?.()) {
              composerFocusedRef.current = false
              composerFocusedSv.value = 0
            }
            resetKeyboardTracking({ animated: false })
            if (isBubbleEditing) resetListSpacerForBubbleEdit(0)
          })
        : null
    return () => {
      showSub.remove()
      hideSub.remove()
      didHideExtraSub?.remove()
    }
  }, [
    bottomInsetRef,
    composerFocusedRef,
    composerFocusedSv,
    closingAnimActiveSv,
    isNativeInputFocusedRef,
    onKeyboardShowRef,
    suppressShowUntilRef,
    syncKeyboardInset,
    keyboard.height,
    keyboard.state,
    keyboardVisibleSv,
    keyboardMotionSv,
    peakKeyboardHeightSv,
    fallbackKeyboardHeightSv,
    jsFallbackActiveSv,
    nativeKeyboardDirtySv,
    enableComposerKeyboardLift,
    isBubbleEditing,
    applyComposerLift,
    applyListSpacerForBubbleEdit,
    resetListSpacerForBubbleEdit,
    resetKeyboardTracking
  ])

  const handleAppBackground = useCallback(() => {
    nativeKeyboardDirtySv.value = 1
    jsFallbackActiveSv.value = 0
    if (!isNativeInputFocusedRef.current?.()) {
      composerFocusedRef.current = false
      composerFocusedSv.value = 0
    }
    if (!isBubbleEditing) {
      resetKeyboardTracking({ animated: false })
    }
  }, [
    composerFocusedRef,
    composerFocusedSv,
    isBubbleEditing,
    isNativeInputFocusedRef,
    jsFallbackActiveSv,
    nativeKeyboardDirtySv,
    resetKeyboardTracking
  ])

  const handleAppActive = useCallback(() => {
    // 切回前台时仅当 Android 原生仍残留正高度才标记脏态（防范 Android Keyboard.java 吞 0 帧导致悬空留白）；
    // 若原生已归零则清除脏标记，且不挂 650ms 抑制窗口，确保从相册/权限弹窗返回后能立刻正常抬升。
    nativeKeyboardDirtySv.value = Platform.OS === 'android' && keyboard.height.value > 0 ? 1 : 0
    suppressShowUntilRef.current = 0
    const stillFocused = Boolean(isNativeInputFocusedRef.current?.())
    if (stillFocused) {
      composerFocusedRef.current = true
      composerFocusedSv.value = 1
      if (
        Platform.OS === 'ios' &&
        enableComposerKeyboardLift &&
        !isBubbleEditing &&
        Keyboard.isVisible?.() === true
      ) {
        const nativeSettledOpen = keyboard.state.value === 2 && keyboard.height.value > 0
        const rawHeight = nativeSettledOpen
          ? keyboard.height.value
          : readKeyboardHeightFromMetrics(bottomInsetRef.current) || keyboard.height.value
        if (rawHeight > 0) {
          if (keyboard.height.value <= 0 || keyboard.state.value === 4) {
            keyboardMotionSv.value = 1
            jsFallbackActiveSv.value = 1
          }
          peakKeyboardHeightSv.value = Math.max(peakKeyboardHeightSv.value, rawHeight)
          keyboardVisibleSv.value = 1
          applyComposerLift(rawHeight)
        }
      }
      return
    }
    composerFocusedRef.current = false
    composerFocusedSv.value = 0
    if (!isBubbleEditing) {
      resetKeyboardTracking({ animated: false })
    }
  }, [
    applyComposerLift,
    bottomInsetRef,
    composerFocusedRef,
    composerFocusedSv,
    enableComposerKeyboardLift,
    isBubbleEditing,
    isNativeInputFocusedRef,
    jsFallbackActiveSv,
    keyboard.height,
    keyboard.state,
    keyboardMotionSv,
    keyboardVisibleSv,
    nativeKeyboardDirtySv,
    peakKeyboardHeightSv,
    resetKeyboardTracking,
    suppressShowUntilRef
  ])

  useKeyboardAppStateSync({
    onAppBackground: handleAppBackground,
    onAppActive: handleAppActive
  })
}
