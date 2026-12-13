import {
  createStreamingTextDisplayBuffer,
  type AgentGateRequest,
  type AgentStreamTimelineItem,
  type StreamingTextDisplayBuffer
} from '@baishou/shared'
import { useAgentGateInboxStore } from '@baishou/store'
import {
  bindGlobalStreamIpcListeners,
  clearAgentStreamIpcListeners
} from './agent-stream-ipc-listeners'
import {
  sanitizeSnapshotStickerQueue,
  type PendingEmoji,
  type QueuedStickerDispatch
} from './agent-stream-sticker.util'

export type { PendingEmoji, QueuedStickerDispatch }

export interface ToolExecution {
  name: string
  startTime: number
  durationMs: number
  callId?: string
}

export interface SessionStreamState {
  text: string
  reasoning: string
  /** 按发生顺序排列的思考 / 工具 / 正文流式时间线 */
  timeline: AgentStreamTimelineItem[]
  isStreaming: boolean
  isCompressing: boolean
  compressionPhase: 'auto' | 'manual'
  compressionText: string
  compressionReasoning: string
  compressionTriggerMessageId: string | null
  activeTool: { name: string; args: any; callId?: string } | null
  completedTools: ToolExecution[]
  /** 当前流轮次收集到的静默贴纸列表，正文输出结束后渲染于气泡尾部 */
  pendingEmojis: QueuedStickerDispatch[]
  error: string | null
  activeToolStartTime?: number
  isBridgeActive: boolean
  /** 刚落库的助手消息 ID，用于无缝过渡桥接，直到数据库消息列表刷新就绪 */
  persistedMessageId: string | null
  pendingAgentGate: AgentGateRequest | null
  isAgentGateReplying: boolean
}

/** 桌面端流式缓冲区立即透传全文，流式排版动画由渲染层统一承担 */
const DESKTOP_AGENT_STREAM_DISPLAY_OPTIONS = {
  immediate: true
} as const

const sessionStates: Record<string, SessionStreamState> = {}
export const sessionListeners: Record<string, Set<() => void>> = {}
const streamTextDisplayBuffers: Record<string, StreamingTextDisplayBuffer> = {}
const streamReasoningDisplayBuffers: Record<string, StreamingTextDisplayBuffer> = {}
const compressionTextDisplayBuffers: Record<string, StreamingTextDisplayBuffer> = {}
const compressionReasoningDisplayBuffers: Record<string, StreamingTextDisplayBuffer> = {}
/** 用户主动停止后忽略迟到的结束报错事件 */
const userStoppedSessions = new Set<string>()
const hydratingSessions = new Set<string>()
let silentBufferFlushDepth = 0

export function markAgentStreamUserStopped(sessionId: string | undefined): void {
  if (sessionId) userStoppedSessions.add(sessionId)
}

/**
 * 页面热重载或切换后从主进程拉取活跃流快照，确保未完成的对话流无缝续接。
 */
export async function hydrateSessionStreamFromMain(sessionId: string | undefined): Promise<void> {
  if (!sessionId || userStoppedSessions.has(sessionId) || hydratingSessions.has(sessionId)) return
  if (typeof window === 'undefined' || !window.electron?.ipcRenderer?.invoke) return

  hydratingSessions.add(sessionId)
  try {
    const snap = await window.electron.ipcRenderer.invoke('agent:get-active-stream', sessionId)
    if (!snap || !snap.isStreaming || userStoppedSessions.has(sessionId)) return

    if (typeof snap.text === 'string' && snap.text.length > 0) {
      const buf = ensureStreamTextDisplayBuffer(sessionId)
      if (snap.text.length > buf.getFullText().length) {
        buf.reset()
        buf.push(snap.text)
        buf.flush()
      }
    }
    if (typeof snap.reasoning === 'string' && snap.reasoning.length > 0) {
      const buf = ensureStreamReasoningDisplayBuffer(sessionId)
      if (snap.reasoning.length > buf.getFullText().length) {
        buf.reset()
        buf.push(snap.reasoning)
        buf.flush()
      }
    }

    const hydratedStickers = sanitizeSnapshotStickerQueue(snap.pendingEmojis)
    updateSessionState(sessionId, (state) => {
      state.isStreaming = true
      state.isBridgeActive = false
      if (typeof snap.text === 'string' && snap.text.length >= state.text.length) {
        state.text = snap.text
      }
      if (typeof snap.reasoning === 'string' && snap.reasoning.length >= state.reasoning.length) {
        state.reasoning = snap.reasoning
      }
      if (Array.isArray(snap.timeline) && snap.timeline.length >= state.timeline.length) {
        state.timeline = snap.timeline
      }
      if (snap.activeTool && !state.activeTool) {
        state.activeTool = snap.activeTool
        state.activeToolStartTime = snap.activeToolStartTime
      }
      if (
        Array.isArray(snap.completedTools) &&
        snap.completedTools.length >= state.completedTools.length
      ) {
        state.completedTools = snap.completedTools
      }
      if (hydratedStickers.length >= state.pendingEmojis.length) {
        state.pendingEmojis = hydratedStickers
      }
    })
  } catch {
    // 忽略测试环境或旧通道未注册时的调用异常
  } finally {
    hydratingSessions.delete(sessionId)
  }
}

function ensureStreamTextDisplayBuffer(sessionId: string): StreamingTextDisplayBuffer {
  if (!streamTextDisplayBuffers[sessionId]) {
    streamTextDisplayBuffers[sessionId] = createStreamingTextDisplayBuffer((text) => {
      updateSessionState(
        sessionId,
        (state) => {
          state.text = text
        },
        { notify: false }
      )
      notifySessionListeners(sessionId)
    }, DESKTOP_AGENT_STREAM_DISPLAY_OPTIONS)
  }
  return streamTextDisplayBuffers[sessionId]
}

function ensureStreamReasoningDisplayBuffer(sessionId: string): StreamingTextDisplayBuffer {
  if (!streamReasoningDisplayBuffers[sessionId]) {
    streamReasoningDisplayBuffers[sessionId] = createStreamingTextDisplayBuffer((text) => {
      updateSessionState(
        sessionId,
        (state) => {
          state.reasoning = text
        },
        { notify: false }
      )
      notifySessionListeners(sessionId)
    }, DESKTOP_AGENT_STREAM_DISPLAY_OPTIONS)
  }
  return streamReasoningDisplayBuffers[sessionId]
}

function ensureCompressionTextDisplayBuffer(sessionId: string): StreamingTextDisplayBuffer {
  if (!compressionTextDisplayBuffers[sessionId]) {
    compressionTextDisplayBuffers[sessionId] = createStreamingTextDisplayBuffer((text) => {
      updateSessionState(
        sessionId,
        (state) => {
          state.compressionText = text
        },
        { notify: false }
      )
      notifySessionListeners(sessionId)
    }, DESKTOP_AGENT_STREAM_DISPLAY_OPTIONS)
  }
  return compressionTextDisplayBuffers[sessionId]
}

function ensureCompressionReasoningDisplayBuffer(sessionId: string): StreamingTextDisplayBuffer {
  if (!compressionReasoningDisplayBuffers[sessionId]) {
    compressionReasoningDisplayBuffers[sessionId] = createStreamingTextDisplayBuffer((text) => {
      updateSessionState(
        sessionId,
        (state) => {
          state.compressionReasoning = text
        },
        { notify: false }
      )
      notifySessionListeners(sessionId)
    }, DESKTOP_AGENT_STREAM_DISPLAY_OPTIONS)
  }
  return compressionReasoningDisplayBuffers[sessionId]
}

export function resetStreamDisplayBuffers(sessionId: string): void {
  ensureStreamTextDisplayBuffer(sessionId).reset()
  ensureStreamReasoningDisplayBuffer(sessionId).reset()
}

export function flushStreamDisplayBuffers(sessionId: string, options?: { silent?: boolean }): void {
  if (options?.silent) silentBufferFlushDepth += 1
  try {
    streamTextDisplayBuffers[sessionId]?.flush()
    streamReasoningDisplayBuffers[sessionId]?.flush()
  } finally {
    if (options?.silent) silentBufferFlushDepth -= 1
  }
}

export function resetCompressionDisplayBuffers(sessionId: string): void {
  compressionTextDisplayBuffers[sessionId]?.reset()
  compressionReasoningDisplayBuffers[sessionId]?.reset()
}

export function flushCompressionDisplayBuffers(
  sessionId: string,
  options?: { silent?: boolean }
): void {
  if (options?.silent) silentBufferFlushDepth += 1
  try {
    compressionTextDisplayBuffers[sessionId]?.flush()
    compressionReasoningDisplayBuffers[sessionId]?.flush()
  } finally {
    if (options?.silent) silentBufferFlushDepth -= 1
  }
}

export function clearCompressionStreamState(state: SessionStreamState): void {
  state.isCompressing = false
  state.compressionText = ''
  state.compressionReasoning = ''
  state.compressionTriggerMessageId = null
}

export function clearStreamBridgeState(state: SessionStreamState): void {
  state.isBridgeActive = false
  state.persistedMessageId = null
  state.text = ''
  state.reasoning = ''
  state.timeline = []
  state.completedTools = []
  state.activeTool = null
  state.activeToolStartTime = undefined
  state.pendingEmojis = []
  state.pendingAgentGate = null
  state.isAgentGateReplying = false
}

/** 数据库消息列表刷新完成后清除桥接态，避免流式气泡与持久化气泡重叠显示 */
export function clearStreamBridgeForSession(sessionId: string): void {
  if (sessionStates[sessionId]?.isStreaming) return
  resetStreamDisplayBuffers(sessionId)
  useAgentGateInboxStore.getState().clearResolvedLiveForSession(sessionId)
  updateSessionState(sessionId, (state) => {
    clearStreamBridgeState(state)
  })
}

/** 对话调用结束后的幂等本地收尾（保留桥接内容供列表刷新过渡） */
export function finishStreamingSession(sessionId: string): void {
  flushStreamDisplayBuffers(sessionId, { silent: true })
  flushCompressionDisplayBuffers(sessionId, { silent: true })
  updateSessionState(sessionId, (state) => {
    state.isStreaming = false
    state.isCompressing = false
    state.activeTool = null
    const hasContent = Boolean(
      state.text.trim() || state.reasoning.trim() || state.timeline.length > 0
    )
    if (!state.isBridgeActive) {
      state.isBridgeActive = hasContent
    }
  })
}

export function getOrCreateSessionState(sessionId: string): SessionStreamState {
  if (!sessionStates[sessionId]) {
    sessionStates[sessionId] = {
      text: '',
      reasoning: '',
      timeline: [],
      isStreaming: false,
      isCompressing: false,
      compressionPhase: 'auto',
      compressionText: '',
      compressionReasoning: '',
      compressionTriggerMessageId: null,
      activeTool: null,
      completedTools: [],
      pendingEmojis: [],
      error: null,
      isBridgeActive: false,
      persistedMessageId: null,
      pendingAgentGate: null,
      isAgentGateReplying: false
    }
  }
  if (!Array.isArray(sessionStates[sessionId].timeline)) {
    sessionStates[sessionId].timeline = []
  }
  return sessionStates[sessionId]
}

function notifySessionListeners(sessionId: string) {
  if (silentBufferFlushDepth > 0) return
  if (sessionListeners[sessionId]) {
    sessionListeners[sessionId].forEach((listener) => listener())
  }
}

export function updateSessionState(
  sessionId: string,
  updater: (state: SessionStreamState) => void,
  options?: { notify?: boolean }
) {
  const state = getOrCreateSessionState(sessionId)
  updater(state)
  if (options?.notify === false) {
    return
  }
  notifySessionListeners(sessionId)
}

let globalStreamIpcRegistered = false

export function ensureGlobalStreamIpcListeners(): void {
  if (globalStreamIpcRegistered) return
  if (typeof window === 'undefined' || !window.electron?.ipcRenderer) return

  bindGlobalStreamIpcListeners({
    sessionStates,
    userStoppedSessions,
    updateSessionState,
    ensureStreamTextDisplayBuffer,
    ensureStreamReasoningDisplayBuffer,
    ensureCompressionTextDisplayBuffer,
    ensureCompressionReasoningDisplayBuffer,
    getStreamFullTexts: (sessionId) => ({
      fullText: streamTextDisplayBuffers[sessionId]?.getFullText() ?? '',
      fullReasoning: streamReasoningDisplayBuffers[sessionId]?.getFullText() ?? ''
    }),
    resetStreamDisplayBuffers,
    flushStreamDisplayBuffers,
    resetCompressionDisplayBuffers,
    flushCompressionDisplayBuffers,
    clearStreamBridgeState,
    hydrateSessionStreamFromMain
  })

  void import('../agent-gate-inbox-bridge')
    .then((m) => m.ensureDesktopAgentGateInboxBridge())
    .catch(() => {})
  globalStreamIpcRegistered = true
}

/** 切换小窝或存储根目录后清空所有会话的瞬态流式状态、错误提示与未决确认态 */
export function clearAllAgentStreamStates(): void {
  const affectedSessionIds = new Set<string>([
    ...Object.keys(sessionStates),
    ...Object.keys(sessionListeners)
  ])

  for (const key of Object.keys(streamTextDisplayBuffers)) {
    streamTextDisplayBuffers[key]?.reset()
    delete streamTextDisplayBuffers[key]
  }
  for (const key of Object.keys(streamReasoningDisplayBuffers)) {
    streamReasoningDisplayBuffers[key]?.reset()
    delete streamReasoningDisplayBuffers[key]
  }
  for (const key of Object.keys(compressionTextDisplayBuffers)) {
    compressionTextDisplayBuffers[key]?.reset()
    delete compressionTextDisplayBuffers[key]
  }
  for (const key of Object.keys(compressionReasoningDisplayBuffers)) {
    compressionReasoningDisplayBuffers[key]?.reset()
    delete compressionReasoningDisplayBuffers[key]
  }
  for (const key of Object.keys(sessionStates)) {
    delete sessionStates[key]
  }
  userStoppedSessions.clear()
  hydratingSessions.clear()

  for (const sessionId of affectedSessionIds) {
    notifySessionListeners(sessionId)
  }
}

/** @internal 仅供单测重置模块级 IPC 注册态与缓冲池 */
export function __resetAgentStreamIpcForTests(): void {
  if (typeof window !== 'undefined' && window.electron?.ipcRenderer) {
    clearAgentStreamIpcListeners(window.electron.ipcRenderer)
  }
  globalStreamIpcRegistered = false
  for (const key of Object.keys(sessionStates)) delete sessionStates[key]
  for (const key of Object.keys(sessionListeners)) delete sessionListeners[key]
  for (const key of Object.keys(streamTextDisplayBuffers)) delete streamTextDisplayBuffers[key]
  for (const key of Object.keys(streamReasoningDisplayBuffers)) {
    delete streamReasoningDisplayBuffers[key]
  }
  for (const key of Object.keys(compressionTextDisplayBuffers)) {
    delete compressionTextDisplayBuffers[key]
  }
  for (const key of Object.keys(compressionReasoningDisplayBuffers)) {
    delete compressionReasoningDisplayBuffers[key]
  }
  userStoppedSessions.clear()
}
