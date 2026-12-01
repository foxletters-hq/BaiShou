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
import { syncEditedMessageTextInUiAndCache } from './mobile-message-edit-sync.util'
import type { UseAgentStreamActionsOptions } from './useAgentStream-types'

export function useAgentStreamActions({
  refs,
  currentSessionId,
  currentProviderId,
  currentModelId,
  bumpReloadEpoch,
  onModelRequired,
  onInvalidateSessionMessages,
  onPatchCachedMessage,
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
    currentSessionIdRef
  } = refs

  const beginRetryAction = useCallback(() => {
    const epoch = ++retryEpochRef.current
    finishStreamPassRef.current += 1
    bumpReloadEpoch?.()
    interruptActiveStream()
    resetCompressionBuffers()
    setIsCompressing(false)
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
    if (
      retryActionInFlightRef.current ||
      isStreamingRef.current ||
      isStreamBridgeActiveRef.current ||
      streamPresentationLingerRef.current
    ) {
      return null
    }
    retryActionInFlightRef.current = true
    setIsRetryActionBusy(true)
    return beginRetryAction()
  }, [
    retryActionInFlightRef,
    isStreamingRef,
    isStreamBridgeActiveRef,
    streamPresentationLingerRef,
    beginRetryAction
  ])

  const releaseRetryActionIfSetupFailed = useCallback(
    (epoch: number) => {
      if (pendingRetryReleaseEpochRef.current !== null) return
      if (epoch !== retryEpochRef.current) return
      releaseRetryAction()
    },
    [pendingRetryReleaseEpochRef, retryEpochRef, releaseRetryAction]
  )

  const handleStop = useCallback(() => {
    const sessionId = currentSessionIdRef.current
    userStoppedStreamRef.current = true
    finishStreamPassRef.current += 1
    setStreamError(null)
    keepPartialOutputAfterUserStop()
    if (sessionId) {
      abortAgentStreamSession(sessionId)
      releaseAgentStreamKeepAlive(sessionId, { force: true })
    }
    toast.showSuccess(t('agent.stream_cancelled', '取消成功'))

    if (retryActionInFlightRef.current) {
      pendingRetryReleaseEpochRef.current = null
      releaseRetryAction()
    }

    if (sessionId) {
      void finishStream(sessionId, { waitForLatestUsage: false })
    }
  }, [
    currentSessionIdRef,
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

  const confirmMessageRetry = useCallback(async () => {
    return dialog.confirm(
      t(
        'agent.chat.retry_confirm',
        '重新发送将删除此消息之后的对话记录，此操作不可撤销。确定继续吗？'
      ),
      {
        title: t('agent.chat.retry', '重新发送/生成'),
        confirmText: t('common.confirm', '确定'),
        destructive: true
      }
    )
  }, [dialog, t])

  const ensureDialogueModelConfigured = useCallback(
    (providerId: string | null, modelId: string | null): boolean => {
      if (isConfiguredProviderId(providerId) && isConfiguredDialogueModelId(modelId)) return true
      if (latestActionsStateRef.current.onModelRequired) {
        latestActionsStateRef.current.onModelRequired()
      } else {
        toast.showInfo(t('agent.error.no_model', '请先在输入栏选择一个模型'))
      }
      return false
    },
    [t, toast]
  )

  const handleRegenerate = useCallback(
    async (messageId: string) => {
      if (
        !latestActionsStateRef.current.currentSessionId ||
        !latestActionsStateRef.current.services
      )
        return

      const confirmed = await confirmMessageRetry()
      if (!confirmed) return

      const {
        currentSessionId: activeSessionId,
        currentProviderId: activeProviderId,
        currentModelId: activeModelId,
        messages: activeMessages,
        services: activeServices,
        streamFromExistingUserMessage: activeStreamFromExisting,
        truncateSessionAndSyncUi: activeTruncate
      } = latestActionsStateRef.current
      if (!activeSessionId || !activeServices) return

      if (!ensureDialogueModelConfigured(activeProviderId, activeModelId)) return

      const epoch = acquireRetryAction()
      if (epoch === null) return

      const failRegenerate = (errorMsg: string) => {
        if (epoch !== retryEpochRef.current) return
        if (userStoppedStreamRef.current) return
        setStreamError(errorMsg)
      }

      try {
        const msgIndex = activeMessages.findIndex((m) => m.id === messageId)
        if (msgIndex <= 0) {
          releaseRetryActionIfSetupFailed(epoch)
          return
        }
        const userMessage = activeMessages[msgIndex - 1]
        if (userMessage.role !== 'user') {
          releaseRetryActionIfSetupFailed(epoch)
          return
        }

        const dbUser = await activeServices.sessionRepo.getMessageById(userMessage.id)
        if (!dbUser || !activeServices.snapshotRepo) {
          releaseRetryActionIfSetupFailed(epoch)
          return
        }
        if (epoch !== retryEpochRef.current) return

        const synced = await activeTruncate(activeSessionId, dbUser.orderIndex, epoch)
        if (!synced) {
          releaseRetryActionIfSetupFailed(epoch)
          toast.showError(t('agent.chat.resend_failed', '重新发送失败'))
          return
        }

        await activeStreamFromExisting(
          activeSessionId,
          {
            id: userMessage.id,
            content: userMessage.content,
            attachments: userMessage.attachments
          },
          { retryReleaseEpoch: epoch }
        )
      } catch (e) {
        if (userStoppedStreamRef.current) {
          userStoppedStreamRef.current = false
          setStreamError(null)
        } else {
          const msg = e instanceof Error ? e.message : String(e)
          failRegenerate(msg)
        }
        releaseRetryActionIfSetupFailed(epoch)
      }
    },
    [
      toast,
      t,
      confirmMessageRetry,
      ensureDialogueModelConfigured,
      acquireRetryAction,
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

      const {
        currentSessionId: activeSessionId,
        currentProviderId: activeProviderId,
        currentModelId: activeModelId,
        messages: activeMessages,
        services: activeServices,
        streamFromExistingUserMessage: activeStreamFromExisting,
        truncateSessionAndSyncUi: activeTruncate
      } = latestActionsStateRef.current
      if (!activeSessionId || !activeServices?.snapshotRepo) return
      const storeMsg = activeMessages.find((m) => m.id === messageId) ?? initialStoreMsg
      if (!storeMsg || storeMsg.role !== 'user') return

      if (!ensureDialogueModelConfigured(activeProviderId, activeModelId)) return

      const epoch = acquireRetryAction()
      if (epoch === null) return

      try {
        const dbMsg = await activeServices.sessionRepo.getMessageById(messageId)
        if (!dbMsg) {
          releaseRetryActionIfSetupFailed(epoch)
          return
        }
        if (epoch !== retryEpochRef.current) return

        const synced = await activeTruncate(activeSessionId, dbMsg.orderIndex, epoch)
        if (!synced) {
          releaseRetryActionIfSetupFailed(epoch)
          toast.showError(t('agent.chat.resend_failed', '重新发送失败'))
          return
        }

        await activeStreamFromExisting(
          activeSessionId,
          {
            id: messageId,
            content: storeMsg.content,
            attachments: storeMsg.attachments
          },
          { retryReleaseEpoch: epoch }
        )
      } catch (e) {
        if (epoch !== retryEpochRef.current) return
        console.error('Failed to resend message', e)
        toast.showError(t('agent.chat.resend_failed', '重新发送失败'))
        releaseRetryActionIfSetupFailed(epoch)
      }
    },
    [
      acquireRetryAction,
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
      const {
        currentSessionId: activeSessionId,
        currentProviderId: activeProviderId,
        currentModelId: activeModelId,
        messages: activeMessages,
        services: activeServices,
        streamFromExistingUserMessage: activeStreamFromExisting,
        truncateSessionAndSyncUi: activeTruncate
      } = latestActionsStateRef.current
      if (!activeSessionId || !activeServices?.snapshotRepo || !newContent.trim()) return

      if (!ensureDialogueModelConfigured(activeProviderId, activeModelId)) return

      const epoch = acquireRetryAction()
      if (epoch === null) return

      try {
        const dbMsg = await activeServices.sessionRepo.getMessageById(messageId)
        if (!dbMsg || dbMsg.role !== 'user') {
          releaseRetryActionIfSetupFailed(epoch)
          return
        }
        if (epoch !== retryEpochRef.current) return

        await activeServices.sessionRepo.updateMessageTextPart(messageId, newContent.trim())
        if (epoch !== retryEpochRef.current) return

        const synced = await activeTruncate(activeSessionId, dbMsg.orderIndex, epoch)
        if (!synced) {
          releaseRetryActionIfSetupFailed(epoch)
          toast.showError(t('agent.chat.resend_failed', '重新发送失败'))
          return
        }

        const storeMsg = activeMessages.find((m) => m.id === messageId)
        await activeStreamFromExisting(
          activeSessionId,
          {
            id: messageId,
            content: newContent.trim(),
            attachments: storeMsg?.attachments
          },
          { retryReleaseEpoch: epoch }
        )
      } catch (e) {
        if (epoch !== retryEpochRef.current) return
        console.error('Failed to edit message', e)
        toast.showError(t('agent.chat.resend_failed', '重新发送失败'))
        releaseRetryActionIfSetupFailed(epoch)
      }
    },
    [
      acquireRetryAction,
      ensureDialogueModelConfigured,
      releaseRetryActionIfSetupFailed,
      toast,
      t,
      retryEpochRef
    ]
  )

  const handleSaveAssistantEdit = useCallback(
    async (messageId: string, newContent: string) => {
      if (!services || !newContent.trim()) return
      const trimmed = newContent.trim()
      try {
        await services.sessionRepo.updateMessageTextPart(messageId, trimmed)
        const needsReload = syncEditedMessageTextInUiAndCache({
          sessionId: currentSessionId,
          messageId,
          newContent: trimmed,
          onPatchCachedMessage,
          onInvalidateSessionMessages
        })
        if (currentSessionId) {
          await services.sessionManager.flushSessionToDisk(currentSessionId)
          if (needsReload) {
            await reloadMessagesFromDb(currentSessionId, { preserveWindow: true })
          }
        }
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
        if (!synced) {
          toast.showError(t('common.delete_failed', '删除失败'))
        }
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
