import { useState, useCallback, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import { useNativeToast, useDialog } from '@baishou/ui/native'
import { useAgentStore } from '@baishou/store'
import {
  abortAgentStreamSession,
  getSharedSessionInbox,
  reconcileCompressionStateAfterTruncate
} from '@baishou/ai'
import { cleanupAttachmentsForParts } from '@baishou/core-mobile'
import { isConfiguredDialogueModelId, isConfiguredProviderId } from '@baishou/shared'
import { releaseAgentStreamKeepAlive } from '../services/mobile-agent-keep-alive.service'

import { useBaishou } from '../providers/BaishouProvider'
import { persistAssistantMessageTextEdit } from './mobile-message-edit-sync.util'
import type { UseAgentStreamActionsOptions } from './useAgentStream-types'
import { sliceMessagesForOptimisticRetry, yieldFrameOnNative } from './useAgentStream.util'

export function useAgentStreamActions({
  refs,
  currentSessionId,
  currentProviderId,
  currentModelId,
  bumpReloadEpoch,
  onModelRequired,
  onInvalidateSessionMessages,
  onPatchCachedMessage,
  setIsStreaming,
  setStreamingSessionId,
  setCompressingSessionId,
  resetStreamingBuffers,
  setStreamError,
  setIsCompressing,
  setCompressionText,
  setCompressionReasoning,
  setCompressionTriggerMessageId,
  keepPartialOutputAfterUserStop,
  resetCompressionBuffers,
  interruptActiveStream,
  finishStream,
  reloadMessagesFromDb,
  truncateSessionAndSyncUi,
  streamFromExistingUserMessage
}: UseAgentStreamActionsOptions) {
  const { t } = useTranslation()
  const toast = useNativeToast()
  const dialog = useDialog()
  const messages = useAgentStore((s) => s.messages)
  const { services } = useBaishou()

  const [isRetryActionBusy, setIsRetryActionBusy] = useState(false)
  const latestActionsState = {
    currentSessionId,
    currentProviderId,
    currentModelId,
    messages,
    services,
    streamFromExistingUserMessage,
    truncateSessionAndSyncUi,
    reloadMessagesFromDb,
    bumpReloadEpoch,
    onModelRequired
  }
  const latestActionsStateRef = useRef(latestActionsState)
  latestActionsStateRef.current = latestActionsState

  const {
    retryEpochRef,
    finishStreamPassRef,
    isStreamingRef,
    isStreamBridgeActiveRef,
    streamPresentationLingerRef,
    retryActionInFlightRef,
    pendingRetryReleaseEpochRef,
    userStoppedStreamRef,
    currentSessionIdRef,
    streamingSessionIdRef
  } = refs

  const beginRetryAction = useCallback(() => {
    const epoch = ++retryEpochRef.current
    finishStreamPassRef.current += 1
    bumpReloadEpoch?.()
    interruptActiveStream()
    resetCompressionBuffers()
    setIsCompressing(false)
    setCompressingSessionId?.(null)
    setCompressionText('')
    setCompressionReasoning('')
    setCompressionTriggerMessageId(null)
    return epoch
  }, [
    retryEpochRef,
    finishStreamPassRef,
    bumpReloadEpoch,
    interruptActiveStream,
    resetCompressionBuffers,
    setIsCompressing,
    setCompressingSessionId,
    setCompressionText,
    setCompressionReasoning,
    setCompressionTriggerMessageId
  ])

  const releaseRetryAction = useCallback(() => {
    retryActionInFlightRef.current = false
    pendingRetryReleaseEpochRef.current = null
    setIsRetryActionBusy(false)
  }, [retryActionInFlightRef, pendingRetryReleaseEpochRef])

  const acquireRetryAction = useCallback((): number | null => {
    const activeSessionId = currentSessionIdRef.current
    const isCurrentSessionBusy =
      (!streamingSessionIdRef || streamingSessionIdRef.current === activeSessionId) &&
      (isStreamingRef.current ||
        isStreamBridgeActiveRef.current ||
        streamPresentationLingerRef.current)
    if (retryActionInFlightRef.current || isCurrentSessionBusy) return null
    retryActionInFlightRef.current = true
    setIsRetryActionBusy(true)
    return beginRetryAction()
  }, [
    retryActionInFlightRef,
    currentSessionIdRef,
    streamingSessionIdRef,
    isStreamingRef,
    isStreamBridgeActiveRef,
    streamPresentationLingerRef,
    beginRetryAction
  ])

  const startOptimisticRetryUi = useCallback(
    async (activeSessionId: string, targetUserMessageId: string, editedContent?: string) => {
      userStoppedStreamRef.current = false
      setStreamError(null)
      resetStreamingBuffers?.()
      const store = useAgentStore.getState()
      const nextMessages = sliceMessagesForOptimisticRetry(
        store.messages,
        targetUserMessageId,
        editedContent
      )
      if (nextMessages) store.setMessages(nextMessages)
      setStreamingSessionId?.(activeSessionId)
      store.setLoading(true)
      setIsStreaming?.(true)
      // 让确认弹窗淡出与思考三点占位先提交原生帧，避免同步 SQLite JSI 查询卡住弹窗半透明残影
      await yieldFrameOnNative()
    },
    [
      userStoppedStreamRef,
      setStreamError,
      resetStreamingBuffers,
      setStreamingSessionId,
      setIsStreaming
    ]
  )

  const releaseRetryActionIfSetupFailed = useCallback(
    (epoch: number) => {
      if (pendingRetryReleaseEpochRef.current !== null) return
      if (epoch !== retryEpochRef.current) return
      useAgentStore.getState().setLoading(false)
      setIsStreaming?.(false)
      setStreamingSessionId?.(null)
      releaseRetryAction()
    },
    [
      pendingRetryReleaseEpochRef,
      retryEpochRef,
      setIsStreaming,
      setStreamingSessionId,
      releaseRetryAction
    ]
  )

  const isRetryAborted = useCallback(
    (epoch: number, checkEpoch = true): boolean => {
      if ((checkEpoch && epoch !== retryEpochRef.current) || userStoppedStreamRef.current) {
        userStoppedStreamRef.current = false
        releaseRetryActionIfSetupFailed(epoch)
        return true
      }
      return false
    },
    [retryEpochRef, userStoppedStreamRef, releaseRetryActionIfSetupFailed]
  )

  const truncateAndStreamUserMessage = useCallback(
    async (
      activeSessionId: string,
      orderIndex: number,
      epoch: number,
      userMessage: { id: string; content: string; attachments?: unknown[] }
    ) => {
      const {
        truncateSessionAndSyncUi: activeTruncate,
        streamFromExistingUserMessage: activeStream
      } = latestActionsStateRef.current
      const synced = await activeTruncate(activeSessionId, orderIndex, epoch)
      if (!synced) {
        releaseRetryActionIfSetupFailed(epoch)
        toast.showError(t('agent.chat.resend_failed', '重新发送失败'))
        return
      }
      if (isRetryAborted(epoch, false)) return
      await activeStream(activeSessionId, userMessage, { retryReleaseEpoch: epoch })
    },
    [isRetryAborted, releaseRetryActionIfSetupFailed, toast, t]
  )

  const handleStop = useCallback(() => {
    const sessionId = currentSessionIdRef.current
    const ownsStreamUi = !streamingSessionIdRef || streamingSessionIdRef.current === sessionId
    if (ownsStreamUi) {
      userStoppedStreamRef.current = true
      finishStreamPassRef.current += 1
      setStreamError(null)
      keepPartialOutputAfterUserStop()
    }
    if (sessionId) {
      abortAgentStreamSession(sessionId)
      releaseAgentStreamKeepAlive(sessionId, { force: true })
    }
    toast.showSuccess(t('agent.stream_cancelled', '取消成功'))

    if (retryActionInFlightRef.current) {
      pendingRetryReleaseEpochRef.current = null
      releaseRetryAction()
    }

    if (sessionId && ownsStreamUi) void finishStream(sessionId, { waitForLatestUsage: false })
  }, [
    currentSessionIdRef,
    streamingSessionIdRef,
    userStoppedStreamRef,
    finishStreamPassRef,
    setStreamError,
    keepPartialOutputAfterUserStop,
    retryActionInFlightRef,
    pendingRetryReleaseEpochRef,
    releaseRetryAction,
    finishStream,
    toast,
    t
  ])

  const confirmMessageRetry = useCallback(
    () =>
      dialog.confirm(
        t(
          'agent.chat.retry_confirm',
          '重新发送将删除此消息之后的对话记录，此操作不可撤销。确定继续吗？'
        ),
        {
          title: t('agent.chat.retry', '重新发送/生成'),
          confirmText: t('common.confirm', '确定'),
          destructive: true
        }
      ),
    [dialog, t]
  )

  const ensureDialogueModelConfigured = useCallback(
    (providerId: string | null, modelId: string | null): boolean => {
      if (isConfiguredProviderId(providerId) && isConfiguredDialogueModelId(modelId)) return true
      const openModelPicker = latestActionsStateRef.current.onModelRequired
      if (openModelPicker) openModelPicker()
      else toast.showInfo(t('agent.error.no_model', '请先在输入栏选择一个模型'))
      return false
    },
    [t, toast]
  )

  const handleRegenerate = useCallback(
    async (messageId: string) => {
      const initial = latestActionsStateRef.current
      if (!initial.currentSessionId || !initial.services) return

      const confirmed = await confirmMessageRetry()
      if (!confirmed) return

      const state = latestActionsStateRef.current
      const activeSessionId = state.currentSessionId
      const activeServices = state.services
      if (!activeSessionId || !activeServices) return
      if (!ensureDialogueModelConfigured(state.currentProviderId, state.currentModelId)) return

      const epoch = acquireRetryAction()
      if (epoch === null) return

      try {
        const msgIndex = state.messages.findIndex((m) => m.id === messageId)
        const userMessage = msgIndex > 0 ? state.messages[msgIndex - 1] : undefined
        if (!userMessage || userMessage.role !== 'user') {
          releaseRetryActionIfSetupFailed(epoch)
          return
        }

        await startOptimisticRetryUi(activeSessionId, userMessage.id)
        if (isRetryAborted(epoch)) return

        const dbUser = await activeServices.sessionRepo.getMessageById(userMessage.id)
        if (!dbUser || !activeServices.snapshotRepo) {
          releaseRetryActionIfSetupFailed(epoch)
          return
        }
        if (isRetryAborted(epoch)) return

        await truncateAndStreamUserMessage(activeSessionId, dbUser.orderIndex, epoch, {
          id: userMessage.id,
          content: userMessage.content,
          attachments: userMessage.attachments
        })
      } catch (e) {
        if (userStoppedStreamRef.current) {
          userStoppedStreamRef.current = false
          setStreamError(null)
        } else if (epoch === retryEpochRef.current) {
          setStreamError(e instanceof Error ? e.message : String(e))
        }
        releaseRetryActionIfSetupFailed(epoch)
      }
    },
    [
      confirmMessageRetry,
      ensureDialogueModelConfigured,
      acquireRetryAction,
      startOptimisticRetryUi,
      isRetryAborted,
      truncateAndStreamUserMessage,
      releaseRetryActionIfSetupFailed,
      retryEpochRef,
      userStoppedStreamRef,
      setStreamError
    ]
  )

  const handleResend = useCallback(
    async (messageId: string) => {
      const initial = latestActionsStateRef.current
      if (!initial.currentSessionId || !initial.services?.snapshotRepo) return
      const initialStoreMsg = initial.messages.find((m) => m.id === messageId)
      if (!initialStoreMsg || initialStoreMsg.role !== 'user') return

      const confirmed = await confirmMessageRetry()
      if (!confirmed) return

      const state = latestActionsStateRef.current
      const activeSessionId = state.currentSessionId
      const activeServices = state.services
      if (!activeSessionId || !activeServices?.snapshotRepo) return
      const storeMsg = state.messages.find((m) => m.id === messageId) ?? initialStoreMsg
      if (!storeMsg || storeMsg.role !== 'user') return
      if (!ensureDialogueModelConfigured(state.currentProviderId, state.currentModelId)) return

      const epoch = acquireRetryAction()
      if (epoch === null) return

      try {
        await startOptimisticRetryUi(activeSessionId, messageId)
        if (isRetryAborted(epoch)) return

        const dbMsg = await activeServices.sessionRepo.getMessageById(messageId)
        if (!dbMsg) {
          releaseRetryActionIfSetupFailed(epoch)
          return
        }
        if (isRetryAborted(epoch)) return

        await truncateAndStreamUserMessage(activeSessionId, dbMsg.orderIndex, epoch, {
          id: messageId,
          content: storeMsg.content,
          attachments: storeMsg.attachments
        })
      } catch (e) {
        if (epoch !== retryEpochRef.current) return
        console.error('Failed to resend message', e)
        toast.showError(t('agent.chat.resend_failed', '重新发送失败'))
        releaseRetryActionIfSetupFailed(epoch)
      }
    },
    [
      acquireRetryAction,
      startOptimisticRetryUi,
      isRetryAborted,
      truncateAndStreamUserMessage,
      releaseRetryActionIfSetupFailed,
      toast,
      t,
      confirmMessageRetry,
      ensureDialogueModelConfigured,
      retryEpochRef
    ]
  )

  const handleEditMessage = useCallback(
    async (messageId: string, newContent: string) => {
      const state = latestActionsStateRef.current
      const activeSessionId = state.currentSessionId
      const activeServices = state.services
      const trimmed = newContent.trim()
      if (!activeSessionId || !activeServices?.snapshotRepo || !trimmed) return
      if (!ensureDialogueModelConfigured(state.currentProviderId, state.currentModelId)) return

      const epoch = acquireRetryAction()
      if (epoch === null) return

      try {
        await startOptimisticRetryUi(activeSessionId, messageId, trimmed)
        if (isRetryAborted(epoch)) return

        const dbMsg = await activeServices.sessionRepo.getMessageById(messageId)
        if (!dbMsg || dbMsg.role !== 'user') {
          releaseRetryActionIfSetupFailed(epoch)
          return
        }
        if (isRetryAborted(epoch)) return

        await activeServices.sessionRepo.updateMessageTextPart(messageId, trimmed)
        if (isRetryAborted(epoch)) return

        const storeMsg = state.messages.find((m) => m.id === messageId)
        await truncateAndStreamUserMessage(activeSessionId, dbMsg.orderIndex, epoch, {
          id: messageId,
          content: trimmed,
          attachments: storeMsg?.attachments
        })
      } catch (e) {
        if (epoch !== retryEpochRef.current) return
        console.error('Failed to edit message', e)
        toast.showError(t('agent.chat.resend_failed', '重新发送失败'))
        releaseRetryActionIfSetupFailed(epoch)
      }
    },
    [
      acquireRetryAction,
      startOptimisticRetryUi,
      isRetryAborted,
      truncateAndStreamUserMessage,
      ensureDialogueModelConfigured,
      releaseRetryActionIfSetupFailed,
      toast,
      t,
      retryEpochRef
    ]
  )

  const handleSaveAssistantEdit = useCallback(
    async (messageId: string, newContent: string) => {
      const trimmed = newContent.trim()
      if (!services || !trimmed) return
      try {
        await persistAssistantMessageTextEdit({
          sessionId: currentSessionId,
          messageId,
          trimmedContent: trimmed,
          sessionRepo: services.sessionRepo,
          sessionManager: services.sessionManager,
          onPatchCachedMessage,
          onInvalidateSessionMessages,
          reloadMessagesFromDb
        })
      } catch (e) {
        console.error('Failed to save assistant message edit', e)
        toast.showError(t('common.save_failed', '保存失败'))
      }
    },
    [
      currentSessionId,
      onInvalidateSessionMessages,
      onPatchCachedMessage,
      reloadMessagesFromDb,
      services,
      toast,
      t
    ]
  )

  const handleDeleteMessage = useCallback(
    async (messageId: string) => {
      if (!currentSessionId || !services) return
      const confirmed = await dialog.confirm(
        t('agent.chat.delete_msg_confirm', '您确定要删除这条消息历史吗？此操作不可逆转。'),
        { confirmText: t('common.delete', '删除'), destructive: true }
      )
      if (!confirmed) return
      bumpReloadEpoch?.()
      onInvalidateSessionMessages?.(currentSessionId)
      getSharedSessionInbox().cancelAllPending(currentSessionId)
      try {
        const ids = await services.sessionRepo.listMessageIdsFromMessageAndFollowing(
          currentSessionId,
          messageId
        )
        const parts = ids.length > 0 ? await services.sessionRepo.getPartsByMessageIds(ids) : []
        await services.sessionRepo.deleteMessageAndFollowing(currentSessionId, messageId)
        onInvalidateSessionMessages?.(currentSessionId)
        if (services.snapshotRepo) {
          await reconcileCompressionStateAfterTruncate(
            services.sessionRepo,
            services.snapshotRepo,
            currentSessionId
          )
        }
        await cleanupAttachmentsForParts(services.attachmentManager, currentSessionId, parts)
        await services.sessionManager.flushSessionToDisk(currentSessionId)
        const synced = await reloadMessagesFromDb(currentSessionId, { preserveWindow: false })
        if (!synced) toast.showError(t('common.delete_failed', '删除失败'))
      } catch (e) {
        console.error('Failed to delete message', e)
        toast.showError(t('common.delete_failed', '删除失败'))
      }
    },
    [
      currentSessionId,
      services,
      dialog,
      t,
      toast,
      reloadMessagesFromDb,
      bumpReloadEpoch,
      onInvalidateSessionMessages
    ]
  )

  return {
    isRetryActionBusy,
    releaseRetryAction,
    handleStop,
    handleRegenerate,
    handleResend,
    handleEditMessage,
    handleSaveAssistantEdit,
    handleDeleteMessage
  }
}
