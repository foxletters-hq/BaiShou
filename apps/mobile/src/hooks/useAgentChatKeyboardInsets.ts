import { useCallback, useEffect, useRef, useState } from 'react'
import { Keyboard, Platform } from 'react-native'
import { sharedTokens } from '@baishou/ui/theme/tokens'
import {
  cancelAnimation,
  runOnJS,
  useAnimatedKeyboard,
  useAnimatedReaction,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
  Easing
} from 'react-native-reanimated'
import {
  BLUR_DISMISS_ANIM_MS,
  BUBBLE_EDIT_DOCK_GAP,
  BUBBLE_EDIT_KEYBOARD_BUFFER,
  COMPOSER_LIST_GAP,
  NATIVE_CLOSE_ANIM_MS,
  POST_SEND_SUPPRESS_MS,
  SCROLL_BUTTON_DOCK_GAP,
  computeComposerInset,
  evaluateNativeKeyboardFrame,
  readKeyboardHeightFromMetrics,
  type UseAgentChatKeyboardInsetsParams
} from './agent-chat-keyboard-insets.helpers'
import {
  useAgentChatKeyboardEvents,
  type ResetKeyboardTrackingOptions
} from './agent-chat-keyboard-insets.events'
import { useAgentChatKeyboardFocusHandlers } from './agent-chat-keyboard-insets.focus'

export function useAgentChatKeyboardInsets({
  tabBarHeight,
  bottomInset = 0,
  inputDockHeight,
  isBubbleEditing,
  enableComposerKeyboardLift = true,
  listViewportHeight = 0,
  canLiftListContent = false,
  isNativeInputFocused,
  onKeyboardShow
}: UseAgentChatKeyboardInsetsParams) {
  const onKeyboardShowRef = useRef(onKeyboardShow)
  onKeyboardShowRef.current = onKeyboardShow
  const isNativeInputFocusedRef = useRef(isNativeInputFocused)
  isNativeInputFocusedRef.current = isNativeInputFocused
  const tabBarHeightRef = useRef(tabBarHeight)
  tabBarHeightRef.current = tabBarHeight
  const bottomInsetRef = useRef(bottomInset)
  bottomInsetRef.current = bottomInset
  const enableComposerKeyboardLiftRef = useRef(enableComposerKeyboardLift)
  enableComposerKeyboardLiftRef.current = enableComposerKeyboardLift
  const isBubbleEditingRef = useRef(isBubbleEditing)
  isBubbleEditingRef.current = isBubbleEditing
  const keyboard = useAnimatedKeyboard()
  /** 仅用于气泡编辑滚动定位；不在键盘动画每帧更新，避免 FlatList 卡顿 */
  const [keyboardInset, setKeyboardInset] = useState(0)
  const isMountedRef = useRef(false)
  const latestRawKeyboardHeightRef = useRef(0)
  const composerFocusedRef = useRef(false)
  const composerFocusedSv = useSharedValue(0)
  const liftEnabled = useSharedValue(enableComposerKeyboardLift && !isBubbleEditing ? 1 : 0)
  const tabBarHeightSv = useSharedValue(tabBarHeight)
  /** 仅键盘真实显示时为 1；避免侧边栏关闭后 useAnimatedKeyboard 残留高度误抬输入栏 */
  const keyboardVisibleSv = useSharedValue(0)
  /** 键盘动画运动方向：1 升起、-1 收起、0 静止 */
  const keyboardMotionSv = useSharedValue(0)
  /** 记录本轮键盘展开峰值高度，识别 Android 收起动画末帧丢帧导致的半截卡滞 */
  const peakKeyboardHeightSv = useSharedValue(0)
  /** 记录 JS Keyboard 事件上报的兜底高度，与 useAnimatedReaction 统一驱动 composerBottom */
  const fallbackKeyboardHeightSv = useSharedValue(0)
  /** 1 表示本轮由 JS keyboardDidShow 确认键盘展开，原生动画尚未追平正高度 */
  const jsFallbackActiveSv = useSharedValue(0)
  /** 1 表示切后台/外部 Activity 返回后原生 Keyboard.java 高度可能滞留旧值 */
  const nativeKeyboardDirtySv = useSharedValue(0)
  /** 1 表示当前已有平滑贴底的 withTiming(0) 动画在 UI 线程运行，避免被外围副作用打断拍回 0 */
  const closingAnimActiveSv = useSharedValue(0)
  /** 仅在原生 keyboard.height/state 实际变化时更新，避免非键盘依赖变更污染前帧状态 */
  const lastNativeHeightSv = useSharedValue<number | null>(null)
  const lastNativeStateSv = useSharedValue<number | null>(null)
  /** 主动发送/弹层收起键盘后的短暂抑制窗口，拦截滞后到达的 keyboardDidShow */
  const suppressShowUntilRef = useRef(0)
  const isBubbleEditingSv = useSharedValue(isBubbleEditing ? 1 : 0)
  const inputDockHeightSv = useSharedValue(inputDockHeight)
  const listViewportHeightSv = useSharedValue(listViewportHeight)
  const listContentHeightSv = useSharedValue(0)
  const canLiftListContentSv = useSharedValue(canLiftListContent ? 1 : 0)
  const composerBottom = useSharedValue(0)
  const plusPanelLiftSv = useSharedValue(0)
  const listSpacerHeight = useSharedValue(inputDockHeight + COMPOSER_LIST_GAP)

  const syncKeyboardInset = useCallback(
    (rawHeight: number) => {
      latestRawKeyboardHeightRef.current = rawHeight
      if (!isMountedRef.current || isBubbleEditingSv.value !== 1) return
      const next = computeComposerInset(rawHeight, tabBarHeightRef.current)
      setKeyboardInset((prev) => (prev === next ? prev : next))
    },
    [isBubbleEditingSv]
  )

  const syncListContentHeight = useCallback(
    (height: number) => {
      if (height > 0) listContentHeightSv.value = height
    },
    [listContentHeightSv]
  )

  /** UI 线程直写输入栏高度，避免展开 `+` 面板或换行动画每帧触发顶层 React 重渲染 */
  const syncInputDockHeight = useCallback(
    (height: number) => {
      if (height <= 0) return
      inputDockHeightSv.value = height
      if (isBubbleEditingSv.value === 1) {
        cancelAnimation(listSpacerHeight)
        listSpacerHeight.value = withTiming(
          height + BUBBLE_EDIT_KEYBOARD_BUFFER + BUBBLE_EDIT_DOCK_GAP,
          { duration: sharedTokens.animation.swift, easing: Easing.out(Easing.cubic) }
        )
      }
    },
    [inputDockHeightSv, isBubbleEditingSv, listSpacerHeight]
  )

  const applyListSpacerForBubbleEdit = useCallback(
    (rawHeight: number, durationMs = 250) => {
      const target =
        computeComposerInset(rawHeight, tabBarHeightRef.current) + BUBBLE_EDIT_KEYBOARD_BUFFER + 16
      cancelAnimation(listSpacerHeight)
      listSpacerHeight.value =
        durationMs > 0
          ? withTiming(target, { duration: durationMs, easing: Easing.out(Easing.cubic) })
          : target
    },
    [listSpacerHeight]
  )

  const resetListSpacerForBubbleEdit = useCallback(
    (durationMs = 250) => {
      const target = inputDockHeightSv.value + BUBBLE_EDIT_KEYBOARD_BUFFER + BUBBLE_EDIT_DOCK_GAP
      cancelAnimation(listSpacerHeight)
      listSpacerHeight.value =
        durationMs > 0
          ? withTiming(target, { duration: durationMs, easing: Easing.out(Easing.cubic) })
          : target
    },
    [listSpacerHeight, inputDockHeightSv]
  )

  const applyComposerLift = useCallback(
    (rawHeight: number) => {
      const nextBottom = computeComposerInset(rawHeight, tabBarHeightRef.current)
      closingAnimActiveSv.value = 0
      fallbackKeyboardHeightSv.value = rawHeight
      if (composerBottom.value !== nextBottom) {
        cancelAnimation(composerBottom)
        composerBottom.value = nextBottom
      }
    },
    [closingAnimActiveSv, composerBottom, fallbackKeyboardHeightSv]
  )

  const clearComposerLift = useCallback(
    (options?: { animated?: boolean; durationMs?: number; preserveRunningAnim?: boolean }) => {
      const animated = options?.animated ?? false
      const durationMs = options?.durationMs ?? BLUR_DISMISS_ANIM_MS
      const preserveRunningAnim = options?.preserveRunningAnim ?? false
      if (fallbackKeyboardHeightSv.value !== 0) fallbackKeyboardHeightSv.value = 0
      if (jsFallbackActiveSv.value !== 0) jsFallbackActiveSv.value = 0
      if (preserveRunningAnim && closingAnimActiveSv.value === 1 && liftEnabled.value === 1) {
        return
      }
      if (animated && composerBottom.value > 0 && liftEnabled.value === 1) {
        closingAnimActiveSv.value = 1
        composerBottom.value = withTiming(
          0,
          { duration: durationMs, easing: Easing.out(Easing.cubic) },
          (finished) => {
            'worklet'
            if (finished) {
              closingAnimActiveSv.value = 0
            }
          }
        )
        return
      }
      if (closingAnimActiveSv.value !== 0) closingAnimActiveSv.value = 0
      if (composerBottom.value !== 0) {
        cancelAnimation(composerBottom)
        composerBottom.value = 0
      }
    },
    [closingAnimActiveSv, composerBottom, fallbackKeyboardHeightSv, jsFallbackActiveSv, liftEnabled]
  )

  const resetKeyboardTracking = useCallback(
    (options?: ResetKeyboardTrackingOptions) => {
      if (keyboardVisibleSv.value !== 0) keyboardVisibleSv.value = 0
      if (keyboardMotionSv.value !== 0) keyboardMotionSv.value = 0
      if (peakKeyboardHeightSv.value !== 0) peakKeyboardHeightSv.value = 0
      clearComposerLift(options)
      syncKeyboardInset(0)
    },
    [
      clearComposerLift,
      syncKeyboardInset,
      keyboardVisibleSv,
      keyboardMotionSv,
      peakKeyboardHeightSv
    ]
  )

  const handleNativeKeyboardClosed = useCallback(() => syncKeyboardInset(0), [syncKeyboardInset])

  const resetKeyboardInset = useCallback(
    (options?: { immediate?: boolean }) => {
      composerFocusedRef.current = false
      composerFocusedSv.value = 0
      suppressShowUntilRef.current = Date.now() + POST_SEND_SUPPRESS_MS
      if (options?.immediate) {
        resetKeyboardTracking({ animated: false })
        return
      }
      resetKeyboardTracking({ animated: true, preserveRunningAnim: true })
    },
    [composerFocusedSv, resetKeyboardTracking]
  )

  useEffect(() => {
    tabBarHeightSv.value = tabBarHeight
    if (isBubbleEditingSv.value === 1 && latestRawKeyboardHeightRef.current > 0) {
      const next = computeComposerInset(latestRawKeyboardHeightRef.current, tabBarHeight)
      setKeyboardInset((prev) => (prev === next ? prev : next))
    }
  }, [tabBarHeight, tabBarHeightSv, isBubbleEditingSv])

  useEffect(() => {
    inputDockHeightSv.value = inputDockHeight
    listViewportHeightSv.value = listViewportHeight
    canLiftListContentSv.value = canLiftListContent ? 1 : 0
  }, [
    inputDockHeight,
    listViewportHeight,
    canLiftListContent,
    inputDockHeightSv,
    listViewportHeightSv,
    canLiftListContentSv
  ])

  useEffect(() => {
    const liftOn = enableComposerKeyboardLift && !isBubbleEditing
    liftEnabled.value = liftOn ? 1 : 0
    isBubbleEditingSv.value = isBubbleEditing ? 1 : 0

    if (isBubbleEditing) {
      const next = computeComposerInset(latestRawKeyboardHeightRef.current, tabBarHeightRef.current)
      setKeyboardInset((prev) => (prev === next ? prev : next))
    }

    if (!liftOn) {
      resetKeyboardTracking({ animated: false })
      return
    }

    const actuallyFocused =
      composerFocusedRef.current || Boolean(isNativeInputFocusedRef.current?.())
    const nativeOpen =
      nativeKeyboardDirtySv.value === 0 &&
      keyboard.height.value > 0 &&
      (keyboard.state.value === 1 || keyboard.state.value === 2)
    const jsConfirmedOpen = jsFallbackActiveSv.value === 1 && fallbackKeyboardHeightSv.value > 0
    const iosCleanOpen =
      Platform.OS === 'ios' && nativeKeyboardDirtySv.value === 0 && Keyboard.isVisible?.() === true
    const keyboardVisible =
      actuallyFocused &&
      Date.now() >= suppressShowUntilRef.current &&
      (nativeOpen || jsConfirmedOpen || iosCleanOpen)
    const nativeSettledOpen = nativeOpen && keyboard.state.value === 2
    const rawHeight = keyboardVisible
      ? (nativeSettledOpen ? keyboard.height.value : 0) ||
        readKeyboardHeightFromMetrics(bottomInsetRef.current) ||
        fallbackKeyboardHeightSv.value ||
        (nativeOpen ? keyboard.height.value : 0)
      : 0
    if (keyboardVisible && rawHeight > 0) {
      if (!composerFocusedRef.current) {
        composerFocusedRef.current = true
        composerFocusedSv.value = 1
      }
      if (!nativeOpen && jsConfirmedOpen) {
        jsFallbackActiveSv.value = 1
        keyboardMotionSv.value = 1
      }
      fallbackKeyboardHeightSv.value = rawHeight
      peakKeyboardHeightSv.value = Math.max(peakKeyboardHeightSv.value, rawHeight)
      keyboardVisibleSv.value = 1
      syncKeyboardInset(rawHeight)
      if (!(nativeOpen && keyboard.state.value === 1)) {
        applyComposerLift(rawHeight)
      }
    } else {
      resetKeyboardTracking({ animated: false })
    }
  }, [
    enableComposerKeyboardLift,
    isBubbleEditing,
    liftEnabled,
    composerFocusedSv,
    keyboard.height,
    keyboard.state,
    keyboardVisibleSv,
    keyboardMotionSv,
    peakKeyboardHeightSv,
    fallbackKeyboardHeightSv,
    jsFallbackActiveSv,
    nativeKeyboardDirtySv,
    isBubbleEditingSv,
    resetKeyboardTracking,
    applyComposerLift,
    syncKeyboardInset
  ])

  useAnimatedReaction(
    () => ({
      height: keyboard.height.value,
      state: keyboard.state.value,
      lift: liftEnabled.value,
      focused: composerFocusedSv.value,
      kbVisible: keyboardVisibleSv.value,
      fallbackHeight: fallbackKeyboardHeightSv.value,
      jsFallbackActive: jsFallbackActiveSv.value,
      nativeDirty: nativeKeyboardDirtySv.value,
      tabBarHeight: tabBarHeightSv.value
    }),
    (curr) => {
      const prevNativeHeight = lastNativeHeightSv.value
      const prevNativeState = lastNativeStateSv.value
      const nativeChanged =
        prevNativeHeight === null ||
        prevNativeState === null ||
        curr.height !== prevNativeHeight ||
        curr.state !== prevNativeState

      const decision = evaluateNativeKeyboardFrame({
        height: curr.height,
        state: curr.state,
        prevHeight: prevNativeHeight,
        prevState: prevNativeState,
        nativeChanged,
        lift: curr.lift,
        focused: curr.focused,
        kbVisible: curr.kbVisible,
        motion: keyboardMotionSv.value,
        peak: peakKeyboardHeightSv.value,
        fallbackHeight: curr.fallbackHeight,
        jsFallbackActive: curr.jsFallbackActive,
        nativeDirty: curr.nativeDirty,
        bottom: composerBottom.value,
        tabBarHeight: curr.tabBarHeight
      })

      if (nativeChanged) {
        lastNativeHeightSv.value = curr.height
        lastNativeStateSv.value = curr.state
      }

      const wasOpen = curr.kbVisible === 1 || composerBottom.value > 0
      if (keyboardVisibleSv.value !== decision.kbVisible) {
        keyboardVisibleSv.value = decision.kbVisible
      }
      if (keyboardMotionSv.value !== decision.motion) {
        keyboardMotionSv.value = decision.motion
      }
      if (peakKeyboardHeightSv.value !== decision.peak) {
        peakKeyboardHeightSv.value = decision.peak
      }
      if (fallbackKeyboardHeightSv.value !== decision.fallbackHeight) {
        fallbackKeyboardHeightSv.value = decision.fallbackHeight
      }
      if (jsFallbackActiveSv.value !== decision.jsFallbackActive) {
        jsFallbackActiveSv.value = decision.jsFallbackActive
      }
      if (nativeKeyboardDirtySv.value !== decision.nativeDirty) {
        nativeKeyboardDirtySv.value = decision.nativeDirty
      }

      if (decision.kind === 'reset-immediate') {
        if (curr.lift === 0 || closingAnimActiveSv.value === 0) {
          closingAnimActiveSv.value = 0
          if (composerBottom.value !== 0) {
            cancelAnimation(composerBottom)
            composerBottom.value = 0
          }
        }
        return
      }

      if (decision.kind === 'native-closed') {
        if (composerBottom.value !== 0 && closingAnimActiveSv.value === 0) {
          closingAnimActiveSv.value = 1
          composerBottom.value = withTiming(
            0,
            { duration: NATIVE_CLOSE_ANIM_MS, easing: Easing.out(Easing.cubic) },
            (finished) => {
              'worklet'
              if (finished) {
                closingAnimActiveSv.value = 0
              }
            }
          )
        }
        if (wasOpen) {
          runOnJS(handleNativeKeyboardClosed)()
        }
        return
      }

      closingAnimActiveSv.value = 0
      if (composerBottom.value !== decision.targetBottom) {
        cancelAnimation(composerBottom)
        composerBottom.value = decision.targetBottom
      }
    },
    [handleNativeKeyboardClosed]
  )

  useEffect(() => {
    if (!isBubbleEditing) return
    cancelAnimation(listSpacerHeight)
    listSpacerHeight.value = withTiming(
      inputDockHeightSv.value + BUBBLE_EDIT_KEYBOARD_BUFFER + BUBBLE_EDIT_DOCK_GAP,
      { duration: sharedTokens.animation.swift, easing: Easing.out(Easing.cubic) }
    )
  }, [isBubbleEditing, inputDockHeightSv, listSpacerHeight])

  useAgentChatKeyboardEvents({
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
  })

  const inputDockAnimatedStyle = useAnimatedStyle(() => ({
    transform: [{ translateY: -composerBottom.value }]
  }))
  const scrollButtonAnimatedStyle = useAnimatedStyle(() => {
    const effectiveLift = Math.max(composerBottom.value, plusPanelLiftSv.value)
    return {
      transform: [
        { translateY: -(effectiveLift + inputDockHeightSv.value + SCROLL_BUTTON_DOCK_GAP) }
      ]
    }
  })
  const listSpacerAnimatedStyle = useAnimatedStyle(() => {
    if (isBubbleEditingSv.value === 1) return { height: listSpacerHeight.value }
    return { height: inputDockHeightSv.value + COMPOSER_LIST_GAP }
  })
  const listKeyboardAnimatedStyle = useAnimatedStyle(() => {
    const effectiveLift = Math.max(composerBottom.value, plusPanelLiftSv.value)
    if (isBubbleEditingSv.value === 1 || canLiftListContentSv.value === 0 || effectiveLift <= 0) {
      return { transform: [{ translateY: 0 }] }
    }
    const vh = listViewportHeightSv.value
    const ch = listContentHeightSv.value
    if (vh <= 0 || ch <= 0) return { transform: [{ translateY: -effectiveLift }] }
    const gapAboveDock = Math.max(0, vh - ch)
    const liftOffset = Math.max(0, effectiveLift - gapAboveDock)
    return { transform: [{ translateY: -liftOffset }] }
  })

  const { handleComposerFocus, handleComposerBlur } = useAgentChatKeyboardFocusHandlers({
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
  })

  useEffect(() => {
    isMountedRef.current = true
    return () => {
      isMountedRef.current = false
      cancelAnimation(listSpacerHeight)
      cancelAnimation(composerBottom)
    }
  }, [listSpacerHeight, composerBottom])

  return {
    keyboardInset,
    plusPanelLiftSv,
    inputDockAnimatedStyle,
    scrollButtonAnimatedStyle,
    listSpacerAnimatedStyle,
    listKeyboardAnimatedStyle,
    syncListContentHeight,
    syncInputDockHeight,
    handleComposerFocus,
    handleComposerBlur,
    resetKeyboardInset
  }
}
