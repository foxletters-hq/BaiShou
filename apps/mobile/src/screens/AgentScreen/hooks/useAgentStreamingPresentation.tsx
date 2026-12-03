import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { View } from 'react-native'
import Animated from 'react-native-reanimated'
import { splitAgentIdleGreetingLines } from '@baishou/shared'
import {
  STREAMING_INITIAL_STOCKPILE_CHARS,
  StreamingBubble,
  useIsAgentMarkdownRevealing
} from '@baishou/ui/native'
import { useAgentIdleGreeting } from '../../../hooks/useAgentIdleGreeting'
import {
  logAgentScrollEvent,
  logAgentUiEvent,
  setAgentScrollDebugContext
} from '../../../utils/agent-scroll-diagnostics'
import {
  HOLD_LIVE_PRESENTATION_MS,
  IDLE_LIVE_COMPRESSION,
  LIVE_ASSISTANT_STREAM_KEY
} from '../agent-screen.constants'
import { agentScreenStyles as styles } from '../agent-screen.styles'
import { AgentEmptyStateView } from '../components/AgentEmptyStateExtras'
import { isAgentMarkdownPresentationActive } from '../utils/agent-streaming-handoff.util'
import type { useAgentStream } from '../../../hooks/useAgentStream'

type Stream = ReturnType<typeof useAgentStream>

export function useAgentStreamingPresentation(deps: {
  currentSessionId: string | null
  messages: Array<{
    id: string
    role: string
    content?: string
    reasoning?: string
    toolInvocations?: unknown[]
    attachments?: unknown[]
  }>
  scrollOffsetRef: React.RefObject<number>
  isStreaming: Stream['isStreaming']
  isStreamBridgeActive: Stream['isStreamBridgeActive']
  streamPresentationLinger: Stream['streamPresentationLinger']
  isCompressing: Stream['isCompressing']
  compressionPhase: Stream['compressionPhase']
  compressionText: Stream['compressionText']
  compressionReasoning: Stream['compressionReasoning']
  compressionTriggerMessageId: Stream['compressionTriggerMessageId']
  streamingText: Stream['streamingText']
  streamingReasoning: Stream['streamingReasoning']
  timeline: Stream['timeline']
  activeTool: Stream['activeTool']
  completedTools: Stream['completedTools']
  activeToolDisplayName: string | null
  pendingEmojiAttachments: Array<{
    id: string
    fileName: string
    filePath: string
    isImage: boolean
    isPdf: boolean
  }>
  chatAiProfile: {
    name: string
    emoji?: string
    avatarPath?: string | null
    resolvedAvatarUri?: string | null
  }
  hasChatBackground: boolean
  beginContentHandoff: () => void
  finalizeContentHandoff: () => void
  listViewportHeight: number
  contentAnchorMinHeight: number | null | undefined
  listSpacerAnimatedStyle: object
  colors: { primary: string; textPrimary: string; textSecondary: string }
  t: (key: string, fallback?: string) => string
  streamError?: string | null
  isIndexing?: boolean
  isSessionLoading?: boolean
  onStarterPress?: (prompt: string) => void
}) {
  const {
    currentSessionId,
    messages,
    scrollOffsetRef,
    isStreaming,
    isStreamBridgeActive,
    streamPresentationLinger,
    isCompressing,
    streamingText,
    streamingReasoning,
    timeline,
    activeTool,
    completedTools,
    activeToolDisplayName,
    pendingEmojiAttachments,
    chatAiProfile,
    hasChatBackground,
    beginContentHandoff,
    finalizeContentHandoff,
    listViewportHeight,
    contentAnchorMinHeight,
    listSpacerAnimatedStyle,
    t,
    streamError,
    isIndexing,
    isSessionLoading = false,
    onStarterPress
  } = deps

  const [holdLivePresentation, setHoldLivePresentation] = useState(false)
  const [keepLiveRowAfterHold, setKeepLiveRowAfterHold] = useState(false)
  const isMarkdownRevealing = useIsAgentMarkdownRevealing(currentSessionId)

  const showStreamingFooter = isStreaming || isStreamBridgeActive || Boolean(streamError)

  const lastMessage = messages[messages.length - 1]
  /** 对齐桌面 AgentMessageList：助手已落库后改由列表 ChatBubble 展示，不再挂 Footer StreamingBubble */
  const assistantPersistedInList = useMemo(() => {
    if (lastMessage?.role !== 'assistant') return false
    return Boolean(
      lastMessage.content?.trim() ||
      lastMessage.reasoning?.trim() ||
      (lastMessage.toolInvocations?.length ?? 0) > 0 ||
      (lastMessage.attachments?.length ?? 0) > 0
    )
  }, [lastMessage])

  const showStreamingBubble = useMemo(() => {
    if (!showStreamingFooter) return false
    if (assistantPersistedInList) return false
    // 对齐桌面：流式/桥接期间占位（含重发后尚无 token 的空白阶段）
    if (
      isCompressing &&
      !streamingText.trim() &&
      !streamingReasoning.trim() &&
      timeline.length === 0 &&
      !activeTool &&
      completedTools.length === 0
    ) {
      return false
    }
    return true
  }, [
    showStreamingFooter,
    assistantPersistedInList,
    isCompressing,
    streamingText,
    streamingReasoning,
    timeline.length,
    activeTool,
    completedTools.length
  ])

  useEffect(() => {
    setAgentScrollDebugContext({
      sessionId: currentSessionId,
      messagesCount: messages.length,
      visibleMessagesCount: messages.length,
      isStreaming,
      isStreamBridgeActive,
      showStreamingFooter,
      showStreamingBubble,
      assistantPersistedInList
    })
  }, [
    currentSessionId,
    messages.length,
    isStreaming,
    isStreamBridgeActive,
    showStreamingFooter,
    showStreamingBubble,
    assistantPersistedInList
  ])

  const prevShowStreamingBubbleRef = useRef(showStreamingBubble)
  useEffect(() => {
    if (prevShowStreamingBubbleRef.current === showStreamingBubble) return
    logAgentScrollEvent('streaming_bubble_visibility', {
      showStreamingBubble,
      assistantPersistedInList,
      messagesCount: messages.length,
      offsetY: Math.round(scrollOffsetRef.current)
    })
    prevShowStreamingBubbleRef.current = showStreamingBubble
  }, [showStreamingBubble, assistantPersistedInList, messages.length, scrollOffsetRef])

  const prevShowStreamingFooterRef = useRef(showStreamingFooter)
  useEffect(() => {
    if (prevShowStreamingFooterRef.current === showStreamingFooter) return
    logAgentScrollEvent('footer_visibility', {
      showStreamingFooter,
      messagesCount: messages.length,
      offsetY: Math.round(scrollOffsetRef.current)
    })
    prevShowStreamingFooterRef.current = showStreamingFooter
  }, [showStreamingFooter, messages.length, scrollOffsetRef])

  /** 流式或渐显收尾期间保持流式文本态；holdLivePresentation 仅负责稳住滚动锚点，不再反向保持流式态 */
  const markdownPresentationActive = isAgentMarkdownPresentationActive({
    isStreaming,
    isStreamBridgeActive,
    streamPresentationLinger,
    isMarkdownRevealing,
    holdLivePresentation
  })

  /** 思考区左侧转圈：仅真实网络/桥接思考阶段；连接等待或流结束后渐显收尾不要冒充「深度思考中」 */
  const streamingThinkLoading = useMemo(() => {
    if (!isStreaming && !isStreamBridgeActive) return false
    const last = timeline[timeline.length - 1]
    if (last) return last.kind === 'reasoning'
    return Boolean(streamingReasoning.trim() && !streamingText.trim())
  }, [streamingReasoning, streamingText, isStreaming, isStreamBridgeActive, timeline])

  const streamingCompletedTools = useMemo(
    () =>
      completedTools.map((tool, idx) => ({
        name: tool.name,
        durationMs: tool.endTime && tool.startTime ? tool.endTime - tool.startTime : 0,
        result: tool.result,
        toolCallId: tool.toolCallId ?? `streaming-${tool.name}-${idx}`
      })),
    [completedTools]
  )

  const showStreamingTail = showStreamingBubble
  const liveAssistantActive =
    showStreamingFooter || streamPresentationLinger || holdLivePresentation || isMarkdownRevealing
  const hasVisibleStreamingText = isStreaming
    ? streamingText.trim().length >= STREAMING_INITIAL_STOCKPILE_CHARS
    : Boolean(streamingText.trim())
  const hasNonTextTimeline = useMemo(
    () => timeline.some((item) => item.kind !== 'text'),
    [timeline]
  )
  const hasStreamingBody = Boolean(
    hasVisibleStreamingText ||
    streamingReasoning.trim() ||
    hasNonTextTimeline ||
    activeTool ||
    completedTools.length > 0 ||
    pendingEmojiAttachments.length > 0
  )

  const chatRows = useMemo(() => {
    const rows: Array<
      { kind: 'message'; item: (typeof messages)[number] } | { kind: 'stream-tail' }
    > = messages.map((item) => ({ kind: 'message', item }))
    if (showStreamingTail) {
      rows.push({ kind: 'stream-tail' })
    }
    return rows
  }, [messages, showStreamingTail])

  const bubbleTextStreaming = markdownPresentationActive

  const liveStreamProps = useMemo(
    () => ({
      content: streamingText,
      reasoning: streamingReasoning,
      isTextStreaming: bubbleTextStreaming,
      isThinkLoading: streamingThinkLoading,
      isThinkStreaming: markdownPresentationActive && Boolean(streamingReasoning.trim()),
      timeline,
      activeToolName: activeToolDisplayName,
      completedTools: streamingCompletedTools,
      attachments: pendingEmojiAttachments.length > 0 ? pendingEmojiAttachments : undefined,
      error: streamError ?? null
    }),
    [
      streamingText,
      streamingReasoning,
      bubbleTextStreaming,
      streamingThinkLoading,
      markdownPresentationActive,
      timeline,
      activeToolDisplayName,
      streamingCompletedTools,
      pendingEmojiAttachments,
      streamError
    ]
  )

  const liveAssistantRowKey = currentSessionId
    ? `${LIVE_ASSISTANT_STREAM_KEY}:${currentSessionId}`
    : LIVE_ASSISTANT_STREAM_KEY

  /** 尚无正文时仅用 StreamingBubble 显示等待点；有内容后统一走 ChatBubble */
  const renderStreamingDots = useCallback(
    (metaTone?: 'light' | 'dark' | boolean) => (
      <View key={liveAssistantRowKey} collapsable={false} style={styles.bubble}>
        <StreamingBubble
          text=""
          reasoning=""
          isReasoning={streamingThinkLoading}
          isThinkStreaming={markdownPresentationActive && Boolean(streamingReasoning.trim())}
          isTextStreaming={bubbleTextStreaming}
          timeline={timeline}
          activeToolName={activeToolDisplayName}
          completedTools={streamingCompletedTools}
          attachments={pendingEmojiAttachments}
          aiProfile={chatAiProfile}
          invertMetaOverBackground={metaTone ?? hasChatBackground}
          hasChatBackground={hasChatBackground}
          error={streamError ?? null}
        />
      </View>
    ),
    [
      liveAssistantRowKey,
      bubbleTextStreaming,
      markdownPresentationActive,
      streamingReasoning,
      timeline,
      streamingThinkLoading,
      activeToolDisplayName,
      streamingCompletedTools,
      pendingEmojiAttachments,
      chatAiProfile,
      hasChatBackground,
      streamError
    ]
  )

  useEffect(() => {
    logAgentUiEvent('linger_change', { streamPresentationLinger })
  }, [streamPresentationLinger])

  useEffect(() => {
    logAgentUiEvent('live_assistant_active', { liveAssistantActive, hasStreamingBody })
  }, [liveAssistantActive, hasStreamingBody])

  const hadLingerInTurnRef = useRef(false)
  if (streamPresentationLinger) {
    hadLingerInTurnRef.current = true
  }

  useEffect(() => {
    if (isStreaming || isStreamBridgeActive) {
      hadLingerInTurnRef.current = false
      setHoldLivePresentation(true)
      setKeepLiveRowAfterHold(false)
    }
  }, [isStreaming, isStreamBridgeActive])

  useEffect(() => {
    if (isStreaming || isStreamBridgeActive || streamPresentationLinger || isMarkdownRevealing) {
      setHoldLivePresentation(true)
      return
    }
    if (!holdLivePresentation) return
    if (!hadLingerInTurnRef.current) {
      setHoldLivePresentation(false)
      return
    }
    const timer = setTimeout(() => setHoldLivePresentation(false), HOLD_LIVE_PRESENTATION_MS)
    return () => clearTimeout(timer)
  }, [
    isStreaming,
    isStreamBridgeActive,
    streamPresentationLinger,
    isMarkdownRevealing,
    holdLivePresentation
  ])

  const prevAssistantPersistedRef = useRef(assistantPersistedInList)
  const prevLingerRef = useRef(streamPresentationLinger)
  useLayoutEffect(() => {
    if (
      !prevAssistantPersistedRef.current &&
      assistantPersistedInList &&
      (isStreaming || isStreamBridgeActive || streamPresentationLinger)
    ) {
      beginContentHandoff()
      logAgentUiEvent('assistant_persisted', { messageId: lastMessage?.id })
    }
    prevAssistantPersistedRef.current = assistantPersistedInList
  }, [
    assistantPersistedInList,
    beginContentHandoff,
    isStreaming,
    isStreamBridgeActive,
    streamPresentationLinger,
    lastMessage?.id
  ])

  useLayoutEffect(() => {
    if (prevLingerRef.current && !streamPresentationLinger) {
      logAgentUiEvent('linger_end_chrome_show', { messageId: lastMessage?.id })
    }
    prevLingerRef.current = streamPresentationLinger
  }, [streamPresentationLinger, lastMessage?.id])

  const prevHoldLiveRef = useRef(holdLivePresentation)
  useLayoutEffect(() => {
    if (prevHoldLiveRef.current && !holdLivePresentation) {
      logAgentScrollEvent('hold_live_end_finalize_handoff', {
        offsetY: Math.round(scrollOffsetRef.current),
        messageId: lastMessage?.id,
        assistantPersistedInList,
        contentAnchorMinHeight: contentAnchorMinHeight ?? 0
      })
      finalizeContentHandoff()
    }
    prevHoldLiveRef.current = holdLivePresentation
  }, [
    holdLivePresentation,
    finalizeContentHandoff,
    scrollOffsetRef,
    lastMessage?.id,
    assistantPersistedInList,
    contentAnchorMinHeight
  ])

  const listContentStyle = useMemo(() => {
    const showEmptyState =
      !isStreaming && !isStreamBridgeActive && !isSessionLoading && messages.length === 0

    if (showEmptyState && listViewportHeight > 0) {
      // 空状态不再用 flex 撑满视口，避免输入栏升降时「开始和伙伴对话」跟着上下跑
      return styles.listContent
    }
    if (contentAnchorMinHeight != null) {
      return [styles.listContent, { minHeight: contentAnchorMinHeight }]
    }
    return styles.listContent
  }, [
    contentAnchorMinHeight,
    isSessionLoading,
    isStreamBridgeActive,
    isStreaming,
    listViewportHeight,
    messages.length
  ])

  const listFooter = useMemo(
    () => (
      <View>
        <Animated.View style={listSpacerAnimatedStyle} />
      </View>
    ),
    [listSpacerAnimatedStyle]
  )

  const emptyOffsetTop = useMemo(() => {
    if (listViewportHeight <= 0) return 56
    return Math.max(24, Math.round((listViewportHeight - 300) / 2) - 16)
  }, [listViewportHeight])

  const showIdleGreeting =
    !currentSessionId && messages.length === 0 && !isStreaming && !isStreamBridgeActive
  const idleGreeting = useAgentIdleGreeting(showIdleGreeting)

  const greetingLines = useMemo(
    () =>
      splitAgentIdleGreetingLines(
        showIdleGreeting ? idleGreeting : t('agent.chat.start_chat', '开始和伙伴对话')
      ),
    [showIdleGreeting, idleGreeting, t]
  )

  const renderEmptyState = useCallback(
    (metaTone?: 'light' | 'dark' | boolean) => (
      <AgentEmptyStateView
        emptyOffsetTop={emptyOffsetTop}
        chatAiProfile={chatAiProfile}
        greetingLines={greetingLines}
        showIdleGreeting={showIdleGreeting}
        hasChatBackground={hasChatBackground}
        metaTone={metaTone}
        t={t}
        currentSessionId={currentSessionId}
        isIndexing={isIndexing}
        onStarterPress={onStarterPress}
      />
    ),
    [
      emptyOffsetTop,
      chatAiProfile,
      greetingLines,
      showIdleGreeting,
      hasChatBackground,
      t,
      currentSessionId,
      isIndexing,
      onStarterPress
    ]
  )

  return {
    showStreamingBubble,
    showStreamingTail,
    liveAssistantActive,
    keepLiveRowAfterHold,
    hasStreamingBody,
    chatRows,
    liveStreamProps,
    markdownPresentationActive,
    bubbleTextStreaming,
    streamingThinkLoading,
    streamingCompletedTools,
    renderStreamingDots,
    listContentStyle,
    listFooter,
    renderEmptyState,
    IDLE_LIVE_COMPRESSION
  }
}
