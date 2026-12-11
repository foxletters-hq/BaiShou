import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { View, StyleSheet, TouchableOpacity, Text, ImageBackground, Keyboard } from 'react-native'
import { AgentStreamingRevealScopeProvider, InputBar, ShimmerLoadingText } from '@baishou/ui/native'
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
import { AgentPersistedMessages, splitAgentChatRows } from './AgentPersistedMessages'
import {
  useAgentChatListComposer,
  useAgentChatLiveGateParts,
  useChatBackgroundMetaTone,
  useCombinedInputDockHeight
} from './useChatBackgroundMetaTone'
import { useSessionSwitchReveal } from './useSessionSwitchReveal'
import { buildPersistedAssistantRowLiveStream } from '../utils/agent-streaming-handoff.util'
import type { AgentChatListProps } from './agent-chat-list.types'

export type { AgentChatListProps } from './agent-chat-list.types'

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
  const { staticMessageItems, trailingAssistantMessage, hasStreamTailRow } = useMemo(
    () => splitAgentChatRows(p.chatRows, p.lastMessage?.id),
    [p.chatRows, p.lastMessage?.id]
  )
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
    flatListRef,
    layoutReadyRef,
    setListViewportHeight,
    handleListIntrinsicContentHeightChange,
    handleLoadMore,
    scrollToBottom,
    handleScrollBeginDrag,
    onInputDockHeightChange,
    onNewChatPress
  } = p
  const messagesLengthRef = useRef(p.messages.length)
  messagesLengthRef.current = p.messages.length
  const handleScrollViewLayout = useCallback(
    (event: { nativeEvent: { layout: { height: number } } }) => {
      const height = Math.ceil(event.nativeEvent.layout.height)
      if (height > 0) {
        setListViewportHeight((prev) => (prev === height ? prev : height))
      }
      if (!layoutReadyRef.current) {
        layoutReadyRef.current = true
        logAgentScrollEvent('layout_viewport_ready', {
          messagesCount: messagesLengthRef.current,
          viewportH: height
        })
      }
    },
    [layoutReadyRef, setListViewportHeight]
  )
  const handleInnerContentLayout = useCallback(
    (event: { nativeEvent: { layout: { y: number; height: number } } }) => {
      const { y, height } = event.nativeEvent.layout
      const totalHeight = Math.ceil(y + height)
      if (totalHeight > 0) handleListIntrinsicContentHeightChange(totalHeight)
    },
    [handleListIntrinsicContentHeightChange]
  )
  const handleLoadMorePress = useCallback(() => {
    void handleLoadMore()
  }, [handleLoadMore])
  const handleScrollToBottomPress = useCallback(() => {
    scrollToBottom(flatListRef, true)
  }, [flatListRef, scrollToBottom])
  const { handleGateSlotLayout, handleBaseDockHeightChange } = useCombinedInputDockHeight({
    inlineGateNode: p.inlineGateNode,
    hideComposerForGateInput: p.hideComposerForGateInput,
    onInputDockHeightChange
  })
  const [plusPanelSlotHeight, setPlusPanelSlotHeight] = useState(0)
  const handlePlusPanelSlotHeightChange = useCallback((next: number) => {
    const normalized = next > 0 ? Math.ceil(next) : 0
    setPlusPanelSlotHeight((prev) => (prev === normalized ? prev : normalized))
  }, [])
  const effectivePlusPanelSlotHeight = p.hideComposerForGateInput ? 0 : plusPanelSlotHeight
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
  const handleListBeginDrag = useCallback(
    (event?: Parameters<AgentChatListProps['handleScrollBeginDrag']>[0]) => {
      inputBarRef.current?.closePlusPanel?.()
      handleScrollBeginDrag(event)
    },
    [inputBarRef, handleScrollBeginDrag]
  )
  const { handleComposerSend, composerTopSlot, modelSelector } = useAgentChatListComposer(
    p,
    reasoningEffort
  )
  const liveGateParts = useAgentChatLiveGateParts(p.messages, p.currentSessionId)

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
  const chatBackgroundWrapperProps = useMemo(
    () =>
      p.resolvedChatBackgroundUri
        ? {
            source: { uri: p.resolvedChatBackgroundUri },
            resizeMode: 'cover' as const,
            imageStyle: styles.backgroundImageInner,
            blurRadius: p.chatBackgroundBlur,
            fadeDuration: 0
          }
        : {},
    [p.resolvedChatBackgroundUri, p.chatBackgroundBlur]
  )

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
              onLayout={handleScrollViewLayout}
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
                onLayout={handleInnerContentLayout}
              >
                {p.hasMore && p.showLoadMoreBanner ? (
                  <TouchableOpacity
                    style={[
                      styles.loadMore,
                      { borderColor: p.colors.borderSubtle, backgroundColor: p.colors.bgSurface }
                    ]}
                    onPress={handleLoadMorePress}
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

                <AgentPersistedMessages
                  messages={staticMessageItems}
                  chatUserProfile={p.chatUserProfile}
                  chatAiProfile={p.chatAiProfile}
                  isCompressing={p.isCompressing}
                  compressionPhase={p.compressionPhase}
                  compressionTriggerMessageId={
                    p.isCompressing ? p.compressionTriggerMessageId : null
                  }
                  compressionText={p.isCompressing ? p.compressionText : ''}
                  compressionReasoning={p.isCompressing ? p.compressionReasoning : ''}
                  IDLE_LIVE_COMPRESSION={p.IDLE_LIVE_COMPRESSION}
                  editingMessageId={p.editingMessageId}
                  editingRowRef={p.editingRowRef}
                  ttsPlayingMsgId={p.ttsPlayingMsgId}
                  chatBackgroundMetaTone={chatBackgroundMetaTone}
                  hasChatBackground={p.hasChatBackground}
                  handleRegenerate={p.handleRegenerate}
                  handleResend={p.handleResend}
                  handleEditMessage={p.handleEditMessage}
                  handleSaveAssistantEdit={p.handleSaveAssistantEdit}
                  handleDeleteMessage={p.handleDeleteMessage}
                  handleTtsReadAloud={p.handleTtsReadAloud}
                  handleShowContext={p.handleShowContext}
                  handleBranch={p.handleBranch}
                  handleBubbleEditingChange={p.handleBubbleEditingChange}
                />

                {trailingAssistantMessage
                  ? (() => {
                      const item = trailingAssistantMessage
                      const isLiveAssistantRow = p.liveAssistantActive || p.keepLiveRowAfterHold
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
                          key={liveAssistantRowKey}
                          ref={item.id === p.editingMessageId ? p.editingRowRef : undefined}
                          collapsable={false}
                          style={styles.bubble}
                        >
                          <AgentMessageRow
                            item={item}
                            chatUserProfile={p.chatUserProfile}
                            chatAiProfile={p.chatAiProfile}
                            isLiveCompressionAnchor={false}
                            liveCompression={p.IDLE_LIVE_COMPRESSION}
                            liveStream={rowLiveStream}
                            deferAssistantChrome={
                              isLiveAssistantRow && p.markdownPresentationActive
                            }
                            onRegenerate={() => p.handleRegenerate(item.id)}
                            onSaveEdit={(content) => p.handleSaveAssistantEdit(item.id, content)}
                            onCopy={() => Clipboard.setStringAsync(item.content)}
                            onDelete={() => p.handleDeleteMessage(item.id)}
                            onReadAloud={() => p.handleTtsReadAloud(item.content, item.id)}
                            isTtsPlaying={p.ttsPlayingMsgId === item.id}
                            onShowContext={() => p.handleShowContext(item)}
                            onBranch={() => p.handleBranch(item.id)}
                            onBubbleEditingChange={p.handleBubbleEditingChange}
                            invertMetaOverBackground={chatBackgroundMetaTone}
                            hasChatBackground={p.hasChatBackground}
                            retryDisabled={
                              p.isRetryActionBusy ||
                              p.isStreaming ||
                              p.isCompressing ||
                              p.markdownPresentationActive
                            }
                            error={p.streamError ?? null}
                          />
                        </View>
                      )
                    })()
                  : null}

                {hasStreamTailRow
                  ? !p.hasStreamingBody
                    ? p.renderStreamingDots(chatBackgroundMetaTone)
                    : (() => {
                        const tailItem: AgentMessageRowProps['item'] = {
                          id: LIVE_ASSISTANT_STREAM_KEY,
                          role: 'assistant',
                          content: p.streamingText,
                          reasoning: p.streamingReasoning,
                          timestamp: streamTailTimestampRef.current
                        }
                        const tailKey = trailingAssistantMessage
                          ? `${liveAssistantRowKey}:tail`
                          : liveAssistantRowKey
                        return (
                          <View key={tailKey} collapsable={false} style={styles.bubble}>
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
                      })()
                  : null}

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
            onPress={handleScrollToBottomPress}
            accessibilityRole="button"
            accessibilityLabel={p.t('agent.chat.scroll_to_bottom')}
            accessible={scrollButtonVisible}
          >
            <ChevronDown size={22} color={p.colors.textPrimary} strokeWidth={2.25} />
          </TouchableOpacity>
        </Animated.View>

        <Animated.View
          style={[
            styles.inputDock,
            effectivePlusPanelSlotHeight > 0 ? { bottom: -effectivePlusPanelSlotHeight } : null,
            p.inputDockAnimatedStyle
          ]}
          pointerEvents={p.isBubbleEditing ? 'none' : 'box-none'}
        >
          {p.inlineGateNode ? (
            <View onLayout={handleGateSlotLayout}>{p.inlineGateNode}</View>
          ) : null}
          <View
            style={p.hideComposerForGateInput ? styles.composerHiddenForGateInput : undefined}
            pointerEvents={p.hideComposerForGateInput ? 'none' : 'box-none'}
            importantForAccessibility={p.hideComposerForGateInput ? 'no-hide-descendants' : 'auto'}
          >
            <InputBar
              ref={p.inputBarRef}
              hasChatBackground={p.hasChatBackground}
              topSlot={composerTopSlot}
              contextUsage={p.contextUsage}
              onHeightChange={handleBaseDockHeightChange}
              plusPanelLiftSv={p.plusPanelLiftSv}
              onPlusPanelOpen={p.handlePlusPanelOpen}
              plusPanelSlotHeight={effectivePlusPanelSlotHeight}
              onPlusPanelSlotHeightChange={handlePlusPanelSlotHeightChange}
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
