import { useState, useRef, useCallback, useEffect } from 'react'
import {
  AgentGateReply,
  type AgentGateQuestionAnswer,
  type AgentStreamTimelineItem,
  type StreamingTextDisplayBuffer
} from '@baishou/shared'
import {
  selectActivePendingForSession,
  useAgentGateInboxStore,
  useAgentStore
} from '@baishou/store'
import { useTranslation } from 'react-i18next'
import { useNativeToast } from '@baishou/ui/native'

import { useBaishou } from '../providers/BaishouProvider'
import { subscribeMobileCompressionEvents } from '../services/mobile-compression-event.service'
import { hydrateMobileAgentGateInbox } from '../services/mobile-agent-gate.service'
import { setMobileAgentGateFocusedSessionId } from '../services/mobile-agent-gate-notifications'
import { isMobileSessionActivelyStreaming } from './useAgentSession.helpers'
import { useAgentStreamBridge } from './useAgentStream-bridge'
import { createMobileDirectDisplayBuffer } from './useAgentStream-buffers'
import { useAgentStreamFinish } from './useAgentStream-finish'
import { useAgentStreamChat } from './useAgentStream-chat'
import { useAgentStreamActions } from './useAgentStream-actions'
import {
  EMPTY_TOKEN_USAGE,
  type AgentStreamRefs,
  type PendingEmoji,
  type RefreshSessionMessagesFn,
  type TokenUsage,
  type ToolCallInfo
} from './useAgentStream-types'
import { applyTokenUsage } from './useAgentStream.util'

export type { PendingEmoji }

const EMPTY_STREAM_TIMELINE: AgentStreamTimelineItem[] = []
const EMPTY_COMPLETED_TOOLS: ToolCallInfo[] = []
const EMPTY_PENDING_EMOJIS: PendingEmoji[] = []

export interface AgentStreamSessionCacheCallbacks {
  invalidateSessionMessages?: (sessionId: string) => void
  patchCachedMessageContent?: (sessionId: string, messageId: string, newContent: string) => boolean
}

export interface AgentStreamUiOptions {
  /** 伙伴页是否处于聚焦态；切去其他 Tab 时暂停高频 UI 刷新并保留后台流式收流 */
  isScreenFocused?: boolean
}

export function useAgentStream(
  currentSessionId: string | null,
  currentProviderId: string | null,
  currentModelId: string | null,
  currentAssistant: { id?: string; name?: string } | null,
  onSessionCreated?: (sessionId: string) => void,
  onSessionListRefresh?: () => void,
  searchMode?: boolean,
  refreshSessionMessages?: RefreshSessionMessagesFn,
  bumpReloadEpoch?: () => void,
  onModelRequired?: () => void,
  sessionCacheCallbacks?: AgentStreamSessionCacheCallbacks,
  uiOptions?: AgentStreamUiOptions
) {
  const isScreenFocused = uiOptions?.isScreenFocused ?? true
  const onInvalidateSessionMessages = sessionCacheCallbacks?.invalidateSessionMessages
  const onPatchCachedMessage = sessionCacheCallbacks?.patchCachedMessageContent
  const { services, vaultSwitching, agentGate } = useBaishou()
  const { t } = useTranslation()
  const toast = useNativeToast()
  const releaseRetryActionRef = useRef<() => void>(() => {})
  const releaseRetryAction = useCallback(() => {
    releaseRetryActionRef.current()
  }, [])

  const [isStreaming, setIsStreaming] = useState(false)
  const [streamingSessionId, setStreamingSessionIdState] = useState<string | null>(null)
  const [streamingText, setStreamingText] = useState('')
  const [streamingReasoning, setStreamingReasoning] = useState('')
  const [tokenUsage, setTokenUsage] = useState<TokenUsage>(EMPTY_TOKEN_USAGE)
  const [activeTool, setActiveTool] = useState<ToolCallInfo | null>(null)
  const [completedTools, setCompletedTools] = useState<ToolCallInfo[]>([])
  const [timeline, setTimeline] = useState<AgentStreamTimelineItem[]>([])
  const [queuedStreamStickers, setPendingEmojis] = useState<PendingEmoji[]>([])
  const [streamErrorState, setStreamErrorState] = useState<{
    sessionId: string | null
    message: string | null
  }>({ sessionId: null, message: null })
  const [isCompressing, setIsCompressing] = useState(false)
  const [compressingSessionId, setCompressingSessionIdState] = useState<string | null>(null)
  const [compressionPhase, setCompressionPhase] = useState<'auto' | 'manual'>('auto')
  const [compressionText, setCompressionText] = useState('')
  const [compressionReasoning, setCompressionReasoning] = useState('')
  const [compressionTriggerMessageId, setCompressionTriggerMessageId] = useState<string | null>(
    null
  )
  const pendingAgentGate = useAgentGateInboxStore((state) =>
    selectActivePendingForSession(state, currentSessionId, 'companion')
  )
  const [isAgentGateReplying, setIsAgentGateReplying] = useState(false)

  const searchModeRef = useRef(searchMode)
  searchModeRef.current = searchMode
  const streamAbortRef = useRef<(() => void) | null>(null)
  const retryEpochRef = useRef(0)
  const activeToolRef = useRef<ToolCallInfo | null>(null)
  const currentSessionIdRef = useRef(currentSessionId)
  currentSessionIdRef.current = currentSessionId
  const streamingSessionIdRef = useRef<string | null>(null)
  const compressingSessionIdRef = useRef<string | null>(null)

  const setStreamingSessionId = useCallback((nextSessionId: string | null) => {
    streamingSessionIdRef.current = nextSessionId
    setStreamingSessionIdState(nextSessionId)
  }, [])

  const setCompressingSessionId = useCallback((nextSessionId: string | null) => {
    compressingSessionIdRef.current = nextSessionId
    setCompressingSessionIdState(nextSessionId)
  }, [])

  const setStreamError = useCallback((message: string | null) => {
    if (!message) {
      setStreamErrorState((prev) =>
        prev.message === null && prev.sessionId === null ? prev : { sessionId: null, message: null }
      )
      return
    }
    const targetSessionId = streamingSessionIdRef.current ?? currentSessionIdRef.current
    setStreamErrorState({ sessionId: targetSessionId, message })
  }, [])
  const streamingTextDisplayRef = useRef<StreamingTextDisplayBuffer | null>(null)
  const streamingReasoningDisplayRef = useRef<StreamingTextDisplayBuffer | null>(null)
  const timelineRef = useRef<AgentStreamTimelineItem[]>([])
  const compressionTextDisplayRef = useRef<StreamingTextDisplayBuffer | null>(null)
  const compressionReasoningDisplayRef = useRef<StreamingTextDisplayBuffer | null>(null)
  const streamFinalizeLockRef = useRef<string | null>(null)
  const finishStreamPassRef = useRef(0)
  const isStreamingRef = useRef(false)
  const isScreenFocusedRef = useRef(isScreenFocused)
  isScreenFocusedRef.current = isScreenFocused
  const isStreamBridgeActiveRef = useRef(false)
  const streamPresentationLingerRef = useRef(false)
  const reloadInFlightRef = useRef<Promise<boolean> | null>(null)
  const retryActionInFlightRef = useRef(false)
  const pendingRetryReleaseEpochRef = useRef<number | null>(null)
  const userStoppedStreamRef = useRef(false)
  const streamBridgeReleaseTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const streamPresentationLingerTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const streamBufferHoldTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const streamAttemptErrorRef = useRef<string | null>(null)
  const completedToolsCountRef = useRef(0)
  const finishStreamInFlightRef = useRef<Promise<void> | null>(null)

  const refs: AgentStreamRefs = {
    searchModeRef,
    streamAbortRef,
    retryEpochRef,
    activeToolRef,
    currentSessionIdRef,
    streamingSessionIdRef,
    compressingSessionIdRef,
    streamingTextDisplayRef,
    streamingReasoningDisplayRef,
    timelineRef,
    compressionTextDisplayRef,
    compressionReasoningDisplayRef,
    streamFinalizeLockRef,
    finishStreamPassRef,
    isStreamingRef,
    isScreenFocusedRef,
    isStreamBridgeActiveRef,
    streamPresentationLingerRef,
    reloadInFlightRef,
    retryActionInFlightRef,
    pendingRetryReleaseEpochRef,
    userStoppedStreamRef,
    streamBridgeReleaseTimerRef,
    streamPresentationLingerTimerRef,
    streamBufferHoldTimerRef,
    streamAttemptErrorRef,
    completedToolsCountRef,
    finishStreamInFlightRef
  }

  useEffect(() => {
    streamingTextDisplayRef.current = createMobileDirectDisplayBuffer(setStreamingText)
    streamingReasoningDisplayRef.current = createMobileDirectDisplayBuffer(setStreamingReasoning)
    compressionTextDisplayRef.current = createMobileDirectDisplayBuffer(setCompressionText)
    compressionReasoningDisplayRef.current =
      createMobileDirectDisplayBuffer(setCompressionReasoning)

    return () => {
      streamingTextDisplayRef.current?.reset()
      streamingReasoningDisplayRef.current?.reset()
      compressionTextDisplayRef.current?.reset()
      compressionReasoningDisplayRef.current?.reset()
    }
  }, [])

  useEffect(() => {
    isStreamingRef.current = isStreaming
  }, [isStreaming])

  useEffect(() => {
    completedToolsCountRef.current = completedTools.length
  }, [completedTools])

  const bridge = useAgentStreamBridge({
    refs,
    isScreenFocused,
    setIsStreaming,
    setStreamingSessionId,
    setIsCompressing,
    setCompressingSessionId,
    setCompressionText,
    setCompressionReasoning,
    setCompressionTriggerMessageId,
    setActiveTool,
    setCompletedTools,
    setPendingEmojis,
    setTimeline
  })

  const finish = useAgentStreamFinish({
    refs,
    refreshSessionMessages,
    onInvalidateSessionMessages,
    setTokenUsage,
    setIsStreaming,
    setStreamingSessionId,
    resetStreamingBuffers: bridge.resetStreamingBuffers,
    isActiveSession: bridge.isActiveSession,
    flushStreamingDisplayBuffers: bridge.flushStreamingDisplayBuffers,
    beginStreamBridgeHandoff: bridge.beginStreamBridgeHandoff,
    releaseRetryAction
  })

  const isStreamForCurrentSession = Boolean(
    currentSessionId && streamingSessionId === currentSessionId
  )
  const isCompressionForCurrentSession = Boolean(
    currentSessionId && compressingSessionId === currentSessionId
  )
  const visibleIsStreaming = isStreaming && isStreamForCurrentSession
  const visibleIsStreamBridgeActive = bridge.isStreamBridgeActive && isStreamForCurrentSession
  const visibleStreamPresentationLinger =
    bridge.streamPresentationLinger && isStreamForCurrentSession
  const visibleIsCompressing = isCompressing && isCompressionForCurrentSession
  const visibleStreamError =
    streamErrorState.message &&
    (!streamErrorState.sessionId || streamErrorState.sessionId === currentSessionId)
      ? streamErrorState.message
      : null

  const chat = useAgentStreamChat({
    refs,
    isStreaming: visibleIsStreaming,
    currentSessionId,
    currentProviderId,
    currentModelId,
    currentAssistant,
    onSessionCreated,
    onSessionListRefresh,
    setIsStreaming,
    setStreamingSessionId,
    setStreamError,
    setIsCompressing,
    setCompressingSessionId,
    setCompressionText,
    setCompressionReasoning,
    setCompressionTriggerMessageId,
    appendStreamingTextDelta: bridge.appendStreamingTextDelta,
    appendStreamingReasoningDelta: bridge.appendStreamingReasoningDelta,
    handleToolCallStart: bridge.handleToolCallStart,
    handleToolCallResult: bridge.handleToolCallResult,
    hasStreamOutput: bridge.hasStreamOutput,
    interruptActiveStream: bridge.interruptActiveStream,
    resetStreamingBuffers: bridge.resetStreamingBuffers,
    resetCompressionBuffers: bridge.resetCompressionBuffers,
    finishStream: finish.finishStream,
    releaseRetryAction,
    onModelRequired,
    onInvalidateSessionMessages
  })

  const actions = useAgentStreamActions({
    refs,
    currentSessionId,
    currentProviderId,
    currentModelId,
    bumpReloadEpoch,
    onModelRequired,
    onInvalidateSessionMessages,
    onPatchCachedMessage,
    setIsStreaming,
    setStreamingSessionId,
    setCompressingSessionId,
    resetStreamingBuffers: bridge.resetStreamingBuffers,
    setStreamError,
    setIsCompressing,
    setCompressionText,
    setCompressionReasoning,
    setCompressionTriggerMessageId,
    keepPartialOutputAfterUserStop: bridge.keepPartialOutputAfterUserStop,
    resetCompressionBuffers: bridge.resetCompressionBuffers,
    interruptActiveStream: bridge.interruptActiveStream,
    finishStream: finish.finishStream,
    reloadMessagesFromDb: finish.reloadMessagesFromDb,
    truncateSessionAndSyncUi: finish.truncateSessionAndSyncUi,
    streamFromExistingUserMessage: chat.streamFromExistingUserMessage
  })

  releaseRetryActionRef.current = actions.releaseRetryAction

  const syncTokenUsageFromSession = finish.syncTokenUsageFromSession
  const reloadMessagesFromDb = finish.reloadMessagesFromDb
  const resetCompressionBuffers = bridge.resetCompressionBuffers
  const appendCompressionReasoningDelta = bridge.appendCompressionReasoningDelta
  const appendCompressionTextDelta = bridge.appendCompressionTextDelta
  const flushCompressionDisplayBuffers = bridge.flushCompressionDisplayBuffers

  useEffect(() => {
    // 切换会话时同步全局 store.isLoading 与当前会话真实流式态，避免后台压缩污染其他会话的输入栏按钮
    const effectiveStreaming =
      visibleIsStreaming ||
      Boolean(currentSessionId && isMobileSessionActivelyStreaming(currentSessionId))
    const store = useAgentStore.getState()
    if (store.isLoading !== effectiveStreaming) {
      store.setLoading(effectiveStreaming)
    }
  }, [currentSessionId, visibleIsStreaming])

  useEffect(() => {
    if (!currentSessionId) {
      setTokenUsage((prev) => applyTokenUsage(prev, EMPTY_TOKEN_USAGE))
      return
    }
    if (!visibleIsStreaming) {
      void syncTokenUsageFromSession(currentSessionId)
    }
  }, [currentSessionId, visibleIsStreaming, syncTokenUsageFromSession])

  useEffect(() => {
    const clearCompressionUi = () => {
      resetCompressionBuffers()
      setCompressionText('')
      setCompressionReasoning('')
      setCompressionTriggerMessageId(null)
    }
    return subscribeMobileCompressionEvents((event) => {
      if (event.type === 'start') {
        if (
          event.sessionId !== currentSessionIdRef.current &&
          event.sessionId !== streamingSessionIdRef.current
        ) {
          return
        }
        resetCompressionBuffers()
        setCompressingSessionId(event.sessionId)
        setIsCompressing(true)
        setCompressionPhase(event.phase === 'manual' ? 'manual' : 'auto')
        setCompressionText('')
        setCompressionReasoning('')
        setCompressionTriggerMessageId(
          typeof event.triggerUserMessageId === 'string' ? event.triggerUserMessageId : null
        )
        return
      }

      if (event.type === 'reasoning-delta') {
        if (event.sessionId !== compressingSessionIdRef.current) return
        appendCompressionReasoningDelta(event.chunk ?? '')
        return
      }

      if (event.type === 'delta') {
        if (event.sessionId !== compressingSessionIdRef.current) return
        appendCompressionTextDelta(event.chunk ?? '')
        return
      }

      if (event.type === 'finish') {
        if (
          event.sessionId !== compressingSessionIdRef.current &&
          event.sessionId !== currentSessionIdRef.current
        ) {
          return
        }
        flushCompressionDisplayBuffers()
        setIsCompressing(false)
        setCompressingSessionId(null)
        if (!event.ok) {
          clearCompressionUi()
          return
        }

        const sessionId = event.sessionId
        onInvalidateSessionMessages?.(sessionId)

        if (isStreamingRef.current && streamingSessionIdRef.current === sessionId) {
          clearCompressionUi()
          return
        }

        void (async () => {
          if (services?.sessionManager) {
            const flushFn =
              typeof services.sessionManager.flushSessionToDiskIfDirty === 'function'
                ? services.sessionManager.flushSessionToDiskIfDirty.bind(services.sessionManager)
                : services.sessionManager.flushSessionToDisk.bind(services.sessionManager)
            void flushFn(sessionId).catch(() => undefined)
          }
          if (currentSessionIdRef.current === sessionId) {
            await reloadMessagesFromDb(sessionId, {
              preserveWindow: false,
              retryCount: 1,
              waitForLatestUsage: false
            })
          }
          clearCompressionUi()
        })()
      }
    })
  }, [
    appendCompressionReasoningDelta,
    appendCompressionTextDelta,
    flushCompressionDisplayBuffers,
    reloadMessagesFromDb,
    resetCompressionBuffers,
    setCompressingSessionId,
    services,
    onInvalidateSessionMessages
  ])

  useEffect(() => {
    setMobileAgentGateFocusedSessionId(currentSessionId)
    void hydrateMobileAgentGateInbox()
    return () => {
      if (currentSessionIdRef.current === currentSessionId) {
        setMobileAgentGateFocusedSessionId(null)
      }
    }
  }, [currentSessionId])

  useEffect(() => {
    if (activeTool?.name !== 'companion_ask' || pendingAgentGate) return
    void hydrateMobileAgentGateInbox()
    const timer = setInterval(() => {
      void hydrateMobileAgentGateInbox()
    }, 500)
    return () => clearInterval(timer)
  }, [activeTool?.name, pendingAgentGate])

  const replyAgentGate = useCallback(
    async (
      requestId: string,
      reply: AgentGateReply,
      extras?: {
        message?: string
        selectedOptionIds?: string[]
        questionAnswers?: AgentGateQuestionAnswer[]
      }
    ) => {
      if (!agentGate) {
        toast.showError(t('agent_gate.unavailable', '操作确认服务未就绪'))
        return
      }
      const existing = useAgentGateInboxStore
        .getState()
        .pending.find((item) => item.id === requestId)
      setIsAgentGateReplying(true)
      try {
        useAgentGateInboxStore.getState().removeReplied(requestId, {
          requestId,
          reply,
          message: extras?.message,
          selectedOptionIds: extras?.selectedOptionIds,
          questionAnswers: extras?.questionAnswers,
          resolvedAt: Date.now()
        })
        await agentGate.reply({ requestId, reply, ...extras })
      } catch (e) {
        if (existing) useAgentGateInboxStore.getState().upsertAsked(existing)
        const msg = e instanceof Error ? e.message : String(e)
        toast.showError(msg || t('agent_gate.reply_failed', '确认操作失败'))
        throw e
      } finally {
        setIsAgentGateReplying(false)
      }
    },
    [agentGate, toast, t]
  )

  useEffect(() => {
    if (!vaultSwitching) return
    bridge.interruptActiveStream()
  }, [vaultSwitching, bridge])

  const updateTokenUsage = useCallback((usage: Partial<TokenUsage>) => {
    setTokenUsage((prev) => applyTokenUsage(prev, { ...prev, ...usage }))
  }, [])

  return {
    isStreaming: visibleIsStreaming,
    isStreamBridgeActive: visibleIsStreamBridgeActive,
    streamPresentationLinger: visibleStreamPresentationLinger,
    isRetryActionBusy: actions.isRetryActionBusy,
    isCompressing: visibleIsCompressing,
    compressionPhase,
    compressionText: isCompressionForCurrentSession ? compressionText : '',
    compressionReasoning: isCompressionForCurrentSession ? compressionReasoning : '',
    compressionTriggerMessageId: isCompressionForCurrentSession
      ? compressionTriggerMessageId
      : null,
    streamError: visibleStreamError,
    streamingText: isStreamForCurrentSession ? streamingText : '',
    streamingReasoning: isStreamForCurrentSession ? streamingReasoning : '',
    timeline: isStreamForCurrentSession ? timeline : EMPTY_STREAM_TIMELINE,
    tokenUsage,
    activeTool: isStreamForCurrentSession ? activeTool : null,
    completedTools: isStreamForCurrentSession ? completedTools : EMPTY_COMPLETED_TOOLS,
    pendingEmojis: isStreamForCurrentSession ? queuedStreamStickers : EMPTY_PENDING_EMOJIS,
    pendingAgentGate,
    isAgentGateReplying,
    replyAgentGate,
    handleSend: chat.handleSend,
    steerPendingInput: chat.steerPendingInput,
    handleStop: actions.handleStop,
    handleRegenerate: actions.handleRegenerate,
    handleResend: actions.handleResend,
    handleEditMessage: actions.handleEditMessage,
    handleSaveAssistantEdit: actions.handleSaveAssistantEdit,
    handleDeleteMessage: actions.handleDeleteMessage,
    updateTokenUsage
  }
}
