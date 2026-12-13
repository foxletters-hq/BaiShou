import type { MutableRefObject } from 'react'
import type { AgentStreamTimelineItem, StreamingTextDisplayBuffer } from '@baishou/shared'
import type { useBaishou } from '../providers/BaishouProvider'

export const MOBILE_AGENT_STREAM_DISPLAY_OPTIONS = {
  immediate: true
} as const

export const STREAM_PRESENTATION_LINGER_MS = 60
export const STREAM_BUFFER_HOLD_AFTER_LINGER_MS = 120
export const STREAM_ZERO_OUTPUT_NETWORK_RETRIES = 2

export interface TokenUsage {
  inputTokens: number
  outputTokens: number
  cacheReadInputTokens: number
  cacheWriteInputTokens: number
  totalCostMicros: number
}

export interface ToolCallInfo {
  name: string
  startTime: number
  endTime?: number
  result?: unknown
  toolCallId?: string
}

/**
 * 流式对话期间由静默贴纸工具排入的待展示贴纸条目。
 */
export interface QueuedStreamStickerItem {
  emojiId: string
}

/** 保持对外类型导出兼容别名 */
export type PendingEmoji = QueuedStreamStickerItem

export type RefreshSessionMessagesFn = (
  sessionId: string,
  options?: {
    preserveWindow?: boolean
    retryCount?: number
    waitForLatestUsage?: boolean
    commitToUi?: boolean
  }
) => Promise<boolean>

export type StartAgentChatFn = NonNullable<ReturnType<typeof useBaishou>['startAgentChat']>
export type AgentStreamOverrides = NonNullable<Parameters<StartAgentChatFn>[3]>

export interface AgentStreamRefs {
  searchModeRef: MutableRefObject<boolean | undefined>
  streamAbortRef: MutableRefObject<(() => void) | null>
  retryEpochRef: MutableRefObject<number>
  activeToolRef: MutableRefObject<ToolCallInfo | null>
  currentSessionIdRef: MutableRefObject<string | null>
  /** 当前持有流式输出/桥接展示权的会话 ID，用于跨会话切换时严格隔离 UI 态 */
  streamingSessionIdRef?: MutableRefObject<string | null>
  /** 当前正在执行上下文压缩的会话 ID，避免切去其他会话时残留压缩态或丢弃完成事件 */
  compressingSessionIdRef?: MutableRefObject<string | null>
  streamingTextDisplayRef: MutableRefObject<StreamingTextDisplayBuffer | null>
  streamingReasoningDisplayRef: MutableRefObject<StreamingTextDisplayBuffer | null>
  timelineRef: MutableRefObject<AgentStreamTimelineItem[]>
  compressionTextDisplayRef: MutableRefObject<StreamingTextDisplayBuffer | null>
  compressionReasoningDisplayRef: MutableRefObject<StreamingTextDisplayBuffer | null>
  streamFinalizeLockRef: MutableRefObject<string | null>
  finishStreamPassRef: MutableRefObject<number>
  isStreamingRef: MutableRefObject<boolean>
  isScreenFocusedRef?: MutableRefObject<boolean>
  isStreamBridgeActiveRef: MutableRefObject<boolean>
  streamPresentationLingerRef: MutableRefObject<boolean>
  reloadInFlightRef: MutableRefObject<Promise<boolean> | null>
  retryActionInFlightRef: MutableRefObject<boolean>
  pendingRetryReleaseEpochRef: MutableRefObject<number | null>
  userStoppedStreamRef: MutableRefObject<boolean>
  streamBridgeReleaseTimerRef: MutableRefObject<ReturnType<typeof setTimeout> | null>
  streamPresentationLingerTimerRef: MutableRefObject<ReturnType<typeof setTimeout> | null>
  streamBufferHoldTimerRef: MutableRefObject<ReturnType<typeof setTimeout> | null>
  streamAttemptErrorRef: MutableRefObject<string | null>
  completedToolsCountRef: MutableRefObject<number>
  finishStreamInFlightRef: MutableRefObject<Promise<void> | null>
}

export const EMPTY_TOKEN_USAGE: TokenUsage = {
  inputTokens: 0,
  outputTokens: 0,
  cacheReadInputTokens: 0,
  cacheWriteInputTokens: 0,
  totalCostMicros: 0
}

export interface UseAgentStreamActionsOptions {
  refs: AgentStreamRefs
  currentSessionId: string | null
  currentProviderId: string | null
  currentModelId: string | null
  bumpReloadEpoch?: () => void
  onModelRequired?: () => void
  onInvalidateSessionMessages?: (sessionId: string) => void
  onPatchCachedMessage?: (sessionId: string, messageId: string, newContent: string) => boolean
  setIsStreaming?: (value: boolean) => void
  setStreamingSessionId?: (sessionId: string | null) => void
  setCompressingSessionId?: (sessionId: string | null) => void
  resetStreamingBuffers?: () => void
  setStreamError: (value: string | null) => void
  setIsCompressing: (value: boolean) => void
  setCompressionText: (value: string) => void
  setCompressionReasoning: (value: string) => void
  setCompressionTriggerMessageId: (value: string | null) => void
  keepPartialOutputAfterUserStop: () => void
  resetCompressionBuffers: () => void
  interruptActiveStream: () => void
  finishStream: (
    sessionId: string,
    options?: { waitForLatestUsage?: boolean; releaseRetryEpoch?: number }
  ) => Promise<void>
  reloadMessagesFromDb: RefreshSessionMessagesFn
  truncateSessionAndSyncUi: (
    sessionId: string,
    cutoffOrderIndex: number,
    epoch: number
  ) => Promise<boolean>
  streamFromExistingUserMessage: (
    sessionId: string,
    userMessage: { id: string; content: string; attachments?: unknown[] },
    options?: { retryReleaseEpoch?: number }
  ) => Promise<void>
}
