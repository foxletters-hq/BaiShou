import {
  useCallback,
  useEffect,
  useMemo,
  useState,
  type MutableRefObject,
  type RefObject
} from 'react'
import { Keyboard, Platform, ScrollView } from 'react-native'
import {
  AgentGateReply,
  getModelContextWindow,
  resolveSessionContextUsage,
  type AgentGateRequest,
  type AgentStreamTimelineItem,
  type LastRoundUsageMessage
} from '@baishou/shared'
import {
  shouldShowProactiveOptions,
  type AgentGateReplyPayload,
  type ContextUsageRingProps,
  type InputBarRef
} from '@baishou/ui/native'
import { listPendingMobileAgentGate } from '../../../services/mobile-agent-gate.service'
import {
  isLocalCompanionAskRequestId,
  resolveCompanionAskDockRequest,
  waitForLiveMobileCompanionAskRequest
} from '../utils/running-companion-ask-request.util'

export function useAgentComposerExtras(deps: {
  displayMessages: LastRoundUsageMessage[]
  isBubbleEditing: boolean
  currentModelId: string | null
  customContextWindow?: number | null
  totalInputTokens: number
  totalOutputTokens: number
  totalCacheReadInputTokens: number
  totalCacheWriteInputTokens: number
  estimatedCost: number
  hasPricingTable?: boolean
  hasModelPrice?: boolean
  pricingLastUpdated: Date | null
  handleRefreshPricing: () => Promise<{ success: boolean; error?: string }>
  currentSessionId: string | null
  isStreaming: boolean
  pendingAgentGate: AgentGateRequest | null
  timeline: readonly AgentStreamTimelineItem[]
  replyAgentGate: (
    requestId: string,
    reply: AgentGateReply,
    extras?: Omit<AgentGateReplyPayload, 'requestId' | 'reply'>
  ) => Promise<void>
  gateInputFocusedRef: MutableRefObject<boolean>
  inputBarRef: RefObject<InputBarRef | null>
  flatListRef: RefObject<ScrollView | null>
  handleComposerFocus: () => void
  handleComposerBlur: () => void
  resetKeyboardInset: (options?: { immediate?: boolean }) => void
  beginFollowIfAtBottom: (listRef: RefObject<ScrollView | null>) => void
}) {
  const {
    displayMessages,
    isBubbleEditing,
    currentModelId,
    customContextWindow,
    totalInputTokens,
    totalOutputTokens,
    totalCacheReadInputTokens,
    totalCacheWriteInputTokens,
    estimatedCost,
    hasPricingTable,
    hasModelPrice,
    pricingLastUpdated,
    handleRefreshPricing,
    currentSessionId,
    isStreaming,
    pendingAgentGate,
    timeline,
    replyAgentGate,
    gateInputFocusedRef,
    inputBarRef,
    flatListRef,
    handleComposerFocus,
    handleComposerBlur,
    resetKeyboardInset,
    beginFollowIfAtBottom
  } = deps

  const [isGateInputFocused, setIsGateInputFocused] = useState(false)
  const [isGateKeyboardActive, setIsGateKeyboardActive] = useState(false)

  const contextUsage = useMemo<ContextUsageRingProps | null>(() => {
    if (isBubbleEditing) {
      return null
    }
    const resolved = resolveSessionContextUsage({
      messages: displayMessages,
      modelId: currentModelId,
      totals: {
        totalInputTokens,
        totalOutputTokens,
        totalCacheReadInputTokens,
        totalCacheWriteInputTokens,
        estimatedCost,
        hasPricingTable,
        hasModelPrice
      }
    })
    const contextWindow = getModelContextWindow(currentModelId, customContextWindow)
    return {
      lastRound: resolved.lastRound,
      contextWindow,
      occupancy: resolved.occupancy,
      cumulative: resolved.cumulative,
      pricingLastUpdated,
      onRefreshPricing: handleRefreshPricing
    }
  }, [
    displayMessages,
    isBubbleEditing,
    currentModelId,
    customContextWindow,
    totalInputTokens,
    totalOutputTokens,
    totalCacheReadInputTokens,
    totalCacheWriteInputTokens,
    estimatedCost,
    hasPricingTable,
    hasModelPrice,
    pricingLastUpdated,
    handleRefreshPricing
  ])

  let latestCompanionAskItem: Extract<AgentStreamTimelineItem, { kind: 'tool' }> | null = null
  for (let idx = timeline.length - 1; idx >= 0; idx--) {
    const item = timeline[idx]
    if (item?.kind === 'tool' && item.name === 'companion_ask') {
      latestCompanionAskItem = item
      break
    }
  }
  const companionAskSig = latestCompanionAskItem
    ? `${latestCompanionAskItem.callId}:${latestCompanionAskItem.status}:${typeof latestCompanionAskItem.arguments === 'string' ? latestCompanionAskItem.arguments : JSON.stringify(latestCompanionAskItem.arguments ?? null)}`
    : ''

  const inlineAskRequest = useMemo(
    () =>
      resolveCompanionAskDockRequest({
        pendingGate:
          pendingAgentGate && shouldShowProactiveOptions(pendingAgentGate)
            ? pendingAgentGate
            : null,
        sessionId: currentSessionId ?? undefined,
        timeline: latestCompanionAskItem ? [latestCompanionAskItem] : [],
        isStreaming
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [pendingAgentGate, currentSessionId, companionAskSig, isStreaming]
  )

  const modalGateRequest = useMemo(
    () =>
      pendingAgentGate && shouldShowProactiveOptions(pendingAgentGate) ? null : pendingAgentGate,
    [pendingAgentGate]
  )

  const handleGateInputFocusChange = useCallback(
    (focused: boolean) => {
      gateInputFocusedRef.current = focused
      setIsGateInputFocused(focused)
      if (focused) {
        setIsGateKeyboardActive(true)
        inputBarRef.current?.closePlusPanelImmediate?.()
        handleComposerFocus()
        requestAnimationFrame(() => beginFollowIfAtBottom(flatListRef))
        return
      }
      setIsGateKeyboardActive(false)
      if (!inputBarRef.current?.isFocused?.()) {
        handleComposerBlur()
      }
    },
    [
      beginFollowIfAtBottom,
      flatListRef,
      gateInputFocusedRef,
      handleComposerBlur,
      handleComposerFocus,
      inputBarRef
    ]
  )

  useEffect(() => {
    const showEvent = Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow'
    const hideEvent = Platform.OS === 'ios' ? 'keyboardWillHide' : 'keyboardDidHide'
    const showSub = Keyboard.addListener(showEvent, () => {
      if (gateInputFocusedRef.current) {
        setIsGateKeyboardActive(true)
      }
    })
    const hideSub = Keyboard.addListener(hideEvent, () => {
      setIsGateKeyboardActive(false)
    })
    return () => {
      showSub.remove()
      hideSub.remove()
    }
  }, [gateInputFocusedRef])

  useEffect(() => {
    if (inlineAskRequest || !gateInputFocusedRef.current) return
    gateInputFocusedRef.current = false
    setIsGateInputFocused(false)
    setIsGateKeyboardActive(false)
    if (!inputBarRef.current?.isFocused?.()) {
      resetKeyboardInset()
      Keyboard.dismiss()
    }
  }, [gateInputFocusedRef, inlineAskRequest, inputBarRef, resetKeyboardInset])

  const handleReplyInlineAsk = useCallback(
    async (
      requestId: string,
      reply: AgentGateReply,
      extras?: Omit<AgentGateReplyPayload, 'requestId' | 'reply'>
    ) => {
      let targetId = requestId
      if (isLocalCompanionAskRequestId(requestId) && currentSessionId) {
        const live = await waitForLiveMobileCompanionAskRequest({
          sessionId: currentSessionId,
          listPending: (sid) => listPendingMobileAgentGate(sid)
        })
        if (!live) return
        targetId = live.id
      }
      await replyAgentGate(targetId, reply, extras)
    },
    [currentSessionId, replyAgentGate]
  )

  const hideComposerForGateInput = Boolean(
    inlineAskRequest && isGateInputFocused && isGateKeyboardActive
  )

  return {
    contextUsage,
    inlineAskRequest,
    modalGateRequest,
    handleReplyInlineAsk,
    hideComposerForGateInput,
    handleGateInputFocusChange
  }
}
