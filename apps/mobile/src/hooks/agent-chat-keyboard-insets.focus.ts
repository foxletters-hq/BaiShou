import { useCallback, type MutableRefObject } from 'react'
import { Keyboard, Platform } from 'react-native'
import type { SharedValue } from 'react-native-reanimated'
import { readKeyboardHeightFromMetrics } from './agent-chat-keyboard-insets.helpers'
import type { ResetKeyboardTrackingOptions } from './agent-chat-keyboard-insets.events'

export interface UseAgentChatKeyboardFocusHandlersParams {
  composerFocusedRef: MutableRefObject<boolean>
  composerFocusedSv: SharedValue<number>
  closingAnimActiveSv: SharedValue<number>
  suppressShowUntilRef: MutableRefObject<number>
  enableComposerKeyboardLiftRef: MutableRefObject<boolean>
  isBubbleEditingRef: MutableRefObject<boolean>
  bottomInsetRef: MutableRefObject<number>
  isBubbleEditingSv: SharedValue<number>
  nativeKeyboardDirtySv: SharedValue<number>
  keyboard: { height: SharedValue<number>; state: SharedValue<number> }
  keyboardMotionSv: SharedValue<number>
  jsFallbackActiveSv: SharedValue<number>
  fallbackKeyboardHeightSv: SharedValue<number>
  peakKeyboardHeightSv: SharedValue<number>
  keyboardVisibleSv: SharedValue<number>
  onKeyboardShowRef: MutableRefObject<(() => void) | undefined>
  applyComposerLift: (rawHeight: number) => void
  resetKeyboardTracking: (options?: ResetKeyboardTrackingOptions) => void
}

export function useAgentChatKeyboardFocusHandlers({
  composerFocusedRef,
  composerFocusedSv,
  closingAnimActiveSv,
  suppressShowUntilRef,
  enableComposerKeyboardLiftRef,
  isBubbleEditingRef,
  bottomInsetRef,
  isBubbleEditingSv,
  nativeKeyboardDirtySv,
  keyboard,
  keyboardMotionSv,
  jsFallbackActiveSv,
  fallbackKeyboardHeightSv,
  peakKeyboardHeightSv,
  keyboardVisibleSv,
  onKeyboardShowRef,
  applyComposerLift,
  resetKeyboardTracking
}: UseAgentChatKeyboardFocusHandlersParams) {
  const handleComposerFocus = useCallback(() => {
    composerFocusedRef.current = true
    composerFocusedSv.value = 1
    closingAnimActiveSv.value = 0
    suppressShowUntilRef.current = 0
    if (!enableComposerKeyboardLiftRef.current || isBubbleEditingRef.current) return
    // 跨后台/外部页面返回后原生缓存可能滞留旧高度，等本轮真实 keyboardDidShow 或原生升起帧再抬升
    if (nativeKeyboardDirtySv.value === 1) return
    if (Keyboard.isVisible?.() !== true) return
    // Android 键盘正在收起动画（state=3）时，Keyboard.isVisible() 尚未清零；切勿用陈旧 metrics 抢跑抬升后再被下一 CLOSING 帧拍底
    if (Platform.OS === 'android' && keyboard.state.value === 3) return
    // 原生 Reanimated 已干净稳定在 OPEN(2) 且有正高度时，以实时高度为准；
    // Android Keyboard.metrics() 在键盘展开后不会随联想栏/面板增高而刷新，禁止用旧值反盖导致输入栏下沉。
    const nativeSettledOpen = keyboard.state.value === 2 && keyboard.height.value > 0
    const rawHeight = nativeSettledOpen
      ? keyboard.height.value
      : readKeyboardHeightFromMetrics(bottomInsetRef.current) || keyboard.height.value
    if (rawHeight > 0) {
      const nativeActivelyOpening =
        Platform.OS === 'android' && keyboard.state.value === 1 && keyboard.height.value > 0
      if (!nativeActivelyOpening && (keyboard.height.value <= 0 || keyboard.state.value === 4)) {
        keyboardMotionSv.value = 1
        jsFallbackActiveSv.value = 1
      }
      fallbackKeyboardHeightSv.value = rawHeight
      if (keyboard.height.value > peakKeyboardHeightSv.value) {
        peakKeyboardHeightSv.value = keyboard.height.value
      }
      keyboardVisibleSv.value = 1
      // 若 Android WindowInsetsAnimationCompat 已在流畅爬坡，禁止用 metrics 瞬跳满高再被下一帧拉回底部
      if (!nativeActivelyOpening) {
        applyComposerLift(rawHeight)
      }
      onKeyboardShowRef.current?.()
    }
  }, [
    applyComposerLift,
    bottomInsetRef,
    closingAnimActiveSv,
    composerFocusedRef,
    composerFocusedSv,
    enableComposerKeyboardLiftRef,
    fallbackKeyboardHeightSv,
    isBubbleEditingRef,
    jsFallbackActiveSv,
    keyboard.height,
    keyboard.state,
    keyboardMotionSv,
    keyboardVisibleSv,
    nativeKeyboardDirtySv,
    onKeyboardShowRef,
    peakKeyboardHeightSv,
    suppressShowUntilRef
  ])

  const handleComposerBlur = useCallback(() => {
    composerFocusedRef.current = false
    composerFocusedSv.value = 0
    if (!isBubbleEditingSv.value) {
      resetKeyboardTracking({ animated: true, preserveRunningAnim: true })
    }
  }, [composerFocusedRef, composerFocusedSv, isBubbleEditingSv, resetKeyboardTracking])

  return { handleComposerFocus, handleComposerBlur }
}
