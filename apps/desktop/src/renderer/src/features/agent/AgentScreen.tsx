import React, { useCallback, useMemo, useEffect, useRef } from 'react'
import { useNavigate, useOutletContext } from 'react-router-dom'
import { InputBar, SessionContextUsageRing, toast } from '@baishou/ui'
import { createWebComposerDraftStorage } from '@baishou/ui/shared/composer-draft'
import {
  buildAgentChatNavigationPath,
  isConfiguredDialogueModelId,
  isConfiguredProviderId
} from '@baishou/shared'
import { selectSameActionCountInSession, useAgentGateInboxStore } from '@baishou/store'
import { AgentChatEmptyBelow, AgentChatEmptyState } from './AgentChatEmptyState'
import { AgentCompanionGateDock } from './AgentCompanionGateDock'
import { AgentContextChainHost } from './AgentContextChainHost'
import { AgentDialogs } from './components/AgentDialogs'
import { AgentMessageList } from './components/AgentMessageList'
import { AgentChatChrome } from './components/AgentChatChrome'
import chromeStyles from './components/AgentChatChrome.module.css'
import { useAgentChatFlow } from './hooks/useAgentChatFlow'
import { useAgentModelControl } from './hooks/useAgentModelControl'
import { useDesktopComposerDraftKey } from './hooks/useDesktopComposerDraftKey'
import { useAgentGateQueuePager } from './hooks/useAgentGateQueuePager'
import { refreshDesktopAgentGateInbox } from './agent-gate-inbox-bridge'
import { resolveCompanionAskDockRequest } from './utils/running-companion-ask-request.util'
import { resolveCompanionStreamUi } from './utils/companion-stream-ui.util'
import { excludePendingQueuedUserMessages } from './utils/pending-queue-messages.util'
import {
  ComposerQueueEditTag,
  ComposerRuntimeQueueBar,
  type ComposerRuntimeQueueItem
} from './components/ComposerRuntimeQueueBar'
import { useComposerPendingQueue } from './hooks/useComposerPendingQueue'
import type { AgentOutletContext } from './agent-outlet-context'
import styles from './AgentScreen.module.css'
import { Cloud, Sparkles, ChevronUp, ArrowDown } from 'lucide-react'
import { isDraftChatSessionId } from './utils/draft-chat-session.util'

/**
 * Agent 大模型聊天屏幕主页面组件。
 * 本组件已彻底重构为容器组件，仅负责高层框架布局，业务逻辑与渲染控制已分别下沉至 useAgentChatFlow 和子组件中。
 */
export const AgentScreen: React.FC = () => {
  const flow = useAgentChatFlow()
  const navigate = useNavigate()
  const {
    currentAssistant,
    onShowAssistantPicker,
    onAssistantSwitched,
    onNewSession,
    onOpenSessions
  } = useOutletContext<AgentOutletContext>()

  const {
    modelTriggerRef,
    modelMenuAnchor,
    providerIconUrl,
    noModelSelected,
    displayModelName,
    reasoningEffort,
    reasoningControl,
    modelReasoningPreviews,
    effortSuffix,
    compactEffortSuffix,
    openModelSwitcher,
    handleReasoningEffortChange
  } = useAgentModelControl({
    currentProviderId: flow.model.currentProviderId,
    currentModelId: flow.model.currentModelId,
    providers: flow.providers,
    showModelSwitcher: flow.showModelSwitcher,
    setShowModelSwitcher: flow.setShowModelSwitcher,
    noModelFallbackLabel: flow.t('agent.no_model_selected', '暂未选择模型'),
    defaultEffortLabel: flow.t('common.default', '默认')
  })

  const switchModelLabel = flow.t('models.switch_model', '切换模型')
  const modelTooltip =
    !noModelSelected && effortSuffix ? `${displayModelName} · ${effortSuffix}` : switchModelLabel

  const modelSwitcherButton = useMemo(
    () => (
      <button
        ref={modelTriggerRef}
        type="button"
        className={`${chromeStyles.modelSwitcherTrigger} ${chromeStyles.modelSwitcherInComposer}`}
        onClick={openModelSwitcher}
        aria-label={switchModelLabel}
        title={modelTooltip}
      >
        <span className={chromeStyles.modelProviderIcon} aria-hidden>
          {providerIconUrl ? (
            <img src={providerIconUrl} alt="" />
          ) : noModelSelected ? (
            <Sparkles size={14} />
          ) : (
            <Cloud size={14} />
          )}
        </span>
        <span className={chromeStyles.modelName}>{displayModelName}</span>
        {compactEffortSuffix ? (
          <span className={chromeStyles.modelEffort}>{compactEffortSuffix}</span>
        ) : null}
        <ChevronUp size={12} strokeWidth={2} className={chromeStyles.chevron} />
      </button>
    ),
    [
      modelTriggerRef,
      openModelSwitcher,
      switchModelLabel,
      modelTooltip,
      providerIconUrl,
      noModelSelected,
      displayModelName,
      compactEffortSuffix
    ]
  )

  const tokenUsageRing = useMemo(
    () => (
      <SessionContextUsageRing
        messages={flow.chat.messages}
        modelId={flow.model.currentModelId}
        totals={{ ...flow.tokens, hasPricingTable: flow.hasPricingTable }}
        pricingLastUpdated={flow.pricingLastUpdated}
        onRefreshPricing={flow.handleRefreshPricing}
      />
    ),
    [
      flow.chat.messages,
      flow.model.currentModelId,
      flow.tokens,
      flow.hasPricingTable,
      flow.pricingLastUpdated,
      flow.handleRefreshPricing
    ]
  )

  const composerDraftStorage = useMemo(() => createWebComposerDraftStorage(), [])
  const composerDraftKey = useDesktopComposerDraftKey(flow.sessionId)
  const pendingGate = flow.stream.pendingAgentGate
  const dockRequest = resolveCompanionAskDockRequest({
    pendingGate,
    sessionId: flow.sessionId,
    timeline: flow.stream.timeline,
    isStreaming: flow.stream.isStreaming
  })
  const hasPendingGate = Boolean(dockRequest)
  const askingCallIds = flow.stream.timeline
    .filter(
      (
        item
      ): item is Extract<import('@baishou/shared').AgentStreamTimelineItem, { kind: 'tool' }> =>
        item.kind === 'tool' && item.name === 'companion_ask' && item.status === 'running'
    )
    .map((item) => item.callId)
    .join(',')
  useEffect(() => {
    if (!askingCallIds || pendingGate) return
    // 工具名到达时确认门往往还没挂上，只拉一次会落空；流还开着就继续补拉
    void refreshDesktopAgentGateInbox()
    const timer = window.setInterval(() => {
      void refreshDesktopAgentGateInbox()
    }, 500)
    return () => window.clearInterval(timer)
  }, [askingCallIds, pendingGate])
  const {
    queueIndex: gateQueueIndex,
    queueTotal: gateQueueTotal,
    onQueuePrev,
    onQueueNext
  } = useAgentGateQueuePager(flow.sessionId, pendingGate?.id, 'companion')
  const sameActionCount = useAgentGateInboxStore((state) =>
    selectSameActionCountInSession(state, flow.sessionId, pendingGate?.action, 'companion')
  )
  const composerBlocked =
    hasPendingGate ||
    !isConfiguredProviderId(flow.model.currentProviderId) ||
    !isConfiguredDialogueModelId(flow.model.currentModelId)
  const lastChatMessage = flow.chat.messages[flow.chat.messages.length - 1]
  const companionStreamUi = resolveCompanionStreamUi({
    isStreaming: flow.stream.isStreaming,
    isBridgeActive: flow.stream.isBridgeActive,
    persistedMessageId: flow.stream.persistedMessageId,
    isCompressing: flow.stream.isCompressing,
    error: flow.stream.error,
    lastMessage: lastChatMessage,
    text: flow.stream.text,
    reasoning: flow.stream.reasoning,
    timeline: flow.stream.timeline,
    activeTool: flow.stream.activeTool,
    completedToolsCount: flow.stream.completedTools.length
  })
  const pendingQueueCtl = useComposerPendingQueue({
    sessionId: flow.sessionId,
    scope: 'companion',
    refreshTrigger: flow.stream.isStreaming
  })
  const displayChat = useMemo(() => {
    const messages = excludePendingQueuedUserMessages(
      flow.chat.messages,
      pendingQueueCtl.pendingQueue
    )
    if (messages === flow.chat.messages) return flow.chat
    return { ...flow.chat, messages }
  }, [flow.chat, pendingQueueCtl.pendingQueue])

  /** 未自动加载上次对话 / 新对话草稿：居中展示欢迎区 + 输入框（有真实 sessionId 时不闪空态） */
  const isEmptyIdle =
    isDraftChatSessionId(flow.sessionId) &&
    displayChat.messages.length === 0 &&
    !flow.stream.isStreaming &&
    !flow.stream.isBridgeActive &&
    !flow.stream.isCompressing

  const handleChromeAssistantSwitched = useCallback(
    (assistant: NonNullable<typeof currentAssistant>) => {
      void onAssistantSwitched?.(assistant)
    },
    [onAssistantSwitched]
  )
  const handleChromeNewSession = useCallback(() => {
    onNewSession?.()
  }, [onNewSession])
  const handleChromeOpenSessions = useCallback(() => {
    onOpenSessions?.()
  }, [onOpenSessions])

  const composerRuntimeRef = useRef({
    flow,
    pendingQueueCtl,
    hasPendingGate
  })
  composerRuntimeRef.current = {
    flow,
    pendingQueueCtl,
    hasPendingGate
  }

  const handleSelectStarter = useCallback((prompt: string) => {
    const bar = composerRuntimeRef.current.flow.inputBarRef.current
    bar?.setText(prompt)
    bar?.focus()
  }, [])

  const activeAssistantForEmpty = currentAssistant ?? flow.currentAssistant
  const activeAssistantId = activeAssistantForEmpty?.id ? String(activeAssistantForEmpty.id) : null

  const handleResumeSession = useCallback(
    (targetSessionId: string) => {
      navigate(
        buildAgentChatNavigationPath({
          assistantId: activeAssistantId,
          sessionId: targetSessionId
        })
      )
    },
    [navigate, activeAssistantId]
  )

  const handleEmptySubmit = useCallback(() => {
    const { pendingQueueCtl: ctl } = composerRuntimeRef.current
    const head = ctl.pendingQueue[0]
    if (head && !ctl.editingInputId) void ctl.sendNow(head)
  }, [])

  const handleComposerSend = useCallback<
    NonNullable<React.ComponentProps<typeof InputBar>['onSend']>
  >(async (text, attachments, search, meta) => {
    const { flow: f, pendingQueueCtl: ctl } = composerRuntimeRef.current
    if (ctl.editingInputId) {
      const ok = await ctl.commitEdit(text)
      if (ok) f.inputBarRef.current?.restoreDraft({ text: '' })
      return ok
    }
    return f.handleSend(text, attachments, search, {
      ...meta,
      delivery: f.stream.isStreaming || f.stream.isBridgeActive ? 'queue' : meta?.delivery
    })
  }, [])

  const handleComposerStop = useCallback(() => {
    composerRuntimeRef.current.flow.handleStop()
  }, [])

  const handleComposerBlocked = useCallback(() => {
    const { flow: f, hasPendingGate: gateBlocked } = composerRuntimeRef.current
    toast.showInfo(
      gateBlocked
        ? f.t('agent_gate.composer_blocked', '请先处理待确认操作')
        : f.t('agent.error.no_model', '请先选择一个模型')
    )
  }, [])

  const handleManageShortcuts = useCallback(() => {
    composerRuntimeRef.current.flow.setShowShortcutManager(true)
  }, [])
  const handleOpenRecall = useCallback(() => {
    composerRuntimeRef.current.flow.setShowRecallSheet(true)
  }, [])
  const handleOpenTools = useCallback(() => {
    composerRuntimeRef.current.flow.setShowToolManager(true)
  }, [])
  const handleScrollToBottom = useCallback(() => {
    composerRuntimeRef.current.flow.scroll.scrollToBottom()
  }, [])
  const handleQueueEdit = useCallback((item: ComposerRuntimeQueueItem) => {
    const { flow: f, pendingQueueCtl: ctl } = composerRuntimeRef.current
    ctl.beginEdit(item)
    f.inputBarRef.current?.restoreDraft({ text: item.text })
    f.inputBarRef.current?.focus()
  }, [])
  const handleQueueDelete = useCallback(async (item: ComposerRuntimeQueueItem) => {
    const { flow: f, pendingQueueCtl: ctl } = composerRuntimeRef.current
    await ctl.deleteItem(item)
    if (f.sessionId) {
      void f.chat.refreshLatestMessages(1, f.sessionId, { resetPagination: true })
    }
  }, [])
  const handleQueueDismiss = useCallback(() => {
    const { flow: f, pendingQueueCtl: ctl } = composerRuntimeRef.current
    ctl.cancelEdit()
    f.inputBarRef.current?.restoreDraft({ text: '' })
  }, [])
  const manualRecompressText =
    flow.stream.isCompressing && flow.stream.compressionPhase === 'manual'
      ? flow.stream.compressionText
      : ''
  const manualRecompressReasoning =
    flow.stream.isCompressing && flow.stream.compressionPhase === 'manual'
      ? flow.stream.compressionReasoning
      : ''

  return (
    <div className={styles.screen}>
      <AgentChatChrome
        currentAssistant={currentAssistant}
        onShowPicker={onShowAssistantPicker}
        onAssistantSwitched={handleChromeAssistantSwitched}
        onNewSession={handleChromeNewSession}
        onOpenSessions={handleChromeOpenSessions}
        isNewEmptySession={isEmptyIdle}
      />

      {!isEmptyIdle ? (
        <div className={styles.messageViewport}>
          <AgentMessageList
            t={flow.t}
            sessionId={flow.sessionId}
            chat={displayChat}
            stream={flow.stream}
            scroll={flow.scroll}
            currentAssistant={flow.currentAssistant}
            userProfile={flow.userProfile}
            searchMode={flow.searchMode}
            model={flow.model}
            tts={flow.tts}
            setContextDialogState={flow.setContextDialogState}
            sessions={flow.sessions}
            loadSessions={flow.loadSessions}
          />
          {flow.scroll.showScrollButton ? (
            <button
              type="button"
              className={styles.scrollToBottomBtn}
              onClick={handleScrollToBottom}
              title={flow.t('agent.chat.scroll_to_bottom', '回到最新消息')}
              aria-label={flow.t('agent.chat.scroll_to_bottom', '回到最新消息')}
            >
              <ArrowDown size={16} strokeWidth={2.2} aria-hidden />
            </button>
          ) : null}
        </div>
      ) : null}

      {/* 空态垂直居中；有消息时粘底。InputBar 始终挂在同一位置，避免切换时失焦/丢草稿 */}
      <div className={isEmptyIdle ? styles.emptyIdle : styles.inputFooter}>
        <div className={isEmptyIdle ? styles.emptyComposer : styles.inputContainer}>
          {isEmptyIdle ? <AgentChatEmptyState currentAssistant={activeAssistantForEmpty} /> : null}
          <AgentCompanionGateDock
            sessionId={flow.sessionId}
            t={flow.t}
            isReplying={flow.stream.isAgentGateReplying}
            replyAgentGate={flow.stream.replyAgentGate}
            scrollToBottom={flow.scroll.scrollToBottom}
            dockRequest={dockRequest}
            gateQueueIndex={gateQueueIndex}
            gateQueueTotal={gateQueueTotal}
            onQueuePrev={onQueuePrev}
            onQueueNext={onQueueNext}
            sameActionCount={sameActionCount}
          />
          <ComposerRuntimeQueueBar
            items={pendingQueueCtl.pendingQueue}
            editingInputId={pendingQueueCtl.editingInputId}
            t={flow.t}
            onSendNow={pendingQueueCtl.sendNow}
            onEdit={handleQueueEdit}
            onDelete={handleQueueDelete}
          />
          <ComposerQueueEditTag
            visible={Boolean(pendingQueueCtl.editingInputId)}
            t={flow.t}
            onDismiss={handleQueueDismiss}
          />
          <InputBar
            ref={flow.inputBarRef}
            isLoading={companionStreamUi.composerBusy}
            allowSendWhileLoading
            attachmentIntake="companion"
            onEmptySubmit={handleEmptySubmit}
            onSend={handleComposerSend}
            onStop={handleComposerStop}
            composerBlocked={composerBlocked}
            onComposerBlocked={handleComposerBlocked}
            composerDraftKey={composerDraftKey}
            composerDraftStorage={composerDraftStorage}
            shortcuts={flow.shortcuts}
            onManageShortcuts={handleManageShortcuts}
            onRecall={handleOpenRecall}
            onOpenTools={handleOpenTools}
            searchMode={flow.searchMode}
            onToggleSearchMode={flow.toggleSearchMode}
            ttsMode={flow.tts.ttsMode}
            onToggleTtsMode={flow.tts.toggleTtsMode}
            bottomLeading={modelSwitcherButton}
            bottomTrailing={tokenUsageRing}
          />
          {isEmptyIdle ? (
            <AgentChatEmptyBelow
              sessions={flow.sessions}
              onSelectStarter={handleSelectStarter}
              onResumeSession={handleResumeSession}
              onOpenSessions={handleChromeOpenSessions}
            />
          ) : null}
        </div>
      </div>

      {/* 对话框与抽屉弹出层组件 */}
      <AgentDialogs
        t={flow.t}
        i18n={flow.i18n}
        showAssistantPicker={flow.showAssistantPicker}
        setShowAssistantPicker={flow.setShowAssistantPicker}
        showShortcutManager={flow.showShortcutManager}
        setShowShortcutManager={flow.setShowShortcutManager}
        showRecallSheet={flow.showRecallSheet}
        setShowRecallSheet={flow.setShowRecallSheet}
        showModelSwitcher={flow.showModelSwitcher}
        setShowModelSwitcher={flow.setShowModelSwitcher}
        showToolManager={flow.showToolManager}
        setShowToolManager={flow.setShowToolManager}
        recallLookbackMonths={flow.recallLookbackMonths}
        setRecallLookbackMonths={flow.setRecallLookbackMonths}
        model={flow.model}
        assistants={flow.assistants}
        fetchAssistants={flow.fetchAssistants}
        shortcuts={flow.shortcuts}
        addShortcut={flow.addShortcut}
        updateShortcut={flow.updateShortcut}
        removeShortcut={flow.removeShortcut}
        recall={flow.recall}
        toolConfig={flow.toolConfig}
        currentAssistant={flow.currentAssistant}
        providers={flow.providers}
        inputBarRef={flow.inputBarRef}
        reasoningEffort={reasoningEffort}
        onReasoningEffortChange={handleReasoningEffortChange}
        reasoningControl={reasoningControl}
        modelReasoningPreviews={modelReasoningPreviews}
        modelMenuAnchorRect={modelMenuAnchor}
      />

      <AgentContextChainHost
        sessionId={flow.sessionId}
        contextDialogState={flow.contextDialogState}
        setContextDialogState={flow.setContextDialogState}
        contextRecompressJob={flow.contextRecompressJob}
        recompressStreamText={manualRecompressText}
        recompressStreamReasoning={manualRecompressReasoning}
        runContextRecompress={flow.runContextRecompress}
        dismissContextRecompressError={flow.dismissContextRecompressError}
      />
    </div>
  )
}
