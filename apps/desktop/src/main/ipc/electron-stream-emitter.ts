import type { IStreamEmitter, StreamFinishPayload } from '@baishou/ai'
import {
  appendTimelineReasoning,
  appendTimelineText,
  appendTimelineToolStart,
  completeTimelineTool,
  logger,
  type AgentStreamTimelineItem
} from '@baishou/shared'

const SILENT_STICKER_TOOL_ID = 'emoji_send'

export interface QueuedMainStickerItem {
  emojiId: string
}

export interface ActiveMainStreamSnapshot {
  sessionId: string
  isStreaming: boolean
  text: string
  reasoning: string
  timeline: AgentStreamTimelineItem[]
  activeTool: { name: string; args: unknown; callId?: string } | null
  activeToolStartTime?: number
  completedTools: Array<{
    name: string
    startTime: number
    durationMs: number
    callId?: string
  }>
  pendingEmojis: QueuedMainStickerItem[]
}

const activeStreamSnapshots = new Map<string, ActiveMainStreamSnapshot>()
const pendingCancelHandlers = new Map<string, Set<() => void>>()

function registerPendingCancelHandler(sessionId: string, handler: () => void): void {
  let handlers = pendingCancelHandlers.get(sessionId)
  if (!handlers) {
    handlers = new Set()
    pendingCancelHandlers.set(sessionId, handlers)
  }
  handlers.add(handler)
}

function unregisterPendingCancelHandler(sessionId: string, handler: () => void): void {
  const handlers = pendingCancelHandlers.get(sessionId)
  if (!handlers) return
  handlers.delete(handler)
  if (handlers.size === 0) {
    pendingCancelHandlers.delete(sessionId)
  }
}

function cancelPendingHandlersForSession(sessionId?: string): void {
  if (!sessionId) {
    const allHandlers: Array<() => void> = []
    for (const handlers of pendingCancelHandlers.values()) {
      for (const handler of handlers) {
        allHandlers.push(handler)
      }
    }
    pendingCancelHandlers.clear()
    for (const handler of allHandlers) {
      handler()
    }
    return
  }

  const handlers = pendingCancelHandlers.get(sessionId)
  if (!handlers) return
  const snapshot = Array.from(handlers)
  pendingCancelHandlers.delete(sessionId)
  for (const handler of snapshot) {
    handler()
  }
}

function createInitialMainStreamSnapshot(sessionId: string): ActiveMainStreamSnapshot {
  return {
    sessionId,
    isStreaming: true,
    text: '',
    reasoning: '',
    timeline: [],
    activeTool: null,
    completedTools: [],
    pendingEmojis: []
  }
}

function ensureActiveMainStreamSnapshot(sessionId: string): ActiveMainStreamSnapshot {
  let snap = activeStreamSnapshots.get(sessionId)
  if (!snap) {
    snap = createInitialMainStreamSnapshot(sessionId)
    activeStreamSnapshots.set(sessionId, snap)
  }
  return snap
}

export function beginMainStreamSnapshot(sessionId: string): void {
  if (!sessionId) return
  cancelPendingHandlersForSession(sessionId)
  activeStreamSnapshots.set(sessionId, createInitialMainStreamSnapshot(sessionId))
}

export function clearMainStreamSnapshot(sessionId?: string): void {
  cancelPendingHandlersForSession(sessionId)
  if (!sessionId) {
    activeStreamSnapshots.clear()
    return
  }
  activeStreamSnapshots.delete(sessionId)
}

export function getActiveMainStreamSnapshot(sessionId: string): ActiveMainStreamSnapshot | null {
  if (!sessionId) return null
  return activeStreamSnapshots.get(sessionId) ?? null
}

function isSilentStickerTool(toolName: unknown): boolean {
  return toolName === SILENT_STICKER_TOOL_ID
}

/**
 * 从伙伴表情包静默工具入参中解析目标贴纸标识（兼容结构化对象与序列化 JSON 载荷）。
 */
function readSilentStickerToken(rawInput: unknown): QueuedMainStickerItem | null {
  if (rawInput && typeof rawInput === 'object') {
    const candidate = (rawInput as { emoji_id?: unknown }).emoji_id
    if (typeof candidate === 'string' && candidate.trim().length > 0) {
      return { emojiId: candidate.trim() }
    }
    return null
  }

  if (typeof rawInput === 'string') {
    const trimmed = rawInput.trim()
    if (!trimmed) return null
    if (trimmed.startsWith('{')) {
      try {
        const decoded = JSON.parse(trimmed) as { emoji_id?: unknown }
        if (typeof decoded?.emoji_id === 'string' && decoded.emoji_id.trim().length > 0) {
          return { emojiId: decoded.emoji_id.trim() }
        }
        return null
      } catch {
        return { emojiId: trimmed }
      }
    }
    return { emojiId: trimmed }
  }

  return null
}

function recordSnapshotToolStart(
  snap: ActiveMainStreamSnapshot,
  toolName: string,
  toolInput: unknown,
  callId: string
): void {
  if (isSilentStickerTool(toolName)) {
    const stickerItem = readSilentStickerToken(toolInput)
    if (stickerItem) {
      snap.pendingEmojis.push(stickerItem)
    }
    return
  }

  const startedAt = Date.now()
  snap.activeToolStartTime = startedAt
  snap.activeTool = { name: toolName, args: toolInput, callId }
  appendTimelineToolStart(snap.timeline, {
    callId,
    name: toolName,
    args: toolInput,
    startTime: startedAt
  })
}

function recordSnapshotToolCompletion(
  snap: ActiveMainStreamSnapshot,
  toolName: string,
  toolOutput: unknown,
  callId?: string
): void {
  if (isSilentStickerTool(toolName)) {
    return
  }

  const startedAt = snap.activeToolStartTime || Date.now()
  const elapsedMs = Date.now() - startedAt
  snap.completedTools.push({
    name: toolName,
    startTime: startedAt,
    durationMs: elapsedMs,
    callId
  })
  snap.activeTool = null
  completeTimelineTool(snap.timeline, { callId, name: toolName, result: toolOutput })
}

/** 桌面端流式 IPC 帧级合批窗口（16ms ≈ 60fps）：保持首帧零延迟快启，同时将高频 token IPC 削减 5x~15x */
export const DESKTOP_STREAM_IPC_COALESCE_MS = 16

interface PendingStreamFrame {
  text: string
  reasoning: string
  firstSent: boolean
  timer: ReturnType<typeof setTimeout> | null
}

export class ElectronStreamEmitter implements IStreamEmitter {
  private readonly pendingFrames = new Map<string, PendingStreamFrame>()
  private readonly cancelHandlers = new Map<string, () => void>()

  constructor(
    private readonly event: Electron.IpcMainInvokeEvent,
    private readonly coalesceMs: number = DESKTOP_STREAM_IPC_COALESCE_MS
  ) {}

  private safeSend(channel: string, payload: unknown) {
    if (this.event.sender && !this.event.sender.isDestroyed()) {
      this.event.sender.send(channel, payload)
    }
  }

  private discardPendingFrame(sessionId: string): void {
    const frame = this.pendingFrames.get(sessionId)
    if (frame) {
      if (frame.timer !== null) {
        clearTimeout(frame.timer)
        frame.timer = null
      }
      frame.text = ''
      frame.reasoning = ''
      this.pendingFrames.delete(sessionId)
    }
    const cancelHandler = this.cancelHandlers.get(sessionId)
    if (cancelHandler) {
      this.cancelHandlers.delete(sessionId)
      unregisterPendingCancelHandler(sessionId, cancelHandler)
    }
  }

  private getOrCreateFrame(sessionId: string): PendingStreamFrame {
    let frame = this.pendingFrames.get(sessionId)
    if (!frame) {
      frame = { text: '', reasoning: '', firstSent: false, timer: null }
      this.pendingFrames.set(sessionId, frame)
      const cancelHandler = () => {
        this.discardPendingFrame(sessionId)
      }
      this.cancelHandlers.set(sessionId, cancelHandler)
      registerPendingCancelHandler(sessionId, cancelHandler)
    }
    return frame
  }

  /**
   * 立即冲刷待合并的流式正文/思考分片（用于首帧快启、工具边界、流结束与测试）。
   * 同步更新 activeStreamSnapshots 与发送 IPC，保证水合快照与实际已发 IPC 水位严格一致、零重复字。
   */
  public flushPendingChunks(sessionId: string): void {
    const frame = this.pendingFrames.get(sessionId)
    if (!frame) return
    if (frame.timer !== null) {
      clearTimeout(frame.timer)
      frame.timer = null
    }
    const reasoning = frame.reasoning
    const text = frame.text
    frame.reasoning = ''
    frame.text = ''
    if (!reasoning && !text) return

    const snap = ensureActiveMainStreamSnapshot(sessionId)
    if (reasoning) {
      frame.firstSent = true
      snap.reasoning += reasoning
      appendTimelineReasoning(snap.timeline, reasoning)
      this.safeSend('agent:reasoning-chunk', { sessionId, chunk: reasoning })
    }
    if (text) {
      frame.firstSent = true
      snap.text += text
      appendTimelineText(snap.timeline, text)
      this.safeSend('agent:stream-chunk', { sessionId, chunk: text })
    }
  }

  private scheduleFrameFlush(sessionId: string, frame: PendingStreamFrame): void {
    if (this.coalesceMs <= 0 || !frame.firstSent) {
      this.flushPendingChunks(sessionId)
      return
    }
    if (frame.timer !== null) return
    frame.timer = setTimeout(() => {
      frame.timer = null
      this.flushPendingChunks(sessionId)
    }, this.coalesceMs)
  }

  sendChunk(sessionId: string, chunk: string) {
    const delta = chunk ?? ''
    ensureActiveMainStreamSnapshot(sessionId)
    if (!delta) return
    const frame = this.getOrCreateFrame(sessionId)
    // 若先前缓冲了思考段，先保持严格时序冲刷再累积正文
    if (frame.reasoning) {
      this.flushPendingChunks(sessionId)
    }
    frame.text += delta
    this.scheduleFrameFlush(sessionId, frame)
  }

  sendReasoningChunk(sessionId: string, chunk: string) {
    const delta = chunk ?? ''
    ensureActiveMainStreamSnapshot(sessionId)
    if (!delta) return
    const frame = this.getOrCreateFrame(sessionId)
    if (frame.text) {
      this.flushPendingChunks(sessionId)
    }
    frame.reasoning += delta
    this.scheduleFrameFlush(sessionId, frame)
  }

  sendToolStart(sessionId: string, name: string, args: unknown, toolCallId?: string) {
    this.flushPendingChunks(sessionId)
    logger.info(
      `[ElectronStreamEmitter] sendToolStart - sessionId=${sessionId}, name=${name}, callId=${toolCallId ?? ''}`
    )
    const snap = ensureActiveMainStreamSnapshot(sessionId)
    const callId =
      typeof toolCallId === 'string' && toolCallId.length > 0
        ? toolCallId
        : `tool-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
    recordSnapshotToolStart(snap, name, args, callId)
    this.safeSend('agent:tool-start', { sessionId, name, args, toolCallId: callId })
  }

  sendToolResult(sessionId: string, name: string, result: unknown, toolCallId?: string) {
    this.flushPendingChunks(sessionId)
    logger.info(
      `[ElectronStreamEmitter] sendToolResult - sessionId=${sessionId}, name=${name}, callId=${toolCallId ?? ''}`
    )
    const snap = ensureActiveMainStreamSnapshot(sessionId)
    recordSnapshotToolCompletion(snap, name, result, toolCallId)
    this.safeSend('agent:tool-result', { sessionId, name, result, toolCallId })
  }

  sendFinish(sessionId: string, payload: StreamFinishPayload) {
    this.flushPendingChunks(sessionId)
    this.discardPendingFrame(sessionId)
    logger.info(
      `[ElectronStreamEmitter] sendFinish - sessionId=${sessionId}, payload=${JSON.stringify(payload)}`
    )
    clearMainStreamSnapshot(sessionId)
    this.safeSend('agent:stream-finish', { sessionId, ...payload })
  }
}
