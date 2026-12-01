import React, { useCallback, useEffect, useMemo, useRef } from 'react'
import { View, StyleSheet, TouchableOpacity, Text, ImageBackground, Keyboard } from 'react-native'
import { AgentStreamingRevealScopeProvider, InputBar, ShimmerLoadingText } from '@baishou/ui/native'
import {
  collectAgentGatePartDataForSurface,
  collectUnresolvedAgentGateRequestsForSurface,
  visibleAgentGateParts
} from '@baishou/shared'
import { selectResolvedLiveForSession, useAgentGateInboxStore } from '@baishou/store'
import { listPendingMobileAgentGate } from '../../../services/mobile-agent-gate.service'
import { mobileComposerDraftStorage } from '../../../lib/mobile-composer-draft.storage'
import Animated, { useAnimatedStyle, useSharedValue } from 'react-native-reanimated'
import { ChevronDown } from 'lucide-react-native'
import * as Clipboard from 'expo-clipboard'
import { AgentChatAppBar } from '../../../components/AgentChatAppBar'
import { AgentMessageRow, type AgentMessageRowProps } from '../../../components/AgentMessageRow'
import { AgentDrawerSwipeZone } from '../../../components/AgentDrawerSwipeZone'
import { logAgentScrollEvent } from '../../../utils/agent-scroll-diagnostics'
import { INPUT_DOCK_HEIGHT, LIVE_ASSISTANT_STREAM_KEY } from '../agent-screen.constants'
import { agentScreenStyles as styles } from '../agent-screen.styles'
import { AgentStickyCompactionHeader } from './AgentEmptyStateExtras'
import {
  useAgentChatListComposer,
  useChatBackgroundMetaTone,
  useCombinedInputDockHeight
} from './useChatBackgroundMetaTone'
import { useSessionSwitchReveal } from './useSessionSwitchReveal'
import { buildPersistedAssistantRowLiveStream } from '../utils/agent-streaming-handoff.util'
import type { AgentChatListProps } from './agent-chat-list.types'

export type { AgentChatListProps } from './agent-chat-list.types'

const EMPTY_GATE_PARTS: ReturnType<typeof visibleAgentGateParts> = []
const NOOP = () => {}

export const AgentChatList = React.memo(function AgentChatList(props: AgentChatListProps) {
  const p = props
  const liveAssistantRowKey = p.currentSessionId
    ? `${LIVE_ASSISTANT_STREAM_KEY}:${p.currentSessionId}`
    : LIVE_ASSISTANT_STREAM_KEY
  const { listRevealAnimatedStyle, showLoadingHint } = useSessionSwitchReveal({
    sessionId: p.currentSessionId,
    pendingSwitchSessionId: p.pendingSwitchSessionId,
    messagesCount: p.messages.length,
    isSessionLoading: Boolean(p.isSessionLoading),
    isStreaming: p.isStreaming,
    isCachedSessionSwitch: Boolean(p.isCachedSessionSwitch),
    scrollSettledSessionId: p.scrollSettledSessionId ?? null
  })
  const streamTailTimestampRef = useRef<Date>(new Date())
  const prevHasStreamTailRef = useRef(false)
  const hasStreamTailRow = p.chatRows[p.chatRows.length - 1]?.kind === 'stream-tail'
  if (hasStreamTailRow && !prevHasStreamTailRef.current) {
    streamTailTimestampRef.current = new Date()
  }
  prevHasStreamTailRef.current = hasStreamTailRow

  const chatBackgroundMetaTone = useChatBackgroundMetaTone({
    resolvedChatBackgroundUri: p.resolvedChatBackgroundUri,
    hasChatBackground: p.hasChatBackground,
    chatBackgroundOverlay: p.chatBackgroundOverlay,
    isDark: p.isDark
  })

  const reasoningEffort = p.reasoningEffort
  const {
    setDrawerOpen,
    setShowModelSwitcher,
    router,
    setShowShortcutSheet,
    setShowRecallSheet,
    inputBarRef,
    handleScrollBeginDrag,
    onInputDockHeightChange,
    onNewChatPress
  } = p
  const { handleGateSlotLayout, handleBaseDockHeightChange } = useCombinedInputDockHeight({
    inlineGateNode: p.inlineGateNode,
    hideComposerForGateInput: p.hideComposerForGateInput,
    onInputDockHeightChange
  })
  const handleMenuPress = useCallback(() => {
    inputBarRef.current?.closePlusPanel?.()
    setDrawerOpen(true)
  }, [inputBarRef, setDrawerOpen])
  const handleNewChatPress = useCallback(() => {
    inputBarRef.current?.closePlusPanelImmediate?.()
    onNewChatPress?.()
  }, [inputBarRef, onNewChatPress])
  const handleComposerBlocked = useCallback(() => {
    Keyboard.dismiss()
    inputBarRef.current?.blur?.()
    inputBarRef.current?.closePlusPanel?.()
    setShowModelSwitcher(true)
  }, [inputBarRef, setShowModelSwitcher])
  const handleManageShortcuts = useCallback(
    () => setShowShortcutSheet(true),
    [setShowShortcutSheet]
  )
  const handleRecall = useCallback(() => setShowRecallSheet(true), [setShowRecallSheet])
  const handleOpenTools = useCallback(() => router.push('/settings/agent-tools'), [router])
  const handleDismissPlusPanel = useCallback(() => {
    inputBarRef.current?.closePlusPanel?.()
  }, [inputBarRef])
  const handleListBeginDrag = useCallback(() => {
    inputBarRef.current?.closePlusPanel?.()
    handleScrollBeginDrag()
  }, [inputBarRef, handleScrollBeginDrag])
  const { handleComposerSend, composerTopSlot, modelSelector } = useAgentChatListComposer(
    p,
    reasoningEffort
  )
  const resolvedLive = useAgentGateInboxStore((state) =>
    selectResolvedLiveForSession(state, p.currentSessionId, 'companion')
  )
  useEffect(() => {
    const liveIds = new Set(
      listPendingMobileAgentGate(p.currentSessionId ?? undefined).map((item) => item.id)
    )
    for (const msg of p.messages ?? []) {
      for (const request of collectUnresolvedAgentGateRequestsForSurface(msg.parts, 'companion')) {
        if (!liveIds.has(request.id)) continue
        useAgentGateInboxStore.getState().upsertAsked(request, { respectTombstone: true })
      }
    }
  }, [p.messages, p.currentSessionId])

  const liveGateParts = useMemo(() => {
    const visible = visibleAgentGateParts(resolvedLive)
    if (visible.length === 0) return EMPTY_GATE_PARTS
    const persisted = new Set<string>()
    for (const msg of p.messages ?? []) {
      for (const data of collectAgentGatePartDataForSurface(msg.parts, 'companion')) {
        persisted.add(data.request.id)
      }
    }
    const filtered = visible.filter((item) => !persisted.has(item.request.id))
    return filtered.length === 0 ? EMPTY_GATE_PARTS : filtered
  }, [p.messages, resolvedLive])

  const tailLiveStream = useMemo(
    () => ({ ...p.liveStreamProps, gateParts: liveGateParts }),
    [p.liveStreamProps, liveGateParts]
  )

  const visibleMessageIds = useMemo(
    () => new Set((p.messages ?? []).map((m) => m.id)),
    [p.messages]
  )

  const scrollButtonVisible = p.showScrollButton && !p.isBubbleEditing
  const scrollButtonOpacity = useSharedValue(scrollButtonVisible ? 1 : 0)
  useEffect(() => {
    scrollButtonOpacity.value = scrollButtonVisible ? 1 : 0
  }, [scrollButtonOpacity, scrollButtonVisible])
  const scrollButtonVisibilityStyle = useAnimatedStyle(() => ({
    opacity: scrollButtonOpacity.value
  }))

  const ChatBackgroundWrapper = (
    p.resolvedChatBackgroundUri ? ImageBackground : View
  ) as typeof View
  const chatBackgroundWrapperProps = p.resolvedChatBackgroundUri
    ? {
        source: { uri: p.resolvedChatBackgroundUri },
        resizeMode: 'cover' as const,
        imageStyle: styles.backgroundImageInner,
        blurRadius: p.chatBackgroundBlur,
        fadeDuration: 0
      }
    : {}

  return (
    <ChatBackgroundWrapper
      key={p.userProfile.chatBackgroundPath ?? 'default-chat-bg'}
      style={styles.backgroundImage}
      {...chatBackgroundWrapperProps}
    >
      {p.resolvedChatBackgroundUri && p.chatBackgroundOverlay > 0 ? (
        <View
          pointerEvents="none"
          style={[
            StyleSheet.absoluteFillObject,
            {
              backgroundColor: p.isDark ? p.colors.bgSurfaceLowest : p.colors.inverseSurface,
              opacity: p.chatBackgroundOverlay / 100
            }
          ]}
        />
      ) : null}
      <View style={styles.container}>
        <AgentChatAppBar
          title={p.assistantDisplayName || p.t('nav.agent')}
          avatarUri={p.assistantAvatarUri ?? p.chatAiProfile?.resolvedAvatarUri}
          avatarPath={p.assistantAvatarPath}
          avatarEmoji={p.assistantEmoji}
          hasChatBackground={p.hasChatBackground}
          onMenuPress={handleMenuPress}
          onNewChatPress={handleNewChatPress}
        />

        <AgentDrawerSwipeZone
          enabled={p.drawerSwipeEnabled}
          drawerProgressSv={p.drawerProgressSv}
          drawerTargetSv={p.drawerTargetSv}
          onDragStart={p.onDrawerDragStart}
          onOpen={handleMenuPress}
        >
          <AgentStreamingRevealScopeProvider scopeKey={p.currentSessionId}>
            <Animated.ScrollView
              ref={p.flatListRef}
              style={styles.list}
              contentContainerStyle={p.listContentStyle}
              nestedScrollEnabled
              keyboardShouldPersistTaps="always"
              keyboardDismissMode="interactive"
              showsVerticalScrollIndicator={false}
              onTouchStart={handleDismissPlusPanel}
              onLayout={(event) => {
                const height = Math.ceil(event.nativeEvent.layout.height)
                if (height > 0) {
                  p.setListViewportHeight((prev) => (prev === height ? prev : height))
                }
                if (!p.layoutReadyRef.current) {
                  p.layoutReadyRef.current = true
                  logAgentScrollEvent('layout_viewport_ready', {
                    messagesCount: p.messages.length,
                    viewportH: height
                  })
                }
              }}
              onScroll={p.handleListScroll}
              onScrollBeginDrag={handleListBeginDrag}
              onScrollEndDrag={p.handleScrollEndDrag}
              onMomentumScrollBegin={p.handleMomentumScrollBegin}
              onMomentumScrollEnd={p.handleMomentumScrollEnd}
              onContentSizeChange={p.handleListContentSizeChange}
              scrollEventThrottle={16}
            >
              <Animated.View
                collapsable={false}
                style={[p.listKeyboardAnimatedStyle, listRevealAnimatedStyle]}
                onLayout={(event) => {
                  const { y, height } = event.nativeEvent.layout
                  const totalHeight = Math.ceil(y + height)
                  if (totalHeight > 0) p.handleListIntrinsicContentHeightChange(totalHeight)
                }}
              >
                {p.hasMore && p.showLoadMoreBanner ? (
                  <TouchableOpacity
                    style={[
                      styles.loadMore,
                      { borderColor: p.colors.borderSubtle, backgroundColor: p.colors.bgSurface }
                    ]}
                    onPress={() => void p.handleLoadMore()}
                    activeOpacity={0.75}
                  >
                    <Text style={[styles.loadMoreText, { color: p.colors.primary }]}>
                      {p.t('agent.chat.load_earlier_messages')}
                    </Text>
                  </TouchableOpacity>
                ) : null}

                <AgentStickyCompactionHeader
                  anchor={p.compactionAnchor}
                  visibleMessageIds={visibleMessageIds}
                />

                {!p.isStreaming &&
                !p.isStreamBridgeActive &&
                !p.isSessionLoading &&
                p.messages.length === 0
                  ? p.renderEmptyState(chatBackgroundMetaTone)
                  : null}

                {p.chatRows.map((row) => {
                  if (row.kind === 'stream-tail' && !p.hasStreamingBody) {
                    return p.renderStreamingDots(chatBackgroundMetaTone)
                  }

                  const item = row.kind === 'message' ? row.item : null
                  if (!item) {
                    const tailItem: AgentMessageRowProps['item'] = {
                      id: LIVE_ASSISTANT_STREAM_KEY,
                      role: 'assistant',
                      content: p.streamingText,
                      reasoning: p.streamingReasoning,
                      timestamp: streamTailTimestampRef.current
                    }
                    return (
                      <View key={liveAssistantRowKey} collapsable={false} style={styles.bubble}>
                        <AgentMessageRow
                          item={tailItem}
                          chatUserProfile={p.chatUserProfile}
                          chatAiProfile={p.chatAiProfile}
                          isLiveCompressionAnchor={false}
                          liveCompression={p.IDLE_LIVE_COMPRESSION}
                          liveStream={tailLiveStream}
                          deferAssistantChrome
                          onRegenerate={NOOP}
                          onCopy={NOOP}
                          onDelete={NOOP}
                          invertMetaOverBackground={chatBackgroundMetaTone}
                          hasChatBackground={p.hasChatBackground}
                          error={p.streamError ?? null}
                          retryDisabled
                        />
                      </View>
                    )
                  }

                  const msgWithCompaction: AgentMessageRowProps['item'] = item
                  const isLiveCompressionAnchor =
                    (p.compressionPhase === 'auto' || p.compressionPhase === 'manual') &&
                    p.compressionTriggerMessageId === item.id &&
                    p.isCompressing
                  const liveCompression = isLiveCompressionAnchor
                    ? {
                        phase: p.compressionPhase,
                        summary: p.compressionText,
                        reasoning: p.compressionReasoning,
                        isActive: p.isCompressing
                      }
                    : p.IDLE_LIVE_COMPRESSION

                  const isLastAssistant = item.role === 'assistant' && item.id === p.lastMessage?.id
                  const isLiveAssistantRow =
                    isLastAssistant && (p.liveAssistantActive || p.keepLiveRowAfterHold)
                  const rowKey = isLastAssistant ? liveAssistantRowKey : item.id
                  const rowLiveStream = buildPersistedAssistantRowLiveStream({
                    isLiveAssistantRow,
                    isStreaming: p.isStreaming,
                    isStreamBridgeActive: p.isStreamBridgeActive,
                    markdownPresentationActive: p.markdownPresentationActive,
                    bubbleTextStreaming: p.bubbleTextStreaming,
                    streamingThinkLoading: p.streamingThinkLoading,
                    streamingText: p.streamingText,
                    streamingReasoning: p.streamingReasoning,
                    itemContent: item.content,
                    itemReasoning: item.reasoning,
                    liveTimeline: p.liveStreamProps.timeline,
                    gateParts: liveGateParts,
                    activeToolDisplayName: p.activeToolDisplayName,
                    completedTools: p.liveStreamProps.completedTools,
                    attachments: p.liveStreamProps.attachments,
                    streamError: p.streamError,
                    liveStreamError: p.liveStreamProps.error
                  })

                  return (
                    <View
                      key={rowKey}
                      ref={item.id === p.editingMessageId ? p.editingRowRef : undefined}
                      collapsable={
                        item.id === p.editingMessageId || isLastAssistant || isLiveAssistantRow
                          ? false
                          : undefined
                      }
                      style={styles.bubble}
                    >
                      <AgentMessageRow
                        item={msgWithCompaction}
                        chatUserProfile={p.chatUserProfile}
                        chatAiProfile={p.chatAiProfile}
                        isLiveCompressionAnchor={isLiveCompressionAnchor}
                        liveCompression={liveCompression}
                        liveStream={rowLiveStream}
                        deferAssistantChrome={isLiveAssistantRow && p.markdownPresentationActive}
                        onRegenerate={() => p.handleRegenerate(item.id)}
                        onResend={
                          item.role === 'user' ? () => void p.handleResend(item.id) : undefined
                        }
                        onResendEdit={
                          item.role === 'user'
                            ? (content) => p.handleEditMessage(item.id, content)
                            : undefined
                        }
                        onSaveEdit={
                          item.role === 'assistant'
                            ? (content) => p.handleSaveAssistantEdit(item.id, content)
                            : undefined
                        }
                        onCopy={() => Clipboard.setStringAsync(item.content)}
                        onDelete={() => p.handleDeleteMessage(item.id)}
                        onReadAloud={
                          item.role === 'assistant'
                            ? () => p.handleTtsReadAloud(item.content, item.id)
                            : undefined
                        }
                        isTtsPlaying={p.ttsPlayingMsgId === item.id}
                        onShowContext={() => p.handleShowContext(item)}
                        onBranch={
                          item.role === 'assistant' ? () => p.handleBranch(item.id) : undefined
                        }
                        onBubbleEditingChange={p.handleBubbleEditingChange}
                        invertMetaOverBackground={chatBackgroundMetaTone}
                        hasChatBackground={p.hasChatBackground}
                        retryDisabled={
                          isLastAssistant
                            ? p.isRetryActionBusy ||
                              p.isStreaming ||
                              p.isCompressing ||
                              p.markdownPresentationActive
                            : false
                        }
                        error={isLastAssistant ? (p.streamError ?? null) : null}
                      />
                    </View>
                  )
                })}

                {p.listFooter}
              </Animated.View>
            </Animated.ScrollView>
          </AgentStreamingRevealScopeProvider>
          <ShimmerLoadingText
            visible={showLoadingHint}
            label={p.t('agent.chat.loading_session', '正在加载会话…')}
            bottomOffset={INPUT_DOCK_HEIGHT}
            hasChatBackground={p.hasChatBackground}
            metaTone={chatBackgroundMetaTone}
          />
        </AgentDrawerSwipeZone>

        <Animated.View
          pointerEvents={scrollButtonVisible ? 'box-none' : 'none'}
          importantForAccessibility={scrollButtonVisible ? 'auto' : 'no-hide-descendants'}
          style={[styles.scrollBtnWrap, p.scrollButtonAnimatedStyle, scrollButtonVisibilityStyle]}
        >
          <TouchableOpacity
            activeOpacity={0.78}
            style={[
              styles.scrollBtn,
              {
                backgroundColor: p.isDark ? p.colors.bgSurfaceHigh : p.colors.bgSurface,
                borderColor: p.colors.borderStrong
              }
            ]}
            onPress={() => p.scrollToBottom(p.flatListRef, true)}
            accessibilityRole="button"
            accessibilityLabel={p.t('agent.chat.scroll_to_bottom')}
            accessible={scrollButtonVisible}
          >
            <ChevronDown size={22} color={p.colors.textPrimary} strokeWidth={2.25} />
          </TouchableOpacity>
        </Animated.View>

        <Animated.View
          style={[styles.inputDock, p.inputDockAnimatedStyle]}
          pointerEvents={p.isBubbleEditing ? 'none' : 'auto'}
        >
          {p.inlineGateNode ? (
            <View onLayout={handleGateSlotLayout}>{p.inlineGateNode}</View>
          ) : null}
          <View
            style={p.hideComposerForGateInput ? styles.composerHiddenForGateInput : undefined}
            pointerEvents={p.hideComposerForGateInput ? 'none' : 'auto'}
            importantForAccessibility={p.hideComposerForGateInput ? 'no-hide-descendants' : 'auto'}
          >
            <InputBar
              ref={p.inputBarRef}
              hasChatBackground={p.hasChatBackground}
              topSlot={composerTopSlot}
              contextUsage={p.contextUsage}
              onHeightChange={handleBaseDockHeightChange}
              plusPanelLiftSv={p.plusPanelLiftSv}
              onSend={handleComposerSend}
              isLoading={p.isLoading || p.isStreaming}
              allowSendWhileLoading
              onStop={p.handleStop}
              composerBlocked={!p.hasConfiguredDialogueModel}
              onComposerBlocked={handleComposerBlocked}
              composerDraftKey={p.composerDraftKey}
              composerDraftStorage={mobileComposerDraftStorage}
              composerEnabled={!p.isBubbleEditing && !p.hideComposerForGateInput}
              reasoningEffort={reasoningEffort}
              modelSelector={modelSelector}
              onInputFocus={p.handleInputBarFocus}
              onInputBlur={p.handleInputBarBlur}
              shortcuts={p.shortcuts}
              assistantName={p.assistantDisplayName}
              onManageShortcuts={handleManageShortcuts}
              onRecall={handleRecall}
              onOpenTools={handleOpenTools}
              searchMode={p.searchMode}
              onToggleSearchMode={p.toggleSearchMode}
              ttsMode={p.ttsMode}
              onToggleTtsMode={p.toggleTtsMode}
            />
          </View>
        </Animated.View>
      </View>
    </ChatBackgroundWrapper>
  )
})
