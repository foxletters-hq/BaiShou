import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import {
  cancelAnimation,
  Easing,
  useAnimatedStyle,
  useSharedValue,
  withTiming
} from 'react-native-reanimated'
import {
  createInitialSessionSwitchRevealState,
  reducePendingSwitchFallback,
  reduceScrollSettleFallback,
  reduceSessionSwitchEffectStep,
  reduceSessionSwitchLayoutTransition,
  type RevealAnimationAction
} from './session-switch-reveal.state'

const LIST_FADE_OUT_MS = 85
const SESSION_REVEAL_FADE_MS = 140
const SESSION_REVEAL_EMPTY_FADE_MS = 100
const SESSION_REVEAL_SAFETY_FALLBACK_MS = 150
const PENDING_SWITCH_SAFETY_FALLBACK_MS = 900

/**
 * 切会话首帧防闪跳与居中流光加载提示状态机：
 * 1. LRU 缓存命中会话走即时展示路径（不强制 opacity=0、不弹流光与 2-RAF/140ms 遮罩）；
 * 2. 冷加载会话由父级 `useAgentChatScrollSessionEffects` 在 `jumpToBottomInstant` 后发回
 *    `scrollSettledSessionId` 信号触发揭露，彻底消除子先于父 `useEffect` 的淡入/滚底竞态；
 * 3. `isSessionLoading === true` 期间严格保持加载提示，不再有提前揭露空白屏的 600ms 定时器。
 */
export function useSessionSwitchReveal(params: {
  sessionId: string | null | undefined
  pendingSwitchSessionId?: string | null
  messagesCount: number
  isSessionLoading: boolean
  isStreaming: boolean
  isCachedSessionSwitch?: boolean
  scrollSettledSessionId?: string | null
}) {
  const {
    sessionId,
    pendingSwitchSessionId = null,
    messagesCount,
    isSessionLoading,
    isStreaming,
    isCachedSessionSwitch = false,
    scrollSettledSessionId = null
  } = params

  const normalizedSessionId = sessionId ?? null
  const revealOpacity = useSharedValue(1)
  const stateRef = useRef(createInitialSessionSwitchRevealState(normalizedSessionId))
  const [showLoadingHint, setShowLoadingHint] = useState(false)

  const applyAction = useRef((action: RevealAnimationAction) => {
    if (action.type === 'none') return
    cancelAnimation(revealOpacity)
    if (action.type === 'snap_visible') {
      revealOpacity.value = 1
      return
    }
    if (action.type === 'snap_hidden') {
      revealOpacity.value = 0
      return
    }
    if (action.type === 'fade_out') {
      revealOpacity.value = withTiming(0, {
        duration: LIST_FADE_OUT_MS,
        easing: Easing.out(Easing.quad)
      })
      return
    }
    revealOpacity.value = withTiming(1, {
      duration: action.duration === 'empty' ? SESSION_REVEAL_EMPTY_FADE_MS : SESSION_REVEAL_FADE_MS,
      easing: Easing.out(Easing.quad)
    })
  })
  applyAction.current = (action: RevealAnimationAction) => {
    if (action.type === 'none') return
    cancelAnimation(revealOpacity)
    if (action.type === 'snap_visible') {
      revealOpacity.value = 1
      return
    }
    if (action.type === 'snap_hidden') {
      revealOpacity.value = 0
      return
    }
    if (action.type === 'fade_out') {
      revealOpacity.value = withTiming(0, {
        duration: LIST_FADE_OUT_MS,
        easing: Easing.out(Easing.quad)
      })
      return
    }
    revealOpacity.value = withTiming(1, {
      duration: action.duration === 'empty' ? SESSION_REVEAL_EMPTY_FADE_MS : SESSION_REVEAL_FADE_MS,
      easing: Easing.out(Easing.quad)
    })
  }

  useLayoutEffect(() => {
    const next = reduceSessionSwitchLayoutTransition(stateRef.current, {
      sessionId: normalizedSessionId,
      messagesCount,
      isSessionLoading,
      isStreaming,
      isCachedSessionSwitch
    })
    stateRef.current = next.state
    applyAction.current(next.action)
    setShowLoadingHint(next.state.showLoadingHint)
  }, [
    normalizedSessionId,
    messagesCount,
    isSessionLoading,
    isStreaming,
    isCachedSessionSwitch,
    revealOpacity
  ])

  useEffect(() => {
    const step = reduceSessionSwitchEffectStep(stateRef.current, {
      sessionId: normalizedSessionId,
      pendingSwitchSessionId,
      messagesCount,
      isSessionLoading,
      isStreaming,
      isCachedSessionSwitch,
      scrollSettledSessionId
    })
    stateRef.current = step.state
    applyAction.current(step.action)
    setShowLoadingHint(step.state.showLoadingHint)

    if (step.needsPendingSwitchFallback) {
      const pendingTimer = setTimeout(() => {
        const recovered = reducePendingSwitchFallback(stateRef.current, isSessionLoading)
        stateRef.current = recovered.state
        applyAction.current(recovered.action)
        setShowLoadingHint(recovered.state.showLoadingHint)
      }, PENDING_SWITCH_SAFETY_FALLBACK_MS)
      return () => clearTimeout(pendingTimer)
    }

    if (step.needsScrollSettleFallback) {
      const safetyTimer = setTimeout(() => {
        const recovered = reduceScrollSettleFallback(stateRef.current, isSessionLoading)
        stateRef.current = recovered.state
        applyAction.current(recovered.action)
        setShowLoadingHint(recovered.state.showLoadingHint)
      }, SESSION_REVEAL_SAFETY_FALLBACK_MS)
      return () => clearTimeout(safetyTimer)
    }

    return undefined
  }, [
    normalizedSessionId,
    pendingSwitchSessionId,
    messagesCount,
    isSessionLoading,
    isStreaming,
    isCachedSessionSwitch,
    scrollSettledSessionId,
    revealOpacity
  ])

  const listRevealAnimatedStyle = useAnimatedStyle(() => ({
    opacity: revealOpacity.value
  }))

  return {
    listRevealAnimatedStyle,
    showLoadingHint
  }
}
