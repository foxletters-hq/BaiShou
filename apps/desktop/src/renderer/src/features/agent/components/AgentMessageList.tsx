import React, { useMemo, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import {
  collectAgentGatePartDataForSurface,
  collectUnresolvedAgentGateRequestsForSurface,
  visibleAgentGateParts
} from '@baishou/shared'
import {
  StreamingBubble,
  CompanionAskInteractionProvider,
  resolveActiveToolDisplayName
} from '@baishou/ui'
import {
  selectResolvedLiveForSession,
  useAgentGateInboxStore,
  useSettingsStore
} from '@baishou/store'
import { useMessageActions } from '../hooks/useMessageActions'
import {
  buildContextDialogStateFromInvoke,
  buildLiveStickerAttachments
} from '../utils/agent-message-list.util'
import { resolvePersistedAssistantStreamError } from '../utils/persisted-streaming-assistant.util'
import { resolveCompanionStreamUi } from '../utils/companion-stream-ui.util'
import {
  PersistedMessageRow,
  renderPersistedCompactionBar,
  type PersistedCompactionRecord
} from './AgentPersistedMessageRow'
import styles from '../AgentScreen.module.css'

interface AgentMessageListProps {
  t: any
  sessionId: string | undefined
  chat: any
  stream: any
  scroll: any
  currentAssistant: any
  userProfile: any
  searchMode: boolean
  model: any
  tts: any
  setContextDialogState: (state: any) => void
  sessions: any[]
  loadSessions?: (reset: boolean, assistantId?: string) => void
}

const FALLBACK_MESSAGE_DATE = new Date(0)

const PersistedMessageRows = React.memo(function PersistedMessageRows(props: {
  visibleMessages: any[]
  sessionId: string | undefined
  compactionAnchor: { messageId: string; record: PersistedCompactionRecord } | null | undefined
  isCompressing: boolean
  compressionPhase: 'auto' | 'manual'
  compressionTriggerMessageId: string | null
  compressionText: string
  compressionReasoning: string
  bubbleUserProfile: { nickname: string; avatarPath?: string }
  bubbleAiProfile: { name: string; avatarPath?: string; emoji?: string }
  ttsPlayingMsgId: string | null
  lastAssistantMessageId: string | undefined
  lastMessageRole: string | undefined
  streamError: string | null
  showStreamingBubble: boolean
  actions: ReturnType<typeof useMessageActions>
  onShowContext: (bubbleMessage: any, sourceMsg: any) => void
}) {
  const {
    visibleMessages,
    sessionId,
    compactionAnchor,
    isCompressing,
    compressionPhase,
    compressionTriggerMessageId,
    compressionText,
    compressionReasoning,
    bubbleUserProfile,
    bubbleAiProfile,
    ttsPlayingMsgId,
    lastAssistantMessageId,
    lastMessageRole,
    streamError,
    showStreamingBubble,
    actions,
    onShowContext
  } = props

  const buildBubbleMessage = useCallback(
    (msg: any, attachments: any) => ({
      id: msg.id,
      sessionId: sessionId || 'default-session',
      role: (msg.role === 'user' ? 'user' : 'assistant') as 'user' | 'assistant',
      content: msg.content,
      reasoning: msg.reasoning,
      timestamp: msg.createdAt || FALLBACK_MESSAGE_DATE,
      toolInvocations: msg.toolInvocations,
      attachments,
      skillRefs: msg.skillRefs,
      parts: msg.parts,
      inputTokens: msg.inputTokens,
      outputTokens: msg.outputTokens,
      cacheReadInputTokens: msg.cacheReadInputTokens,
      cacheWriteInputTokens: msg.cacheWriteInputTokens,
      isReasoning: msg.isReasoning,
      costMicros: msg.costMicros
    }),
    [sessionId]
  )

  return (
    <>
      {visibleMessages.map((msg) => {
        const isLiveCompressionAnchor =
          (compressionPhase === 'auto' || compressionPhase === 'manual') &&
          compressionTriggerMessageId === msg.id &&
          isCompressing

        const persistedCompaction: PersistedCompactionRecord | null =
          msg.role === 'user' && msg.compactionRecord
            ? msg.compactionRecord
            : compactionAnchor?.messageId === msg.id
              ? compactionAnchor.record
              : null

        return (
          <PersistedMessageRow
            key={msg.id}
            msg={msg}
            buildBubbleMessage={buildBubbleMessage}
            bubbleUserProfile={bubbleUserProfile}
            bubbleAiProfile={bubbleAiProfile}
            isTtsPlaying={ttsPlayingMsgId === msg.id}
            persistedError={resolvePersistedAssistantStreamError({
              messageRole: msg.role,
              messageId: msg.id,
              lastAssistantMessageId,
              lastMessageRole,
              streamError,
              liveBubbleVisible: showStreamingBubble
            })}
            persistedCompaction={persistedCompaction}
            isLiveCompressionAnchor={isLiveCompressionAnchor}
            liveCompressionPhase={isLiveCompressionAnchor ? compressionPhase : 'auto'}
            liveCompressionText={isLiveCompressionAnchor ? compressionText : ''}
            liveCompressionReasoning={isLiveCompressionAnchor ? compressionReasoning : ''}
            actions={actions}
            onShowContext={onShowContext}
          />
        )
      })}
    </>
  )
})

/**
 * 封装 Agent 聊天界面的消息列表及其中各气泡的所有回调事件逻辑。
 */
export const AgentMessageList: React.FC<AgentMessageListProps> = ({
  t,
  sessionId,
  chat,
  stream,
  scroll,
  currentAssistant,
  userProfile,
  searchMode,
  model,
  tts,
  setContextDialogState,
  sessions,
  loadSessions
}) => {
  const webSearchEngine = useSettingsStore((s) => s.webSearchConfig?.webSearchEngine)
  const emojiConfig = useSettingsStore((s) => s.toolManagementConfig?.emojiConfig)
  const resolvedLive = useAgentGateInboxStore((state) =>
    selectResolvedLiveForSession(state, sessionId, 'companion')
  )
  const replyAgentGateRef = useRef(stream.replyAgentGate)
  replyAgentGateRef.current = stream.replyAgentGate
  const handleReplyAgentGate = useCallback((payload: any) => {
    void replyAgentGateRef.current?.(payload)
  }, [])
  useEffect(() => {
    let cancelled = false
    const listPending = window.api?.agentGate?.listPending
    if (!listPending) return
    void listPending(sessionId || undefined).then((pending) => {
      if (cancelled) return
      const liveIds = new Set((Array.isArray(pending) ? pending : []).map((item) => item.id))
      for (const msg of chat.messages ?? []) {
        for (const request of collectUnresolvedAgentGateRequestsForSurface(
          msg.parts,
          'companion'
        )) {
          if (!liveIds.has(request.id)) continue
          useAgentGateInboxStore.getState().upsertAsked(request, { respectTombstone: true })
        }
      }
    })
    return () => {
      cancelled = true
    }
  }, [chat.messages, sessionId])

  const persistedGateIds = useMemo(() => {
    const ids = new Set<string>()
    for (const msg of chat.messages ?? []) {
      for (const data of collectAgentGatePartDataForSurface(msg.parts, 'companion')) {
        ids.add(data.request.id)
      }
    }
    return ids
  }, [chat.messages])
  const liveGateParts = useMemo(
    () =>
      visibleAgentGateParts(resolvedLive).filter((item) => !persistedGateIds.has(item.request.id)),
    [persistedGateIds, resolvedLive]
  )

  const actions = useMessageActions({
    t,
    sessionId,
    chat,
    stream,
    model,
    tts,
    searchMode,
    currentAssistant,
    sessions,
    loadSessions
  })

  const latestContextParamsRef = useRef({ sessionId, searchMode, setContextDialogState })
  latestContextParamsRef.current = { sessionId, searchMode, setContextDialogState }

  const handleShowContext = useCallback(async (bubbleMessage: any, sourceMsg: any) => {
    const {
      sessionId: currentSessionId,
      searchMode: currentSearchMode,
      setContextDialogState: updateContextDialogState
    } = latestContextParamsRef.current
    if (!currentSessionId) return
    try {
      const result = await window.electron.ipcRenderer.invoke(
        'agent:get-context-at-message',
        currentSessionId,
        sourceMsg.id,
        currentSearchMode
      )
      updateContextDialogState(
        buildContextDialogStateFromInvoke({
          sessionId: currentSessionId,
          bubbleMessage,
          sourceMsg,
          result
        })
      )
    } catch (e) {
      console.error('[AgentMessageList] Failed to load context at message:', e)
    }
  }, [])

  const loadMoreLockRef = useRef(false)
  const [showLoadMoreButton, setShowLoadMoreButton] = useState(false)
  const LOAD_MORE_TOP_THRESHOLD_PX = 120

  const syncLoadMoreVisibility = useCallback(() => {
    const el = scroll.scrollRef.current
    if (!el || !chat.hasMore) {
      setShowLoadMoreButton(false)
      return
    }
    setShowLoadMoreButton(el.scrollTop < LOAD_MORE_TOP_THRESHOLD_PX)
  }, [chat.hasMore, scroll.scrollRef])

  const triggerLoadMore = useCallback(() => {
    if (!chat.hasMore || loadMoreLockRef.current) return
    const el = scroll.scrollRef.current
    loadMoreLockRef.current = true
    const prevHeight = el?.scrollHeight ?? 0
    const prevTop = el?.scrollTop ?? 0
    void chat.loadMore().finally(() => {
      requestAnimationFrame(() => {
        const pane = scroll.scrollRef.current
        if (pane) {
          pane.scrollTop = pane.scrollHeight - prevHeight + prevTop
        }
        loadMoreLockRef.current = false
        syncLoadMoreVisibility()
      })
    })
  }, [chat, scroll.scrollRef, syncLoadMoreVisibility])

  useEffect(() => {
    const el = scroll.scrollRef.current
    if (!el) return

    syncLoadMoreVisibility()
    el.addEventListener('scroll', syncLoadMoreVisibility, { passive: true })
    return () => el.removeEventListener('scroll', syncLoadMoreVisibility)
  }, [syncLoadMoreVisibility, chat.messages.length, sessionId, scroll.scrollRef])

  useLayoutEffect(() => {
    syncLoadMoreVisibility()
  }, [syncLoadMoreVisibility, chat.messages.length, stream.isStreaming, stream.isBridgeActive])

  const compactionAnchor = chat.compactionAnchor as
    | { messageId: string; record: PersistedCompactionRecord }
    | null
    | undefined

  const compactionAnchorVisible = useMemo(
    () =>
      compactionAnchor
        ? chat.messages.some((msg: { id: string }) => msg.id === compactionAnchor.messageId)
        : false,
    [compactionAnchor, chat.messages]
  )

  const activeToolDisplayName = useMemo(
    () => resolveActiveToolDisplayName(stream.activeTool, t, webSearchEngine),
    [stream.activeTool, webSearchEngine, t]
  )

  const liveStickerAttachments = useMemo(
    () => buildLiveStickerAttachments(stream.pendingEmojis, emojiConfig, currentAssistant),
    [stream.pendingEmojis, emojiConfig, currentAssistant]
  )

  const lastMessage = chat.messages[chat.messages.length - 1]
  const lastAssistantMessageId = useMemo(() => {
    for (let i = chat.messages.length - 1; i >= 0; i--) {
      if (chat.messages[i]?.role === 'assistant') return chat.messages[i].id
    }
    return undefined
  }, [chat.messages])
  const streamUi = resolveCompanionStreamUi({
    isStreaming: stream.isStreaming,
    isBridgeActive: stream.isBridgeActive,
    persistedMessageId: stream.persistedMessageId,
    isCompressing: stream.isCompressing,
    error: stream.error,
    lastMessage,
    text: stream.text,
    reasoning: stream.reasoning,
    timeline: stream.timeline,
    activeTool: stream.activeTool,
    completedToolsCount: stream.completedTools.length,
    liveGatePartsCount: liveGateParts.length
  })
  const hidePersistedLiveTurn = streamUi.hidePersistedLiveTurn
  const visibleMessages = useMemo(
    () => (hidePersistedLiveTurn ? chat.messages.slice(0, -1) : chat.messages),
    [chat.messages, hidePersistedLiveTurn]
  )
  const showStreamingBubble = streamUi.showStreamingBubble
  const bubbleUserProfile = useMemo(
    () => ({
      nickname: userProfile?.nickname || 'User',
      avatarPath: userProfile?.avatarPath
    }),
    [userProfile?.nickname, userProfile?.avatarPath]
  )
  const bubbleAiProfile = useMemo(
    () => ({
      name: currentAssistant?.name || 'AI',
      avatarPath: currentAssistant?.avatarPath,
      emoji: currentAssistant?.emoji
    }),
    [currentAssistant?.name, currentAssistant?.avatarPath, currentAssistant?.emoji]
  )

  return (
    <CompanionAskInteractionProvider
      pending={stream.pendingAgentGate ?? null}
      isReplying={Boolean(stream.isAgentGateReplying)}
      onReply={handleReplyAgentGate}
    >
      <div
        className={`${styles.messageList} ${userProfile?.chatBackgroundPath ? 'chat-over-background' : ''}`}
        ref={scroll.scrollRef}
      >
        <div className={styles.messageContent} ref={scroll.contentRef}>
          {showLoadMoreButton && (
            <button type="button" className={styles.loadMoreBanner} onClick={triggerLoadMore}>
              {t('agent.chat.load_earlier_messages', '加载更早对话')}
            </button>
          )}

          {compactionAnchor && !compactionAnchorVisible && (
            <div className={styles.compressionAnchor}>
              {renderPersistedCompactionBar(compactionAnchor.record)}
            </div>
          )}

          <PersistedMessageRows
            visibleMessages={visibleMessages}
            sessionId={sessionId}
            compactionAnchor={compactionAnchor}
            isCompressing={Boolean(stream.isCompressing)}
            compressionPhase={stream.isCompressing ? stream.compressionPhase : 'auto'}
            compressionTriggerMessageId={
              stream.isCompressing ? stream.compressionTriggerMessageId : null
            }
            compressionText={stream.isCompressing ? stream.compressionText : ''}
            compressionReasoning={stream.isCompressing ? stream.compressionReasoning : ''}
            bubbleUserProfile={bubbleUserProfile}
            bubbleAiProfile={bubbleAiProfile}
            ttsPlayingMsgId={tts.ttsPlayingMsgId ?? null}
            lastAssistantMessageId={lastAssistantMessageId}
            lastMessageRole={lastMessage?.role}
            streamError={stream.error}
            showStreamingBubble={showStreamingBubble}
            actions={actions}
            onShowContext={handleShowContext}
          />

          {showStreamingBubble ? (
            <StreamingBubble
              text={stream.text}
              reasoning={stream.reasoning}
              isReasoning={Boolean(stream.reasoning && !stream.text)}
              isTextStreaming={stream.isStreaming}
              activeToolName={activeToolDisplayName}
              completedTools={stream.completedTools}
              timeline={stream.timeline}
              gateParts={liveGateParts}
              attachments={liveStickerAttachments}
              error={stream.error}
              aiProfile={bubbleAiProfile}
            />
          ) : null}

          {chat.messages.length === 0 && !stream.isStreaming && !stream.isBridgeActive && (
            <div style={{ flex: 1 }} />
          )}
        </div>
      </div>
    </CompanionAskInteractionProvider>
  )
}
