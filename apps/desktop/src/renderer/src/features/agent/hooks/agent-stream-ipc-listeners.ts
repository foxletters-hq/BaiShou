import {
  appendTimelineReasoning,
  appendTimelineText,
  appendTimelineToolStart,
  completeTimelineTool,
  type StreamingTextDisplayBuffer
} from '@baishou/shared'
import type { SessionStreamState } from './agent-stream-session-store'
import { isSilentStickerToolName, parseSilentStickerPayload } from './agent-stream-sticker.util'

const AGENT_STREAM_IPC_CHANNELS = [
  'agent:stream-chunk',
  'agent:reasoning-chunk',
  'agent:tool-start',
  'agent:tool-result',
  'agent:stream-finish',
  'agent:compression-event'
] as const

export interface StreamIpcRuntimeContext {
  sessionStates: Record<string, SessionStreamState>
  userStoppedSessions: Set<string>
  updateSessionState: (
    sessionId: string,
    updater: (state: SessionStreamState) => void,
    options?: { notify?: boolean }
  ) => void
  ensureStreamTextDisplayBuffer: (sessionId: string) => StreamingTextDisplayBuffer
  ensureStreamReasoningDisplayBuffer: (sessionId: string) => StreamingTextDisplayBuffer
  ensureCompressionTextDisplayBuffer: (sessionId: string) => StreamingTextDisplayBuffer
  ensureCompressionReasoningDisplayBuffer: (sessionId: string) => StreamingTextDisplayBuffer
  getStreamFullTexts: (sessionId: string) => { fullText: string; fullReasoning: string }
  resetStreamDisplayBuffers: (sessionId: string) => void
  flushStreamDisplayBuffers: (sessionId: string, options?: { silent?: boolean }) => void
  resetCompressionDisplayBuffers: (sessionId: string) => void
  flushCompressionDisplayBuffers: (sessionId: string, options?: { silent?: boolean }) => void
  clearStreamBridgeState: (state: SessionStreamState) => void
  hydrateSessionStreamFromMain: (sessionId: string | undefined) => Promise<void>
}

export function clearAgentStreamIpcListeners(
  ipc: NonNullable<typeof window.electron>['ipcRenderer']
): void {
  for (const channel of AGENT_STREAM_IPC_CHANNELS) {
    ipc.removeAllListeners(channel)
  }
}

function resetStaleBridgeBeforeIncomingTurn(ctx: StreamIpcRuntimeContext, sessionId: string): void {
  const existing = ctx.sessionStates[sessionId]
  if (existing?.isBridgeActive && !existing.isStreaming) {
    ctx.resetStreamDisplayBuffers(sessionId)
    ctx.updateSessionState(
      sessionId,
      (state) => {
        ctx.clearStreamBridgeState(state)
      },
      { notify: false }
    )
  }
}

export function bindGlobalStreamIpcListeners(ctx: StreamIpcRuntimeContext): () => void {
  if (typeof window === 'undefined' || !window.electron?.ipcRenderer) {
    return () => {}
  }

  const ipc = window.electron.ipcRenderer
  clearAgentStreamIpcListeners(ipc)

  const onStreamChunk = (_: unknown, payload: any) => {
    const sId = typeof payload === 'object' ? payload?.sessionId : null
    const chunk = typeof payload === 'object' ? payload?.chunk : payload
    if (!sId || ctx.userStoppedSessions.has(sId)) return
    const delta = chunk ?? ''
    resetStaleBridgeBeforeIncomingTurn(ctx, sId)

    let needsHydrate = false
    ctx.updateSessionState(
      sId,
      (state) => {
        if (!state.isStreaming) {
          state.isStreaming = true
          state.isBridgeActive = false
          state.persistedMessageId = null
          needsHydrate = true
        }
        appendTimelineText(state.timeline, delta)
      },
      { notify: false }
    )
    ctx.ensureStreamTextDisplayBuffer(sId).push(delta)
    if (needsHydrate) void ctx.hydrateSessionStreamFromMain(sId)
  }

  const onReasoningChunk = (_: unknown, payload: any) => {
    const sId = typeof payload === 'object' ? payload?.sessionId : null
    const chunk = typeof payload === 'object' ? payload?.chunk : payload
    if (!sId || ctx.userStoppedSessions.has(sId)) return
    const delta = chunk ?? ''
    resetStaleBridgeBeforeIncomingTurn(ctx, sId)

    let needsHydrate = false
    ctx.updateSessionState(
      sId,
      (state) => {
        if (!state.isStreaming) {
          state.isStreaming = true
          state.isBridgeActive = false
          state.persistedMessageId = null
          needsHydrate = true
        }
        appendTimelineReasoning(state.timeline, delta)
      },
      { notify: false }
    )
    ctx.ensureStreamReasoningDisplayBuffer(sId).push(delta)
    if (needsHydrate) void ctx.hydrateSessionStreamFromMain(sId)
  }

  const onToolStart = (_: unknown, payload: any) => {
    const sId = typeof payload === 'object' ? payload?.sessionId : null
    if (!sId || ctx.userStoppedSessions.has(sId)) return
    resetStaleBridgeBeforeIncomingTurn(ctx, sId)

    const toolName = typeof payload === 'object' ? payload?.name : undefined
    const toolArgs = typeof payload === 'object' ? payload?.args : undefined
    const callId =
      typeof payload === 'object' && typeof payload?.toolCallId === 'string'
        ? payload.toolCallId
        : `tool-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`

    if (isSilentStickerToolName(toolName)) {
      const parsedSticker = parseSilentStickerPayload(toolArgs)
      if (parsedSticker) {
        ctx.updateSessionState(sId, (state) => {
          if (!state.isStreaming) {
            state.isStreaming = true
            state.isBridgeActive = false
            state.persistedMessageId = null
          }
          state.pendingEmojis.push(parsedSticker)
        })
      }
      return
    }

    ctx.flushStreamDisplayBuffers(sId, { silent: true })
    let needsHydrate = false
    ctx.updateSessionState(sId, (state) => {
      if (!state.isStreaming) {
        state.isStreaming = true
        state.isBridgeActive = false
        state.persistedMessageId = null
        needsHydrate = true
      }
      const startedAt = Date.now()
      state.activeToolStartTime = startedAt
      state.activeTool = { name: toolName, args: toolArgs, callId }
      appendTimelineToolStart(state.timeline, {
        callId,
        name: toolName,
        args: toolArgs,
        startTime: startedAt
      })
    })
    if (needsHydrate) void ctx.hydrateSessionStreamFromMain(sId)
  }

  const onToolResult = (_: unknown, payload: any) => {
    const sId = typeof payload === 'object' ? payload?.sessionId : null
    if (!sId || ctx.userStoppedSessions.has(sId)) return
    const toolName = typeof payload === 'object' ? payload?.name : undefined
    if (isSilentStickerToolName(toolName)) {
      return
    }

    const callId =
      typeof payload === 'object' && typeof payload?.toolCallId === 'string'
        ? payload.toolCallId
        : undefined
    const result = typeof payload === 'object' ? payload?.result : undefined

    ctx.flushStreamDisplayBuffers(sId, { silent: true })
    let needsHydrate = false
    ctx.updateSessionState(sId, (state) => {
      if (!state.isStreaming) {
        state.isStreaming = true
        state.isBridgeActive = false
        state.persistedMessageId = null
        needsHydrate = true
      }
      const startedAt = state.activeToolStartTime || Date.now()
      const durationMs = Date.now() - startedAt
      state.completedTools.push({ name: toolName, startTime: startedAt, durationMs, callId })
      state.activeTool = null
      completeTimelineTool(state.timeline, { callId, name: toolName, result })
    })
    if (needsHydrate) void ctx.hydrateSessionStreamFromMain(sId)
  }

  const onStreamFinish = (_: unknown, payload: any) => {
    const sId = typeof payload === 'object' ? payload?.sessionId : null
    if (!sId) return
    ctx.flushStreamDisplayBuffers(sId, { silent: true })
    const { fullText, fullReasoning } = ctx.getStreamFullTexts(sId)
    const userStopped = ctx.userStoppedSessions.has(sId)
    if (userStopped) {
      ctx.userStoppedSessions.delete(sId)
    }

    ctx.updateSessionState(sId, (state) => {
      state.isStreaming = false
      const hasContent = Boolean(
        fullText.trim() || fullReasoning.trim() || state.timeline.length > 0
      )
      state.isBridgeActive = hasContent
      state.persistedMessageId = typeof payload?.messageId === 'string' ? payload.messageId : null
      state.error = !userStopped && payload?.error ? payload.error : null
      state.activeTool = null
    })

    if (payload?.messageId) {
      window.dispatchEvent(
        new CustomEvent('baishou:assistant-message-usage', {
          detail: {
            sessionId: sId,
            messageId: payload.messageId,
            inputTokens: payload.inputTokens,
            outputTokens: payload.outputTokens,
            cacheReadInputTokens: payload.cacheReadInputTokens,
            cacheWriteInputTokens: payload.cacheWriteInputTokens,
            costMicros: payload.costMicros
          }
        })
      )
    }

    window.dispatchEvent(
      new CustomEvent('baishou:agent-stream-finished', {
        detail: {
          sessionId: sId,
          messageId: payload?.messageId,
          error: payload?.error
        }
      })
    )
  }

  const onCompressionEvent = (_: unknown, event: any) => {
    const sId = event?.sessionId
    if (!sId || !event?.type) return

    if (event.type === 'reasoning-delta' || event.type === 'delta') {
      if (event.type === 'reasoning-delta') {
        ctx.ensureCompressionReasoningDisplayBuffer(sId).push(event.chunk ?? '')
      } else {
        ctx.ensureCompressionTextDisplayBuffer(sId).push(event.chunk ?? '')
      }
    } else {
      ctx.updateSessionState(sId, (state) => {
        if (event.type === 'start') {
          ctx.resetCompressionDisplayBuffers(sId)
          state.isCompressing = true
          state.compressionPhase = event.phase === 'manual' ? 'manual' : 'auto'
          state.compressionText = ''
          state.compressionReasoning = ''
          state.compressionTriggerMessageId =
            typeof event.triggerUserMessageId === 'string' ? event.triggerUserMessageId : null
        } else if (event.type === 'finish') {
          ctx.flushCompressionDisplayBuffers(sId, { silent: true })
          state.isCompressing = false
          state.compressionText = ''
          state.compressionReasoning = ''
          state.compressionTriggerMessageId = null
        }
      })
    }

    if (event.type === 'finish' && event.ok) {
      window.dispatchEvent(
        new CustomEvent('baishou:compression-finished', {
          detail: { sessionId: sId }
        })
      )
    }
  }

  const onCompressionStreamReset = (e: Event) => {
    const detail = (e as CustomEvent<{ sessionId?: string }>).detail
    const sId = detail?.sessionId
    if (!sId) return
    ctx.resetCompressionDisplayBuffers(sId)
    ctx.updateSessionState(sId, (state) => {
      state.compressionText = ''
      state.compressionReasoning = ''
      state.compressionTriggerMessageId = null
    })
  }

  ipc.on('agent:stream-chunk', onStreamChunk)
  ipc.on('agent:reasoning-chunk', onReasoningChunk)
  ipc.on('agent:tool-start', onToolStart)
  ipc.on('agent:tool-result', onToolResult)
  ipc.on('agent:stream-finish', onStreamFinish)
  ipc.on('agent:compression-event', onCompressionEvent)
  window.addEventListener('baishou:compression-stream-reset', onCompressionStreamReset)

  // 待处理 Gate 队列由 agent-gate-inbox-bridge 统一维护；此处仅重置回复中标记
  const onAgentGateReplied = (payload: { sessionId?: string; requestId?: string }) => {
    const sId = payload?.sessionId
    if (!sId) return
    ctx.updateSessionState(sId, (state) => {
      state.isAgentGateReplying = false
      if (state.pendingAgentGate?.id === payload.requestId) {
        state.pendingAgentGate = null
      }
    })
  }

  const unsubscribeReplied = window.api?.agentGate?.onReplied?.(onAgentGateReplied)

  return () => {
    window.removeEventListener('baishou:compression-stream-reset', onCompressionStreamReset)
    unsubscribeReplied?.()
    clearAgentStreamIpcListeners(ipc)
  }
}
