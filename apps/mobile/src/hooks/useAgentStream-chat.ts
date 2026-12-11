import { useCallback, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import { useNativeToast } from '@baishou/ui/native'
import { useAgentGateInboxStore, useAgentStore } from '@baishou/store'
import {
  abortAgentStreamSession,
  claimAgentStreamSession,
  clearPendingAgentStreamStop,
  getSharedSessionInbox,
  isAgentStreamSessionBusy,
  releaseAgentStreamSession
} from '@baishou/ai'
import { isConfiguredDialogueModelId, isConfiguredProviderId } from '@baishou/shared'

import { useBaishou } from '../providers/BaishouProvider'
import { generateMobileUserMessageId } from '../services/mobile-agent-message.service'
import {
  acquireAgentStreamKeepAlive,
  releaseAgentStreamKeepAlive
} from '../services/mobile-agent-keep-alive.service'
import { appendDiagnosticBreadcrumb } from '../services/mobile-diagnostic-log.service'
import { sessionFileWatcher } from '../services/session-file-watcher.service'
import { useInvokeAgentStreamChat } from './useAgentStream-invoke'
import {
  createMobileSessionRecord,
  persistAndBuildMobileUserMessage,
  seedNewMobileSessionMetaCache,
  useStreamFromExistingUserMessage,
  type MobileOutgoingSendMeta,
  type UseAgentStreamChatOptions
} from './useAgentStream-chat.helpers'
import { useMobileSessionInboxDrain } from './useAgentStream-chat-inbox'
import { yieldFrameOnNative } from './useAgentStream.util'

export function useAgentStreamChat({
  refs,
  isStreaming,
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
  appendStreamingTextDelta,
  appendStreamingReasoningDelta,
  handleToolCallStart,
  handleToolCallResult,
  hasStreamOutput,
  interruptActiveStream,
  resetStreamingBuffers,
  resetCompressionBuffers,
  finishStream,
  releaseRetryAction,
  onModelRequired,
  onInvalidateSessionMessages
}: UseAgentStreamChatOptions) {
  const { t } = useTranslation()
  const toast = useNativeToast()
  const addMessage = useAgentStore((s) => s.addMessage)
  const updateMessage = useAgentStore((s) => s.updateMessage)
  const setLoading = useAgentStore((s) => s.setLoading)
  const { services } = useBaishou()

  const {
    searchModeRef,
    streamAbortRef,
    streamAttemptErrorRef,
    userStoppedStreamRef,
    isStreamingRef,
    currentSessionIdRef
  } = refs

  const sendQueueLockRef = useRef<Promise<void>>(Promise.resolve())
  const drainAfterSteerAbortBridgeRef = useRef<Set<string>>(new Set())

  const invokeAgentStreamChat = useInvokeAgentStreamChat({
    refs,
    setStreamError,
    appendStreamingTextDelta,
    appendStreamingReasoningDelta,
    handleToolCallStart,
    handleToolCallResult,
    hasStreamOutput,
    interruptActiveStream,
    resetStreamingBuffers
  })

  const runSessionStreamTurn = useCallback(
    async (
      sessionId: string,
      text: string,
      userMessageId: string,
      overrides?: {
        providerId?: string
        modelId?: string
        searchMode?: boolean
        attachments?: unknown[]
      }
    ): Promise<'ok' | 'stopped'> => {
      const turnStartedAt = Date.now()
      userStoppedStreamRef.current = false
      clearPendingAgentStreamStop(sessionId)
      interruptActiveStream({ keepStreamingFlag: true, nextSessionId: sessionId })
      sessionFileWatcher.suppressSession(sessionId)
      let claim = claimAgentStreamSession(sessionId)
      streamAbortRef.current = claim.abort
      isStreamingRef.current = true
      setStreamingSessionId?.(sessionId)

      setLoading(currentSessionIdRef.current === sessionId)
      setIsStreaming(true)
      acquireAgentStreamKeepAlive(sessionId)
      appendDiagnosticBreadcrumb(
        `[SendTrace] turn.start session=${sessionId} gen=${claim.generation} model=${overrides?.modelId || 'default'} atts=${overrides?.attachments?.length ?? 0}`
      )
      setStreamError(null)
      useAgentGateInboxStore.getState().clearResolvedLiveForSession(sessionId)
      resetStreamingBuffers()

      const failStream = (errorMsg: string) => {
        if (!userStoppedStreamRef.current) setStreamError(errorMsg)
      }

      let stoppedByUser = false
      try {
        await invokeAgentStreamChat(
          sessionId,
          text,
          {
            providerId: overrides?.providerId,
            modelId: overrides?.modelId,
            searchMode: overrides?.searchMode,
            abortSignal: claim.signal,
            userMessageId,
            skipUserMessageRecording: true,
            streamClaimGeneration: claim.generation,
            attachments: overrides?.attachments
          },
          failStream,
          (nextClaim) => {
            claim = nextClaim
          }
        )
        stoppedByUser = userStoppedStreamRef.current
        if (stoppedByUser) setStreamError(null)
        await finishStream(sessionId, {
          waitForLatestUsage: !stoppedByUser && !streamAttemptErrorRef.current
        })
      } catch (e: unknown) {
        stoppedByUser = userStoppedStreamRef.current
        if (stoppedByUser) setStreamError(null)
        else failStream(e instanceof Error ? e.message : String(e))
        await finishStream(sessionId, { waitForLatestUsage: false })
      } finally {
        releaseAgentStreamSession(sessionId, claim.generation)
        releaseAgentStreamKeepAlive(sessionId)
        appendDiagnosticBreadcrumb(
          `[SendTrace] turn.end session=${sessionId} gen=${claim.generation} stopped=${stoppedByUser} hasErr=${Boolean(streamAttemptErrorRef.current)} ms=${Date.now() - turnStartedAt}`
        )
      }

      const steered = drainAfterSteerAbortBridgeRef.current.delete(sessionId)
      userStoppedStreamRef.current = false
      return stoppedByUser && !steered ? 'stopped' : 'ok'
    },
    [
      userStoppedStreamRef,
      interruptActiveStream,
      streamAbortRef,
      streamAttemptErrorRef,
      isStreamingRef,
      currentSessionIdRef,
      setLoading,
      setIsStreaming,
      setStreamingSessionId,
      setStreamError,
      resetStreamingBuffers,
      invokeAgentStreamChat,
      finishStream
    ]
  )

  const {
    drainingSessionsRef,
    drainAgainSessionsRef,
    drainAfterSteerAbortRef,
    scheduleMobileDrainWhenIdle,
    drainMobileSessionInbox
  } = useMobileSessionInboxDrain({
    currentSessionId,
    isStreaming,
    userStoppedStreamRef,
    runSessionStreamTurn
  })
  drainAfterSteerAbortBridgeRef.current = drainAfterSteerAbortRef.current

  const streamFromExistingUserMessage = useStreamFromExistingUserMessage({
    refs,
    currentProviderId,
    currentModelId,
    setIsStreaming,
    setStreamingSessionId,
    setStreamError,
    setIsCompressing,
    setCompressingSessionId,
    setCompressionText,
    setCompressionReasoning,
    setCompressionTriggerMessageId,
    interruptActiveStream,
    resetStreamingBuffers,
    resetCompressionBuffers,
    invokeAgentStreamChat,
    finishStream,
    releaseRetryAction,
    onModelRequired,
    scheduleMobileDrainWhenIdle,
    drainAgainSessionsRef,
    drainAfterSteerAbortRef
  })

  const handleSend = useCallback(
    async (
      text: string,
      attachments?: unknown[],
      sendSearchMode?: boolean,
      meta?: MobileOutgoingSendMeta
    ): Promise<boolean> => {
      const hasText = Boolean(text.trim())
      const hasAttachments = Boolean(attachments?.length)
      const hasCites = Boolean(meta?.skillRefs?.length || meta?.fileRefs?.length)
      if ((!hasText && !hasAttachments && !hasCites) || !services) return false

      if (
        !isConfiguredProviderId(currentProviderId) ||
        !isConfiguredDialogueModelId(currentModelId)
      ) {
        if (onModelRequired) {
          onModelRequired()
        } else {
          toast.showInfo(t('agent.error.no_model', '请先在输入栏选择一个模型'))
        }
        return false
      }

      let unlock: () => void = () => {}
      const prevLock = sendQueueLockRef.current
      sendQueueLockRef.current = new Promise<void>((resolve) => {
        unlock = resolve
      })

      try {
        await prevLock

        const sendStartedAt = Date.now()
        const effectiveSearchMode = sendSearchMode ?? searchModeRef.current ?? false
        let sessionId = currentSessionId
        const wasNewSession = !sessionId

        const isThisSessionStreaming = Boolean(
          sessionId &&
          refs.isStreamingRef.current &&
          (!refs.streamingSessionIdRef || refs.streamingSessionIdRef.current === sessionId)
        )
        const isBusyBeforePersist = Boolean(
          sessionId &&
          (isThisSessionStreaming ||
            isAgentStreamSessionBusy(sessionId) ||
            drainingSessionsRef.current.has(sessionId))
        )

        // 已有空闲会话点击发送后先乐观上屏并立即进入思考加载态，绝不因等待 SQLite 锁或写盘而让画面死卡
        let optimisticUserMessageId: string | undefined
        let optimisticLoadingStarted = false
        if (!wasNewSession && sessionId && !isBusyBeforePersist) {
          userStoppedStreamRef.current = false
          optimisticUserMessageId = generateMobileUserMessageId()
          addMessage({
            id: optimisticUserMessageId,
            role: 'user',
            content: meta?.displayText || text,
            timestamp: new Date(),
            skillRefs: meta?.skillRefs,
            fileRefs: meta?.fileRefs,
            attachments: attachments as any
          })
          setStreamError(null)
          setStreamingSessionId?.(sessionId)
          setLoading(true)
          setIsStreaming(true)
          optimisticLoadingStarted = true
          if (hasAttachments) await yieldFrameOnNative()
        }

        appendDiagnosticBreadcrumb(
          `[SendTrace] handleSend.begin session=${sessionId || 'new'} wasNew=${wasNewSession} busyBefore=${isBusyBeforePersist} opt=${optimisticLoadingStarted} atts=${attachments?.length ?? 0}`
        )

        const rollbackOptimisticSend = () => {
          if (optimisticUserMessageId) {
            const store = useAgentStore.getState()
            const filtered = store.messages.filter((m) => m.id !== optimisticUserMessageId)
            if (filtered.length !== store.messages.length) {
              store.setMessages(filtered)
            }
          }
          const ownsUi =
            !refs.streamingSessionIdRef ||
            !sessionId ||
            refs.streamingSessionIdRef.current === sessionId
          if ((optimisticLoadingStarted || !isBusyBeforePersist) && ownsUi) {
            setLoading(false)
            setIsStreaming(false)
            setStreamingSessionId?.(null)
          }
        }

        if (!sessionId) {
          try {
            userStoppedStreamRef.current = false
            setStreamError(null)
            setLoading(true)
            setIsStreaming(true)
            optimisticLoadingStarted = true
            const newSessionId = await createMobileSessionRecord({
              services,
              text,
              attachments,
              defaultTitle: t('agent.sessions.default_title', '新对话'),
              assistantId: currentAssistant?.id,
              providerId: currentProviderId,
              modelId: currentModelId
            })
            sessionId = newSessionId
            setStreamingSessionId?.(newSessionId)
          } catch (e) {
            console.error('Failed to create session', e)
            toast.showError(
              t('agent.error.create_session', '由于系统原因创建会话失败: {{msg}}', { msg: '' })
            )
            rollbackOptimisticSend()
            return false
          }
        }

        let persisted: Awaited<ReturnType<typeof persistAndBuildMobileUserMessage>>
        try {
          persisted = await persistAndBuildMobileUserMessage({
            services,
            sessionId,
            ...(optimisticUserMessageId ? { userMessageId: optimisticUserMessageId } : {}),
            text,
            attachments,
            currentModelId,
            currentProviderId,
            meta
          })
        } catch (e) {
          console.error('Failed to persist user message', e)
          toast.showError(e instanceof Error ? e.message : String(e))
          rollbackOptimisticSend()
          return false
        }
        if ('error' in persisted) {
          toast.showError(persisted.error)
          rollbackOptimisticSend()
          return false
        }

        if (wasNewSession) {
          seedNewMobileSessionMetaCache({
            services,
            sessionId,
            assistantId: currentAssistant?.id,
            providerId: currentProviderId,
            modelId: currentModelId
          })
          currentSessionIdRef.current = sessionId
          onSessionCreated?.(sessionId)
          onSessionListRefresh?.()
        }
        onInvalidateSessionMessages?.(sessionId)

        if (optimisticUserMessageId) {
          if (persisted.uiAttachments !== undefined) {
            updateMessage(optimisticUserMessageId, {
              attachments: persisted.uiAttachments as any
            })
          }
        } else {
          addMessage({
            id: persisted.userMessageId,
            role: 'user',
            content: meta?.displayText || text,
            timestamp: new Date(),
            skillRefs: meta?.skillRefs,
            fileRefs: meta?.fileRefs,
            attachments: persisted.uiAttachments as any
          })
        }

        // 若用户在落库等待期间主动点击了停止，保留已落库的用户消息并干净退出思考态，避免死锁在蓝点
        if (optimisticLoadingStarted && userStoppedStreamRef.current) {
          appendDiagnosticBreadcrumb(
            `[SendTrace] handleSend.stoppedDuringPersist session=${sessionId} persistMs=${Date.now() - sendStartedAt}`
          )
          setLoading(false)
          setIsStreaming(false)
          setStreamingSessionId?.(null)
          userStoppedStreamRef.current = false
          return true
        }

        // 本次 handleSend 乐观置位的 isStreamingRef 不应把自己误判成“已有并发流”，
        // 否则会绕过 `!isBusy` 分支且漏清 userStoppedStreamRef，导致停流后再发送永久卡死。
        const isCurrentSessionBusyStreaming = Boolean(
          !optimisticLoadingStarted &&
          refs.isStreamingRef.current &&
          (!refs.streamingSessionIdRef || refs.streamingSessionIdRef.current === sessionId)
        )
        const isBusy =
          isCurrentSessionBusyStreaming ||
          isAgentStreamSessionBusy(sessionId) ||
          drainingSessionsRef.current.has(sessionId)

        getSharedSessionInbox().admit({
          sessionId,
          text,
          delivery: 'queue',
          userMessageId: persisted.userMessageId,
          payload: {
            providerId: currentProviderId || undefined,
            modelId: currentModelId || undefined,
            searchMode: effectiveSearchMode,
            attachments: persisted.savedAttachments
          }
        })

        appendDiagnosticBreadcrumb(
          `[SendTrace] handleSend.enqueued session=${sessionId} persistMs=${Date.now() - sendStartedAt} isBusy=${isBusy} opt=${optimisticLoadingStarted} userStopped=${userStoppedStreamRef.current}`
        )

        if (!isBusy) {
          userStoppedStreamRef.current = false
          void drainMobileSessionInbox(sessionId)
        } else {
          drainAgainSessionsRef.current.add(sessionId)
          scheduleMobileDrainWhenIdle(sessionId)
        }

        return true
      } finally {
        unlock()
      }
    },
    [
      services,
      currentProviderId,
      currentModelId,
      currentSessionId,
      currentSessionIdRef,
      toast,
      t,
      searchModeRef,
      currentAssistant,
      onSessionCreated,
      onSessionListRefresh,
      onModelRequired,
      onInvalidateSessionMessages,
      addMessage,
      updateMessage,
      refs.isStreamingRef,
      refs.streamingSessionIdRef,
      drainingSessionsRef,
      drainAgainSessionsRef,
      userStoppedStreamRef,
      drainMobileSessionInbox,
      scheduleMobileDrainWhenIdle,
      setLoading,
      setIsStreaming,
      setStreamingSessionId,
      setStreamError
    ]
  )

  const steerPendingInput = useCallback(
    async (sessionId: string, inputId: string) => {
      const updated = getSharedSessionInbox().setPendingDelivery(inputId, 'steer')
      if (!updated) return
      userStoppedStreamRef.current = false
      const ownsActiveStream =
        isStreamingRef.current &&
        (!refs.streamingSessionIdRef || refs.streamingSessionIdRef.current === sessionId)
      if (ownsActiveStream || isAgentStreamSessionBusy(sessionId)) {
        drainAfterSteerAbortRef.current.add(sessionId)
        drainAgainSessionsRef.current.add(sessionId)
        if (ownsActiveStream) {
          streamAbortRef.current?.()
        }
        abortAgentStreamSession(sessionId)
        scheduleMobileDrainWhenIdle(sessionId)
        return
      }
      await drainMobileSessionInbox(sessionId)
    },
    [
      drainAfterSteerAbortRef,
      drainAgainSessionsRef,
      drainMobileSessionInbox,
      isStreamingRef,
      refs.streamingSessionIdRef,
      scheduleMobileDrainWhenIdle,
      streamAbortRef,
      userStoppedStreamRef
    ]
  )

  return {
    invokeAgentStreamChat,
    streamFromExistingUserMessage,
    handleSend,
    steerPendingInput
  }
}
