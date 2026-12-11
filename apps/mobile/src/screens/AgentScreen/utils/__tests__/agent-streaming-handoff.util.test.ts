import { describe, expect, it } from 'vitest'
import {
  buildAssistantDisplayTimelineFromParts,
  groupStreamTimelineForDisplay,
  type AgentStreamTimelineItem
} from '@baishou/shared'
import {
  buildPersistedAssistantRowLiveStream,
  isAgentMarkdownPresentationActive
} from '../agent-streaming-handoff.util'

describe('agent-streaming-handoff.util', () => {
  const sampleText = '你好！今天过得怎么样？这里是一段测试伙伴输出结束后零闪烁交接的回复文本。'
  const liveTimeline: AgentStreamTimelineItem[] = [{ kind: 'text', text: sampleText }]
  const persistedParts = [{ type: 'text', data: { text: sampleText } }]

  it('does not keep markdownPresentationActive true during holdLivePresentation after reveal settles', () => {
    expect(
      isAgentMarkdownPresentationActive({
        isStreaming: true,
        isStreamBridgeActive: false,
        streamPresentationLinger: false,
        isMarkdownRevealing: false,
        holdLivePresentation: true
      })
    ).toBe(true)

    expect(
      isAgentMarkdownPresentationActive({
        isStreaming: false,
        isStreamBridgeActive: false,
        streamPresentationLinger: true,
        isMarkdownRevealing: true,
        holdLivePresentation: true
      })
    ).toBe(true)

    // 关键回归：渐显与 linger 均已结束、仅剩 holdLivePresentation 稳高窗口时，必须退出流式展示态
    expect(
      isAgentMarkdownPresentationActive({
        isStreaming: false,
        isStreamBridgeActive: false,
        streamPresentationLinger: false,
        isMarkdownRevealing: false,
        holdLivePresentation: true
      })
    ).toBe(false)
  })

  it('preserves live timeline during active reveal and cleanly drops liveStream once buffers clear in hold window', () => {
    // 1. 流已落库，但平滑渐显仍在进行中（缓冲尚未释放）
    const duringReveal = buildPersistedAssistantRowLiveStream({
      isLiveAssistantRow: true,
      isStreaming: false,
      isStreamBridgeActive: false,
      markdownPresentationActive: true,
      bubbleTextStreaming: true,
      streamingThinkLoading: false,
      streamingText: sampleText,
      streamingReasoning: '',
      itemContent: sampleText,
      liveTimeline,
      gateParts: [],
      activeToolDisplayName: null,
      completedTools: []
    })

    expect(duringReveal).toBeDefined()
    expect(duringReveal?.isTextStreaming).toBe(true)
    expect(groupStreamTimelineForDisplay(duringReveal?.timeline ?? [])).toEqual([
      { kind: 'text', key: 'text:0', text: sampleText }
    ])

    // 2. 渐显完成，进入 holdLivePresentation 稳高期，且 resetStreamingBuffers 已清空 timeline / streamingText
    const duringHoldAfterReset = buildPersistedAssistantRowLiveStream({
      isLiveAssistantRow: true,
      isStreaming: false,
      isStreamBridgeActive: false,
      markdownPresentationActive: false,
      bubbleTextStreaming: false,
      streamingThinkLoading: false,
      streamingText: '',
      streamingReasoning: '',
      itemContent: sampleText,
      liveTimeline: [],
      gateParts: [],
      activeToolDisplayName: null,
      completedTools: []
    })

    expect(duringHoldAfterReset).toBeUndefined()
    // 此时气泡直接读取已落库 parts，key 与流式期严格一致（text:0），不会卸载重挂触发二次逐字输出
    expect(buildAssistantDisplayTimelineFromParts(persistedParts)).toEqual([
      { kind: 'text', key: 'text:0', text: sampleText }
    ])
  })

  it('guards against empty buffer race even if markdownPresentationActive were still true after stream ends', () => {
    const raced = buildPersistedAssistantRowLiveStream({
      isLiveAssistantRow: true,
      isStreaming: false,
      isStreamBridgeActive: false,
      markdownPresentationActive: true,
      bubbleTextStreaming: true,
      streamingThinkLoading: false,
      streamingText: '',
      streamingReasoning: '',
      itemContent: sampleText,
      liveTimeline: [],
      gateParts: [],
      activeToolDisplayName: null,
      completedTools: []
    })

    expect(raced).toBeUndefined()
  })

  it('keeps auxiliary error or pending sticker attachments without forcing empty timeline stream overlay', () => {
    const withError = buildPersistedAssistantRowLiveStream({
      isLiveAssistantRow: true,
      isStreaming: false,
      isStreamBridgeActive: false,
      markdownPresentationActive: false,
      bubbleTextStreaming: false,
      streamingThinkLoading: false,
      streamingText: '',
      streamingReasoning: '',
      itemContent: sampleText,
      liveTimeline: [],
      gateParts: [],
      activeToolDisplayName: null,
      completedTools: [],
      streamError: 'Network interrupted'
    })

    expect(withError).toBeDefined()
    expect(withError?.isTextStreaming).toBe(false)
    expect(withError?.timeline).toBeUndefined()
    expect(withError?.error).toBe('Network interrupted')
  })
})
