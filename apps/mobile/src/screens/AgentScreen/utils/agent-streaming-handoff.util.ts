import type { NativeChatLiveStream } from '@baishou/ui/native'
import type { AgentGatePartData, AgentStreamTimelineItem } from '@baishou/shared'

export interface AgentMarkdownPresentationStateInput {
  isStreaming: boolean
  isStreamBridgeActive: boolean
  streamPresentationLinger: boolean
  isMarkdownRevealing: boolean
  /** 仅用于稳住滚动锚点与末行容器，不得反向激活 Markdown 流式态 */
  holdLivePresentation?: boolean
}

/**
 * 判断伙伴气泡正文是否仍处于流式/渐显活跃期。
 *
 * `holdLivePresentation` 是渐显完成后的短暂滚动稳高窗口，不计入流式渐显活跃期；
 * 否则在缓冲清空后仍会向气泡传递 `isTextStreaming=true`，触发时间线卸载与二次逐字重播。
 */
export function isAgentMarkdownPresentationActive(
  input: AgentMarkdownPresentationStateInput
): boolean {
  return Boolean(
    input.isStreaming ||
    input.isStreamBridgeActive ||
    input.streamPresentationLinger ||
    input.isMarkdownRevealing
  )
}

export interface BuildPersistedAssistantRowLiveStreamInput {
  isLiveAssistantRow: boolean
  isStreaming: boolean
  isStreamBridgeActive: boolean
  markdownPresentationActive: boolean
  bubbleTextStreaming: boolean
  streamingThinkLoading: boolean
  streamingText: string
  streamingReasoning: string
  itemContent: string
  itemReasoning?: string
  liveTimeline: AgentStreamTimelineItem[]
  gateParts: AgentGatePartData[]
  activeToolDisplayName: string | null
  completedTools: NonNullable<NativeChatLiveStream['completedTools']>
  attachments?: NativeChatLiveStream['attachments']
  streamError?: string | null
  liveStreamError?: string | null
}

/**
 * 为已落库的末尾助手消息行构建流式覆盖层 `liveStream`：
 * - 仅在流仍活跃或流式缓冲尚未释放且渐显未完成时保持流式覆盖；
 * - 一旦渐显收尾完成或缓冲已释放，立即退出流式正文覆盖，让气泡稳定使用已落库 `parts`，
 *   杜绝空 `timeline` 覆盖已落库时间线导致的闪烁与整段重新逐字输出。
 */
export function buildPersistedAssistantRowLiveStream(
  input: BuildPersistedAssistantRowLiveStreamInput
): NativeChatLiveStream | undefined {
  if (!input.isLiveAssistantRow) return undefined

  const hasLiveStreamPayload = Boolean(
    input.isStreaming ||
    input.isStreamBridgeActive ||
    input.liveTimeline.length > 0 ||
    input.streamingText.trim().length > 0 ||
    input.streamingReasoning.trim().length > 0 ||
    input.activeToolDisplayName ||
    input.completedTools.length > 0
  )

  const activePresentation = input.markdownPresentationActive && hasLiveStreamPayload
  const resolvedError = input.streamError ?? input.liveStreamError ?? null
  const hasAuxiliaryLiveOverlay =
    input.gateParts.length > 0 || (input.attachments?.length ?? 0) > 0 || Boolean(resolvedError)

  if (!activePresentation && !hasAuxiliaryLiveOverlay) {
    return undefined
  }

  return {
    content: activePresentation
      ? input.streamingText.trim() || input.itemContent
      : input.itemContent,
    reasoning: activePresentation
      ? input.streamingReasoning.trim() || input.itemReasoning || ''
      : input.itemReasoning || '',
    isTextStreaming: activePresentation && input.bubbleTextStreaming,
    isThinkLoading: activePresentation && input.streamingThinkLoading,
    isThinkStreaming: activePresentation && Boolean(input.streamingReasoning.trim()),
    timeline: activePresentation ? input.liveTimeline : undefined,
    gateParts: input.gateParts,
    activeToolName: activePresentation ? input.activeToolDisplayName : null,
    completedTools: activePresentation ? input.completedTools : undefined,
    attachments: input.attachments,
    error: resolvedError
  }
}
