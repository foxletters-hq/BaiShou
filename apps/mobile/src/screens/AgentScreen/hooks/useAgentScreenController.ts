import { useRef, useEffect, useCallback, useState, useMemo } from 'react'
import { useRouter, useFocusEffect } from 'expo-router'
import { useIsFocused } from '@react-navigation/native'
import { type WebSearchConfig } from '@baishou/shared'
import { DEFAULT_WEB_SEARCH_CONFIG } from '@baishou/database'
import Animated, { useAnimatedRef, useSharedValue } from 'react-native-reanimated'
import {
  type InputBarRef,
  type RecallItem,
  useNativeTheme,
  useNativeToast
} from '@baishou/ui/native'
import { useAgentComposerExtras } from './useAgentComposerExtras'
import { useAgentStore } from '@baishou/store'
import { useTranslation } from 'react-i18next'
import { useBottomTabBarHeight } from '@react-navigation/bottom-tabs'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { useBaishou } from '../../../providers/BaishouProvider'
import { useAgentUI } from '../../../hooks/useAgentUI'
import { useAgentChatKeyboardInsets } from '../../../hooks/useAgentChatKeyboardInsets'
import { useAgentChatScroll } from '../../../hooks/useAgentChatScroll'
import { useMobilePendingQueue } from '../../../hooks/useMobilePendingQueue'
import { usePersistedSharedMemoryLookback } from '../../../hooks/usePersistedSharedMemoryLookback'
import { usePersistedSharedMemoryCopyPrefix } from '../../../hooks/usePersistedSharedMemoryCopyPrefix'
import { useSharedMemoryCopyPreview } from '../../../hooks/useSharedMemoryCopyPreview'
import { INPUT_DOCK_HEIGHT } from '../agent-screen.constants'
import { excludePendingQueuedUserMessages } from '../components/MobileComposerRuntimeQueueBar'
import { useAgentBubbleEdit } from './useAgentBubbleEdit'
import { useAgentPendingEmojis } from './useAgentPendingEmojis'
import { useAgentContextDialog } from './useAgentContextDialog'
import { useAgentScreenPreferences } from './useAgentScreenPreferences'
import { useAgentStreamingPresentation } from './useAgentStreamingPresentation'
import { useAgentListScrollHandlers } from './useAgentListScroll'
import { useAgentScreenSession } from './useAgentScreenSession'
import { useAgentScreenChatProfiles } from './useAgentScreenChatProfiles'
import { useAgentScreenInteractions } from './useAgentScreenInteractions'
import { useAgentDrawerFocusReset } from './useAgentDrawerFocusReset'
import { formatRecallInjection } from '../utils/format-recall-injection'

export function useAgentScreenController() {
  const router = useRouter()
  const { t, i18n } = useTranslation()
  const tr = useCallback(
    (key: string, fallback?: string) => String(t(key, { defaultValue: fallback ?? key })),
    [t]
  )
  const isLoading = useAgentStore((s) => s.isLoading)
  const searchMode = useAgentStore((s) => s.searchMode)
  const toggleSearchMode = useAgentStore((s) => s.toggleSearchMode)
  const { colors, isDark } = useNativeTheme()
  const tabBarHeight = useBottomTabBarHeight()
  const { bottom: bottomInset } = useSafeAreaInsets()
  const [isBubbleEditing, setIsBubbleEditing] = useState(false)
  const { lookbackMonths: recallLookbackMonths, setLookbackMonths: setRecallLookbackMonths } =
    usePersistedSharedMemoryLookback()
  const { copyPrefix, setCopyPrefix } = usePersistedSharedMemoryCopyPrefix()
  const [editingMessageId, setEditingMessageId] = useState<string | null>(null)
  const inputDockHeightRef = useRef(INPUT_DOCK_HEIGHT)
  const isScreenFocused = useIsFocused()
  const [drawerOpen, setDrawerOpen] = useState(false)
  const [drawerPrewarmRequested, setDrawerPrewarmRequested] = useState(false)
  const drawerProgressSv = useSharedValue(0)
  const drawerTargetSv = useSharedValue(0)
  const [pendingSwitchSessionId, setPendingSwitchSessionId] = useState<string | null>(null)
  const [webSearchEngine, setWebSearchEngine] = useState<WebSearchConfig['webSearchEngine']>(
    DEFAULT_WEB_SEARCH_CONFIG.webSearchEngine
  )

  const toast = useNativeToast()
  const { services, dbReady, storageIndexing, vaultSwitching } = useBaishou()
  const flatListRef = useAnimatedRef<Animated.ScrollView>()
  const inputBarRef = useRef<InputBarRef>(null)
  const gateInputFocusedRef = useRef(false)
  const scrollOffsetRef = useRef(0)
  const layoutReadyRef = useRef(false)
  const [listViewportHeight, setListViewportHeight] = useState(0)

  const session = useAgentScreenSession({
    drawerOpen,
    isScreenFocused,
    tr,
    webSearchEngine,
    setWebSearchEngine
  })

  const {
    userProfile,
    resolvedCurrentAvatarUri,
    resolvedUserAvatarUri,
    hasChatBackground,
    currentAssistant,
    currentSessionId,
    hasMore,
    messages,
    handleLoadMore,
    handleSelectSession,
    refreshSessionList,
    isStreaming,
    isStreamBridgeActive,
    streamPresentationLinger,
    isCompressing,
    compressionPhase,
    compressionText,
    compressionReasoning,
    compressionTriggerMessageId,
    streamError,
    streamingText,
    streamingReasoning,
    timeline,
    tokenUsage,
    activeTool,
    completedTools,
    pendingEmojis,
    handleSend,
    steerPendingInput,
    refreshSessionMessages,
    invalidateSessionMessages,
    patchCachedMessageContent,
    activeToolDisplayName,
    showModelSwitcher
  } = session

  const handlePrepareSessionSwitch = useCallback((sessionId: string) => {
    setPendingSwitchSessionId(sessionId)
  }, [])

  const handleClearPendingSessionSwitch = useCallback((sessionId?: string) => {
    setPendingSwitchSessionId((prev) => (!sessionId || prev === sessionId ? null : prev))
  }, [])

  useEffect(() => {
    if (!pendingSwitchSessionId) return
    if (vaultSwitching || currentSessionId === pendingSwitchSessionId) {
      setPendingSwitchSessionId(null)
    }
  }, [currentSessionId, pendingSwitchSessionId, vaultSwitching])

  const pendingQueueCtl = useMobilePendingQueue({
    sessionId: currentSessionId,
    refreshSessionMessages,
    onPatchCachedMessage: patchCachedMessageContent,
    onInvalidateSessionMessages: invalidateSessionMessages,
    onSteerSendNow: steerPendingInput
  })

  const displayMessages = useMemo(
    () => excludePendingQueuedUserMessages(messages, pendingQueueCtl.pendingQueue),
    [messages, pendingQueueCtl.pendingQueue]
  )

  const ui = useAgentUI()
  const {
    showShortcutSheet,
    showRecallSheet,
    setShowShortcutSheet,
    setShowRecallSheet,
    handleInjectRecall
  } = ui

  const injectRecallIntoComposer = useCallback(
    (items: RecallItem[]) => {
      handleInjectRecall(items)
      const text = formatRecallInjection(items)
      if (!text) return
      inputBarRef.current?.insertText(text)
    },
    [handleInjectRecall]
  )

  const { preview: recallCopyPreview, loading: recallCopyPreviewLoading } =
    useSharedMemoryCopyPreview(recallLookbackMonths, showRecallSheet, {
      userCopyPrefix: copyPrefix,
      locale: i18n.language
    })

  const scroll = useAgentChatScroll({
    sessionId: currentSessionId,
    messages: displayMessages,
    isStreaming,
    isStreamBridgeActive: isStreamBridgeActive || streamPresentationLinger,
    activeTool,
    viewportHeight: listViewportHeight,
    animatedScrollRef: flatListRef
  })
  const {
    showScrollButton,
    handleListScroll: handleChatListScroll,
    handleScrollBeginDrag,
    handleScrollEndDrag,
    handleMomentumScrollBegin,
    handleMomentumScrollEnd,
    scrollToBottom,
    scrollToBottomOnFocus,
    scrollSettledSessionId,
    beginFollowIfAtBottom,
    handleContentSizeChange,
    handleIntrinsicContentHeightChange,
    contentAnchorMinHeight,
    beginContentHandoff,
    finalizeContentHandoff,
    bindFlatList
  } = scroll

  useEffect(() => {
    bindFlatList(flatListRef)
  }, [bindFlatList, flatListRef])

  const scrollToBottomOnFocusRef = useRef(scrollToBottomOnFocus)
  scrollToBottomOnFocusRef.current = scrollToBottomOnFocus
  useFocusEffect(
    useCallback(() => {
      scrollToBottomOnFocusRef.current()
    }, [])
  )

  const composerKeyboardLiftEnabled =
    !drawerOpen && !showShortcutSheet && !showRecallSheet && !showModelSwitcher
  const canLiftListContent = isStreaming || isStreamBridgeActive || displayMessages.length > 0
  const handleKeyboardShow = useCallback(() => {
    requestAnimationFrame(() => beginFollowIfAtBottom(flatListRef))
  }, [beginFollowIfAtBottom, flatListRef])
  const isNativeInputFocused = useCallback(
    () => Boolean(inputBarRef.current?.isFocused?.() || gateInputFocusedRef.current),
    []
  )

  const {
    keyboardInset,
    plusPanelLiftSv,
    inputDockAnimatedStyle,
    scrollButtonAnimatedStyle,
    listSpacerAnimatedStyle,
    listKeyboardAnimatedStyle,
    syncListContentHeight,
    syncInputDockHeight,
    handleComposerFocus,
    handleComposerBlur,
    handlePlusPanelOpen,
    resetKeyboardInset
  } = useAgentChatKeyboardInsets({
    tabBarHeight,
    bottomInset,
    inputDockHeight: INPUT_DOCK_HEIGHT,
    isBubbleEditing,
    enableComposerKeyboardLift: composerKeyboardLiftEnabled,
    listViewportHeight,
    canLiftListContent,
    isNativeInputFocused,
    onKeyboardShow: handleKeyboardShow
  })

  const handleInputDockHeightChange = useCallback(
    (next: number) => {
      inputDockHeightRef.current = next
      syncInputDockHeight(next)
    },
    [syncInputDockHeight]
  )

  const { handleDrawerDragStart, readKeyboardInset } = useAgentDrawerFocusReset({
    inputBarRef,
    drawerProgressSv,
    drawerTargetSv,
    setDrawerOpen,
    setDrawerPrewarmRequested,
    keyboardInset,
    tabBarHeight,
    bottomInset,
    resetKeyboardInset
  })

  // 抽屉展开时同窗浮层已全屏接管触摸，不再把 !drawerOpen 耦合到列表 props 导致开合瞬间整表重渲染
  const drawerSwipeEnabled =
    !isBubbleEditing && !showShortcutSheet && !showRecallSheet && !showModelSwitcher

  const { editingRowRef, handleBubbleEditingChange } = useAgentBubbleEdit({
    flatListRef,
    scrollOffsetRef,
    readKeyboardInset,
    tabBarHeight,
    inputDockHeightRef,
    resetKeyboardInset,
    isBubbleEditing,
    editingMessageId,
    setIsBubbleEditing,
    setEditingMessageId
  })

  const { pendingEmojiAttachments } = useAgentPendingEmojis(
    services,
    currentAssistant,
    pendingEmojis
  )

  const { ttsMode, toggleTtsMode, disableAutoTtsMode } = useAgentScreenPreferences()

  const {
    handleCreateSession,
    currentProviderId,
    currentModelId,
    pendingAgentGate,
    replyAgentGate
  } = session

  const ctxDialog = useAgentContextDialog({
    currentSessionId,
    services,
    searchMode,
    toast,
    t: tr,
    isCompressing,
    compressionPhase,
    compressionText,
    compressionReasoning,
    tokenUsage,
    currentProviderId,
    currentModelId,
    dbReady
  })

  const { assistantDisplayName, chatAiProfile, chatUserProfile, lastMessage } =
    useAgentScreenChatProfiles({
      currentAssistant,
      resolvedCurrentAvatarUri,
      resolvedUserAvatarUri,
      userProfile,
      messages: displayMessages,
      t
    })

  const handleStarterPress = useCallback((prompt: string) => {
    inputBarRef.current?.setText(prompt)
    inputBarRef.current?.focus()
  }, [])

  const isVaultIndexing =
    (storageIndexing || vaultSwitching) &&
    !currentSessionId &&
    displayMessages.length === 0 &&
    (!currentAssistant || session.sessions.length === 0)

  const streaming = useAgentStreamingPresentation({
    currentSessionId,
    messages: displayMessages,
    scrollOffsetRef,
    isStreaming,
    isStreamBridgeActive,
    streamPresentationLinger,
    isCompressing,
    compressionPhase,
    compressionText,
    compressionReasoning,
    compressionTriggerMessageId,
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
    colors,
    t: tr,
    streamError,
    isIndexing: isVaultIndexing,
    isSessionLoading: session.isSessionLoading,
    onStarterPress: handleStarterPress
  })

  const listScroll = useAgentListScrollHandlers({
    flatListRef,
    scrollOffsetRef,
    layoutReadyRef,
    handleContentSizeChange,
    handleIntrinsicContentHeightChange,
    syncListContentHeight,
    handleChatListScroll,
    handleScrollEndDrag,
    handleLoadMore,
    hasMore,
    currentSessionId
  })

  const interactions = useAgentScreenInteractions({
    drawerOpen,
    showShortcutSheet,
    showRecallSheet,
    showModelSwitcher,
    resetKeyboardInset,
    inputBarRef,
    flatListRef,
    handleComposerFocus,
    beginFollowIfAtBottom,
    handleSend,
    setShowShortcutSheet,
    currentSessionId,
    currentAssistantName: currentAssistant?.name,
    refreshSessionList,
    handleSelectSession,
    streamError,
    isStreaming,
    toast,
    messages: displayMessages,
    ttsMode,
    disableAutoTtsMode
  })

  const handleQuickNewChat = useCallback(() => {
    void handleCreateSession({
      assistantId: currentAssistant?.id,
      providerId: currentProviderId || undefined,
      modelId: currentModelId || undefined
    }).then((sid) => {
      if (sid) refreshSessionList()
    })
  }, [
    handleCreateSession,
    currentProviderId,
    currentModelId,
    currentAssistant?.id,
    refreshSessionList
  ])

  const composerExtras = useAgentComposerExtras({
    displayMessages,
    isBubbleEditing,
    currentModelId,
    totalInputTokens: ctxDialog.totalInputTokens,
    totalOutputTokens: ctxDialog.totalOutputTokens,
    totalCacheReadInputTokens: ctxDialog.totalCacheReadInputTokens,
    totalCacheWriteInputTokens: ctxDialog.totalCacheWriteInputTokens,
    estimatedCost: ctxDialog.estimatedCost,
    hasPricingTable: ctxDialog.hasPricingTable,
    hasModelPrice: ctxDialog.hasModelPrice,
    pricingLastUpdated: ctxDialog.pricingLastUpdated,
    handleRefreshPricing: ctxDialog.handleRefreshPricing,
    currentSessionId,
    isStreaming,
    pendingAgentGate,
    timeline,
    replyAgentGate,
    gateInputFocusedRef,
    inputBarRef,
    flatListRef,
    handleComposerFocus,
    handleComposerBlur,
    resetKeyboardInset,
    beginFollowIfAtBottom
  })

  return {
    ...session,
    ...ui,
    ...ctxDialog,
    ...interactions,
    ...composerExtras,
    handleQuickNewChat,
    router,
    t: tr,
    i18n,
    isLoading,
    searchMode,
    toggleSearchMode,
    colors,
    isDark,
    drawerOpen,
    setDrawerOpen,
    drawerProgressSv,
    drawerTargetSv,
    drawerPrewarmRequested,
    drawerHostActive: isScreenFocused,
    handleDrawerDragStart,
    pendingSwitchSessionId,
    handlePrepareSessionSwitch,
    handleClearPendingSessionSwitch,
    flatListRef,
    inputBarRef,
    editingRowRef,
    layoutReadyRef,
    listViewportHeight,
    setListViewportHeight,
    drawerSwipeEnabled,
    streaming,
    handleListScroll: listScroll.handleListScroll,
    handleScrollBeginDrag,
    handleScrollEndDrag: listScroll.handleListScrollEndDrag,
    handleMomentumScrollBegin,
    handleMomentumScrollEnd,
    handleListContentSizeChange: listScroll.handleListContentSizeChange,
    handleListIntrinsicContentHeightChange: listScroll.handleListIntrinsicContentHeightChange,
    messages: displayMessages,
    pendingQueueCtl,
    showLoadMoreBanner: listScroll.showLoadMoreBanner,
    handleLoadMore: listScroll.handleLoadMoreWithAnchor,
    chatUserProfile,
    chatAiProfile,
    lastMessage,
    editingMessageId,
    handleBubbleEditingChange,
    showScrollButton,
    scrollSettledSessionId,
    isBubbleEditing,
    scrollButtonAnimatedStyle,
    listKeyboardAnimatedStyle,
    scrollToBottom,
    handleInputDockHeightChange,
    plusPanelLiftSv,
    inputDockAnimatedStyle,
    handleInputBarBlur: handleComposerBlur,
    handlePlusPanelOpen,
    toast,
    assistantDisplayName,
    setShowShortcutSheet,
    setShowRecallSheet,
    ttsMode,
    toggleTtsMode,
    handleInjectRecall: injectRecallIntoComposer,
    recallLookbackMonths,
    setRecallLookbackMonths,
    services,
    copyPrefix,
    setCopyPrefix,
    recallCopyPreview,
    recallCopyPreviewLoading
  }
}
