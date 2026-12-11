import { useCallback } from 'react'
import { useTranslation } from 'react-i18next'
import { useNativeToast } from '@baishou/ui/native'
import { claimAgentStreamSession, isAgentStreamClaimDiscardingOutput } from '@baishou/ai'
import { isAgentStreamAbortError } from '@baishou/shared'

import { useBaishou } from '../providers/BaishouProvider'
import { isTransientNetworkError } from '../utils/transient-network-error.util'
import { heartbeatAgentStreamKeepAlive } from '../services/mobile-agent-keep-alive.service'
import {
  maybeShowBackgroundDisconnectKeepAliveHint,
  trackStreamBackgroundExposure,
  waitForMobileStreamRetryWindow
} from '../utils/mobile-stream-retry.util'
import {
  STREAM_ZERO_OUTPUT_NETWORK_RETRIES,
  type AgentStreamOverrides,
  type AgentStreamRefs
} from './useAgentStream-types'

export interface UseInvokeAgentStreamChatOptions {
  refs: AgentStreamRefs
  setStreamError: (value: string | null) => void
  appendStreamingTextDelta: (chunk: string) => void
  appendStreamingReasoningDelta: (chunk: string) => void
  handleToolCallStart: (toolName: string, args?: unknown, toolCallId?: string) => void
  handleToolCallResult: (toolName: string, result: unknown, toolCallId?: string) => void
  hasStreamOutput: () => boolean
  interruptActiveStream: (options?: {
    keepStreamingFlag?: boolean
    nextSessionId?: string | null
  }) => void
  resetStreamingBuffers: () => void
}

/**
 * 执行单轮移动端 AI 流式对话，串联保活心跳续期、Android 后台断网识别与 0 输出恢复重试。
 */
export function useInvokeAgentStreamChat({
  refs,
  setStreamError,
  appendStreamingTextDelta,
  appendStreamingReasoningDelta,
  handleToolCallStart,
  handleToolCallResult,
  hasStreamOutput,
  interruptActiveStream,
  resetStreamingBuffers
}: UseInvokeAgentStreamChatOptions) {
  const { t } = useTranslation()
  const toast = useNativeToast()
  const { startAgentChat } = useBaishou()
  const { streamAbortRef, streamAttemptErrorRef, userStoppedStreamRef, streamingSessionIdRef } =
    refs

  return useCallback(
    async (
      sessionId: string,
      userText: string,
      overrides: AgentStreamOverrides,
      onFail: (errorMsg: string) => void,
      onClaimReplaced?: (claim: ReturnType<typeof claimAgentStreamSession>) => void
    ) => {
      if (!startAgentChat) return

      const ownsUiStream = () =>
        !streamingSessionIdRef || streamingSessionIdRef.current === sessionId

      let activeOverrides = overrides
      let lastTransientErrorMsg: string | null = null
      const bgExposure = trackStreamBackgroundExposure()

      try {
        for (let attempt = 0; attempt <= STREAM_ZERO_OUTPUT_NETWORK_RETRIES; attempt++) {
          streamAttemptErrorRef.current = null
          lastTransientErrorMsg = null

          if (attempt > 0) {
            if (
              userStoppedStreamRef.current ||
              activeOverrides.abortSignal?.aborted ||
              isAgentStreamClaimDiscardingOutput(sessionId, activeOverrides.streamClaimGeneration)
            ) {
              return
            }
            if (ownsUiStream()) {
              setStreamError(null)
              interruptActiveStream({ keepStreamingFlag: true, nextSessionId: sessionId })
              resetStreamingBuffers()
            }
            const claim = claimAgentStreamSession(sessionId)
            if (ownsUiStream()) {
              streamAbortRef.current = claim.abort
            }
            onClaimReplaced?.(claim)
            activeOverrides = {
              ...activeOverrides,
              abortSignal: claim.signal,
              streamClaimGeneration: claim.generation
            }
          }

          let thrownError: unknown = null
          try {
            await startAgentChat(
              sessionId,
              userText,
              {
                onTextDelta: (chunk) => {
                  heartbeatAgentStreamKeepAlive(sessionId)
                  if (!userStoppedStreamRef.current && ownsUiStream()) {
                    appendStreamingTextDelta(chunk)
                  }
                },
                onReasoningDelta: (chunk) => {
                  heartbeatAgentStreamKeepAlive(sessionId)
                  if (!userStoppedStreamRef.current && ownsUiStream()) {
                    appendStreamingReasoningDelta(chunk)
                  }
                },
                onToolCallStart: (toolName, args, toolCallId) => {
                  heartbeatAgentStreamKeepAlive(sessionId)
                  if (!userStoppedStreamRef.current && ownsUiStream()) {
                    handleToolCallStart(toolName, args, toolCallId)
                  }
                },
                onToolCallResult: (toolName, result, toolCallId) => {
                  heartbeatAgentStreamKeepAlive(sessionId)
                  if (!userStoppedStreamRef.current && ownsUiStream()) {
                    handleToolCallResult(toolName, result, toolCallId)
                  }
                },
                onFinish: () => {},
                onError: (err) => {
                  if (
                    userStoppedStreamRef.current ||
                    isAgentStreamAbortError(err) ||
                    activeOverrides.abortSignal?.aborted ||
                    isAgentStreamClaimDiscardingOutput(
                      sessionId,
                      activeOverrides.streamClaimGeneration
                    )
                  ) {
                    return
                  }
                  const msg = err.message || t('app.unknown_error', '未知网络或系统错误')
                  streamAttemptErrorRef.current = msg
                  if (ownsUiStream()) onFail(msg)
                }
              },
              activeOverrides
            )
          } catch (e) {
            thrownError = e
            if (
              userStoppedStreamRef.current ||
              isAgentStreamAbortError(e) ||
              activeOverrides.abortSignal?.aborted ||
              isAgentStreamClaimDiscardingOutput(sessionId, activeOverrides.streamClaimGeneration)
            ) {
              return
            }
            const msg = e instanceof Error ? e.message : String(e)
            streamAttemptErrorRef.current = msg
            if (ownsUiStream()) onFail(msg)
          }

          const retryableError = thrownError ?? streamAttemptErrorRef.current
          if (!retryableError) break
          const transient = isTransientNetworkError(retryableError)
          if (transient) {
            lastTransientErrorMsg =
              retryableError instanceof Error ? retryableError.message : String(retryableError)
          }
          if (hasStreamOutput() || attempt >= STREAM_ZERO_OUTPUT_NETWORK_RETRIES || !transient) {
            break
          }

          setStreamError(null)
          const shouldRetry = await waitForMobileStreamRetryWindow({
            attempt: attempt + 1,
            maxRetries: STREAM_ZERO_OUTPUT_NETWORK_RETRIES,
            signal: activeOverrides.abortSignal,
            isStopped: () => userStoppedStreamRef.current
          })
          if (!shouldRetry) {
            if (!userStoppedStreamRef.current && lastTransientErrorMsg) {
              streamAttemptErrorRef.current = lastTransientErrorMsg
              onFail(lastTransientErrorMsg)
            }
            break
          }
        }

        if (lastTransientErrorMsg && !userStoppedStreamRef.current) {
          maybeShowBackgroundDisconnectKeepAliveHint({
            wentBackground: bgExposure.wasBackgrounded(),
            toast,
            t
          })
        }
      } finally {
        bgExposure.dispose()
      }
    },
    [
      startAgentChat,
      t,
      toast,
      interruptActiveStream,
      resetStreamingBuffers,
      hasStreamOutput,
      appendStreamingTextDelta,
      appendStreamingReasoningDelta,
      handleToolCallStart,
      handleToolCallResult,
      streamAttemptErrorRef,
      userStoppedStreamRef,
      streamAbortRef,
      streamingSessionIdRef,
      setStreamError
    ]
  )
}
