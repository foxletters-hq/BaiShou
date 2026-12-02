import { useEffect, useState, useCallback, useRef, useContext } from 'react'
import {
  isAgentGateNotFoundError,
  type AgentGateQuestionAnswer,
  type AgentGateReply,
  type AgentGateRequest,
  type AgentGateSurface,
  type AgentStreamTimelineItem
} from '@baishou/shared'
import { selectActivePendingForSession, useAgentGateInboxStore } from '@baishou/store'
import { MainPageCacheActiveContext } from '../../../layouts/main-page-cache.context'
import { ensureDesktopAgentGateInboxBridge } from '../agent-gate-inbox-bridge'
import {
  ensureGlobalStreamIpcListeners,
  hydrateSessionStreamFromMain,
  sessionListeners,
  updateSessionState,
  resetStreamDisplayBuffers,
  flushStreamDisplayBuffers,
  flushCompressionDisplayBuffers,
  resetCompressionDisplayBuffers,
  clearCompressionStreamState,
  clearStreamBridgeState,
  finishStreamingSession,
  getOrCreateSessionState,
  markAgentStreamUserStopped,
  type PendingEmoji,
  type QueuedStickerDispatch,
  type ToolExecution
} from './agent-stream-session-store'
import { getSessionReasoningEffortOverride } from '../reasoning-effort-session'

export {
  clearStreamBridgeForSession,
  finishStreamingSession,
  __resetAgentStreamIpcForTests
} from './agent-stream-session-store'
export type { PendingEmoji, QueuedStickerDispatch, ToolExecution }

interface UserMessageSaveMeta {
  displayText?: string
  providerId?: string
  modelId?: string
  skillRefs?: Array<{ command: string; content: string }>
  fileRefs?: Array<{
    relativePath: string
    selection?: { startLine: number; endLine: number }
    comment?: string
    origin?: 'explorer-drop' | 'mention' | 'selection' | 'comment'
  }>
}

export interface UseAgentStreamResult {
  text: string
  reasoning: string
  /** 流式时间线：思考 → 工具 → 思考 → 正文，按发生顺序排列 */
  timeline: AgentStreamTimelineItem[]
  isStreaming: boolean
  isCompressing: boolean
  compressionPhase: 'auto' | 'manual'
  compressionText: string
  compressionReasoning: string
  compressionTriggerMessageId: string | null
  activeTool: { name: string; args: unknown; callId?: string } | null
  completedTools: ToolExecution[]
  /** 本轮对话流中收集到的静默贴纸展示项队列 */
  pendingEmojis: QueuedStickerDispatch[]
  error: string | null
  /** 流已结束、数据库消息列表尚未完成刷新前保持桥接渲染，防止闪烁 */
  isBridgeActive: boolean
  /** 刚落库的助手消息主键，供桥接层去重比对 */
  persistedMessageId: string | null
  saveUserMessage: (
    sessionId: string,
    text: string,
    attachments?: unknown[],
    meta?: UserMessageSaveMeta
  ) => Promise<{ userMessageId: string; attachments?: unknown[] } | { error: string }>
  startChat: (
    sessionId: string,
    text: string,
    providerId?: string,
    modelId?: string,
    attachments?: unknown[],
    searchMode?: boolean,
    userMsgId?: string
  ) => Promise<void>
  editChat: (
    sessionId: string,
    messageId: string,
    text: string,
    providerId?: string,
    modelId?: string,
    attachments?: unknown[],
    searchMode?: boolean
  ) => Promise<void>
  resendChat: (
    sessionId: string,
    messageId: string,
    searchMode?: boolean,
    providerId?: string,
    modelId?: string
  ) => Promise<void>
  stopChat: () => void
  reset: () => void
  beginStreaming: (sessionId: string) => void
  pendingAgentGate: AgentGateRequest | null
  isAgentGateReplying: boolean
  replyAgentGate: (input: {
    requestId: string
    reply: AgentGateReply
    message?: string
    selectedOptionIds?: string[]
    questionAnswers?: AgentGateQuestionAnswer[]
  }) => Promise<void>
}

const EMPTY_STREAM_SNAPSHOT = {
  text: '',
  reasoning: '',
  timeline: [] as AgentStreamTimelineItem[],
  isStreaming: false,
  isCompressing: false,
  compressionPhase: 'auto' as const,
  compressionText: '',
  compressionReasoning: '',
  compressionTriggerMessageId: null,
  activeTool: null,
  completedTools: [] as ToolExecution[],
  pendingEmojis: [] as QueuedStickerDispatch[],
  error: null,
  isBridgeActive: false,
  persistedMessageId: null,
  pendingAgentGate: null,
  isAgentGateReplying: false
}

function prepareFreshStreamTurn(sessionId: string, options?: { resetGateFlags?: boolean }): void {
  resetStreamDisplayBuffers(sessionId)
  useAgentGateInboxStore.getState().clearResolvedLiveForSession(sessionId)
  updateSessionState(sessionId, (state) => {
    state.isStreaming = true
    state.isBridgeActive = false
    state.isCompressing = false
    state.error = null
    state.activeTool = null
    state.completedTools = []
    state.pendingEmojis = []
    state.text = ''
    state.reasoning = ''
    state.timeline = []
    state.activeToolStartTime = undefined
    if (options?.resetGateFlags) {
      state.pendingAgentGate = null
      state.isAgentGateReplying = false
    }
    clearCompressionStreamState(state)
  })
}

export function useAgentStream(
  currentSessionId?: string,
  surface: AgentGateSurface = 'companion'
): UseAgentStreamResult {
  const [, setVersion] = useState(0)
  const sessionIdRef = useRef(currentSessionId)
  const isPageActive = useContext(MainPageCacheActiveContext)
  const pendingAgentGate = useAgentGateInboxStore((state) =>
    selectActivePendingForSession(state, currentSessionId, surface)
  )

  useEffect(() => {
    sessionIdRef.current = currentSessionId
  }, [currentSessionId])

  useEffect(() => {
    ensureDesktopAgentGateInboxBridge()
  }, [])

  useEffect(() => {
    if (!currentSessionId) return

    if (!sessionListeners[currentSessionId]) {
      sessionListeners[currentSessionId] = new Set()
    }

    const triggerRender = () => {
      setVersion((v) => v + 1)
    }
    sessionListeners[currentSessionId].add(triggerRender)
    triggerRender()
    void hydrateSessionStreamFromMain(currentSessionId)

    return () => {
      sessionListeners[currentSessionId]?.delete(triggerRender)
    }
  }, [currentSessionId])

  useEffect(() => {
    if (isPageActive && currentSessionId) {
      setVersion((v) => v + 1)
    }
  }, [isPageActive, currentSessionId])

  useEffect(() => {
    ensureGlobalStreamIpcListeners()
  }, [])

  const saveUserMessage = useCallback(
    async (
      sessionId: string,
      userText: string,
      attachments?: unknown[],
      meta?: UserMessageSaveMeta
    ): Promise<{ userMessageId: string; attachments?: unknown[] } | { error: string }> => {
      return window.electron.ipcRenderer.invoke('agent:save-user-message', {
        sessionId,
        text: userText,
        providerId: meta?.providerId,
        modelId: meta?.modelId,
        attachments,
        displayText: meta?.displayText,
        skillRefs: meta?.skillRefs,
        fileRefs: meta?.fileRefs
      })
    },
    []
  )

  const startChat = useCallback(
    async (
      sessionId: string,
      userText: string,
      providerId?: string,
      modelId?: string,
      attachments?: unknown[],
      searchMode?: boolean,
      userMsgId?: string
    ): Promise<void> => {
      prepareFreshStreamTurn(sessionId)
      try {
        await window.electron.ipcRenderer.invoke('agent:chat', {
          sessionId,
          text: userText,
          providerId,
          modelId,
          attachments,
          searchMode,
          userMsgId,
          reasoningEffort: getSessionReasoningEffortOverride()
        })
      } catch (error) {
        finishStreamingSession(sessionId)
        throw error
      }
    },
    []
  )

  const editChat = useCallback(
    async (
      sessionId: string,
      messageId: string,
      userText: string,
      providerId?: string,
      modelId?: string,
      attachments?: unknown[],
      searchMode?: boolean
    ) => {
      prepareFreshStreamTurn(sessionId)
      try {
        await window.electron.ipcRenderer.invoke(
          'agent:edit-message',
          sessionId,
          messageId,
          userText,
          providerId,
          modelId,
          attachments,
          searchMode,
          getSessionReasoningEffortOverride()
        )
      } catch (error) {
        finishStreamingSession(sessionId)
        throw error
      }
    },
    []
  )

  const resendChat = useCallback(
    async (
      sessionId: string,
      messageId: string,
      searchMode?: boolean,
      providerId?: string,
      modelId?: string
    ) => {
      prepareFreshStreamTurn(sessionId)
      try {
        await window.electron.ipcRenderer.invoke(
          'agent:resend',
          sessionId,
          messageId,
          searchMode,
          providerId,
          modelId,
          getSessionReasoningEffortOverride()
        )
      } catch (error) {
        finishStreamingSession(sessionId)
        throw error
      }
    },
    []
  )

  const beginStreaming = useCallback((sessionId: string): void => {
    prepareFreshStreamTurn(sessionId, { resetGateFlags: true })
  }, [])

  const replyAgentGate = useCallback(
    async (input: {
      requestId: string
      reply: AgentGateReply
      message?: string
      selectedOptionIds?: string[]
      questionAnswers?: AgentGateQuestionAnswer[]
    }): Promise<void> => {
      const sessionId = currentSessionId ?? sessionIdRef.current
      if (sessionId) {
        updateSessionState(sessionId, (state) => {
          state.isAgentGateReplying = true
        })
      }

      try {
        useAgentGateInboxStore.getState().removeReplied(input.requestId, {
          requestId: input.requestId,
          reply: input.reply,
          message: input.message,
          selectedOptionIds: input.selectedOptionIds,
          questionAnswers: input.questionAnswers,
          resolvedAt: Date.now()
        })
        await window.api.agentGate.reply(input)
        if (sessionId) {
          updateSessionState(sessionId, (state) => {
            if (state.pendingAgentGate?.id === input.requestId) {
              state.pendingAgentGate = null
            }
            state.isAgentGateReplying = false
          })
        }
      } catch (error) {
        if (sessionId) {
          updateSessionState(sessionId, (state) => {
            state.isAgentGateReplying = false
          })
        }
        if (isAgentGateNotFoundError(error)) return
        throw error
      }
    },
    [currentSessionId]
  )

  const stopChat = useCallback(() => {
    const sessionId = currentSessionId
    if (sessionId) {
      markAgentStreamUserStopped(sessionId)
      flushStreamDisplayBuffers(sessionId, { silent: true })
      flushCompressionDisplayBuffers(sessionId, { silent: true })
      updateSessionState(sessionId, (state) => {
        state.isStreaming = false
        state.isCompressing = false
        state.error = null
        state.activeTool = null
        clearCompressionStreamState(state)
        const hasContent = Boolean(
          state.text.trim() || state.reasoning.trim() || state.timeline.length > 0
        )
        state.isBridgeActive = hasContent
      })
    }
    if (typeof window !== 'undefined' && window.electron) {
      window.electron.ipcRenderer.invoke('agent:stop-stream', sessionId).catch(console.error)
    }
  }, [currentSessionId])

  const reset = useCallback(() => {
    if (!currentSessionId) return
    resetStreamDisplayBuffers(currentSessionId)
    resetCompressionDisplayBuffers(currentSessionId)
    useAgentGateInboxStore.getState().clearResolvedLiveForSession(currentSessionId)
    updateSessionState(currentSessionId, (state) => {
      state.error = null
      state.isStreaming = false
      state.isBridgeActive = false
      state.isCompressing = false
      state.compressionText = ''
      state.compressionReasoning = ''
      state.compressionTriggerMessageId = null
      state.pendingAgentGate = null
      state.isAgentGateReplying = false
      clearStreamBridgeState(state)
    })
  }, [currentSessionId])

  const activeSessionSnapshot = currentSessionId
    ? getOrCreateSessionState(currentSessionId)
    : EMPTY_STREAM_SNAPSHOT

  return {
    text: activeSessionSnapshot.text,
    reasoning: activeSessionSnapshot.reasoning,
    timeline: activeSessionSnapshot.timeline,
    isStreaming: activeSessionSnapshot.isStreaming,
    isBridgeActive: activeSessionSnapshot.isBridgeActive,
    persistedMessageId: activeSessionSnapshot.persistedMessageId ?? null,
    isCompressing: activeSessionSnapshot.isCompressing,
    compressionPhase: activeSessionSnapshot.compressionPhase,
    compressionText: activeSessionSnapshot.compressionText,
    compressionReasoning: activeSessionSnapshot.compressionReasoning,
    compressionTriggerMessageId: activeSessionSnapshot.compressionTriggerMessageId,
    activeTool: activeSessionSnapshot.activeTool,
    completedTools: activeSessionSnapshot.completedTools,
    pendingEmojis: activeSessionSnapshot.pendingEmojis,
    error: activeSessionSnapshot.error,
    pendingAgentGate,
    isAgentGateReplying: activeSessionSnapshot.isAgentGateReplying,
    saveUserMessage,
    startChat,
    editChat,
    resendChat,
    stopChat,
    reset,
    beginStreaming,
    replyAgentGate
  }
}
