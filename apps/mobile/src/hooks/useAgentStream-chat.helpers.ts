import { useCallback, useRef, type MutableRefObject } from 'react'
import { useTranslation } from 'react-i18next'
import { useNativeToast } from '@baishou/ui/native'
import { useAgentGateInboxStore, useAgentStore } from '@baishou/store'
import {
  claimAgentStreamSession,
  clearPendingAgentStreamStop,
  getSharedSessionInbox,
  releaseAgentStreamSession
} from '@baishou/ai'
import {
  isConfiguredDialogueModelId,
  isConfiguredProviderId,
  type MockChatAttachment
} from '@baishou/shared'

import { saveUserMessage } from '../services/mobile-agent-message.service'
import type { MobileSettingsManagerLike } from '../stores'
import { mapSavedAttachmentsForMobileUi } from '../utils/mobile-attachment-ui.util'
import {
  acquireAgentStreamKeepAlive,
  releaseAgentStreamKeepAlive
} from '../services/mobile-agent-keep-alive.service'
import { sessionFileWatcher } from '../services/session-file-watcher.service'
import type { AgentStreamOverrides, AgentStreamRefs } from './useAgentStream-types'

export interface UseAgentStreamChatOptions {
  refs: AgentStreamRefs
  isStreaming: boolean
  currentSessionId: string | null
  currentProviderId: string | null
  currentModelId: string | null
  currentAssistant: { id?: string; name?: string } | null
  onSessionCreated?: (sessionId: string) => void
  onSessionListRefresh?: () => void
  setIsStreaming: (value: boolean) => void
  setStreamError: (value: string | null) => void
  setIsCompressing: (value: boolean) => void
  setCompressionText: (value: string) => void
  setCompressionReasoning: (value: string) => void
  setCompressionTriggerMessageId: (value: string | null) => void
  appendStreamingTextDelta: (chunk: string) => void
  appendStreamingReasoningDelta: (chunk: string) => void
  handleToolCallStart: (toolName: string, args?: unknown, toolCallId?: string) => void
  handleToolCallResult: (toolName: string, result: unknown, toolCallId?: string) => void
  hasStreamOutput: () => boolean
  interruptActiveStream: (options?: { keepStreamingFlag?: boolean }) => void
  resetStreamingBuffers: () => void
  resetCompressionBuffers: () => void
  finishStream: (
    sessionId: string,
    options?: { waitForLatestUsage?: boolean; releaseRetryEpoch?: number }
  ) => Promise<void>
  releaseRetryAction: () => void
  onModelRequired?: () => void
  onInvalidateSessionMessages?: (sessionId: string) => void
}

export interface MobileOutgoingSendMeta {
  displayText?: string
  skillRefs?: Array<{ command: string; content: string }>
  fileRefs?: unknown[]
}

export async function persistAndBuildMobileUserMessage(params: {
  services: {
    sessionRepo: Parameters<typeof saveUserMessage>[0]
    sessionManager: Parameters<typeof saveUserMessage>[1]
    pathService: Parameters<typeof saveUserMessage>[2]
    fileSystem: Parameters<typeof saveUserMessage>[3]
    settingsManager?: MobileSettingsManagerLike | null
  }
  sessionId: string
  userMessageId?: string
  text: string
  attachments?: unknown[]
  currentModelId: string | null
  currentProviderId: string | null
  meta?: MobileOutgoingSendMeta
}): Promise<
  | { error: string }
  | {
      userMessageId: string
      savedAttachments: unknown[] | undefined
      uiAttachments: MockChatAttachment[] | undefined
    }
> {
  const {
    services,
    sessionId,
    userMessageId,
    text,
    attachments,
    currentModelId,
    currentProviderId,
    meta
  } = params
  const saveResult = await saveUserMessage(
    services.sessionRepo,
    services.sessionManager,
    services.pathService,
    services.fileSystem,
    {
      sessionId,
      ...(userMessageId ? { userMessageId } : {}),
      text,
      attachments,
      modelId: currentModelId || undefined,
      providerType: currentProviderId || undefined,
      displayText: meta?.displayText,
      skillRefs: meta?.skillRefs,
      fileRefs: meta?.fileRefs,
      settingsManager: services.settingsManager
    }
  )
  if ('error' in saveResult) {
    return { error: saveResult.error }
  }

  let uiAttachments: MockChatAttachment[] | undefined
  if (saveResult.attachments?.length) {
    const [rootDir, attachmentsBaseDir] = services.pathService
      ? await Promise.all([
          services.pathService.getRootDirectory(),
          services.pathService.getAttachmentsBaseDirectory()
        ])
      : [undefined, undefined]
    uiAttachments = mapSavedAttachmentsForMobileUi(
      saveResult.attachments,
      rootDir,
      attachmentsBaseDir
    )
  }

  return {
    userMessageId: saveResult.userMessageId,
    savedAttachments: saveResult.attachments,
    uiAttachments
  }
}

export function useStreamFromExistingUserMessage(params: {
  refs: AgentStreamRefs
  currentProviderId: string | null
  currentModelId: string | null
  setIsStreaming: (value: boolean) => void
  setStreamError: (value: string | null) => void
  setIsCompressing: (value: string extends never ? never : boolean) => void
  setCompressionText: (value: string) => void
  setCompressionReasoning: (value: string) => void
  setCompressionTriggerMessageId: (value: string | null) => void
  interruptActiveStream: (options?: { keepStreamingFlag?: boolean }) => void
  resetStreamingBuffers: () => void
  resetCompressionBuffers: () => void
  invokeAgentStreamChat: (
    sessionId: string,
    userText: string,
    overrides: AgentStreamOverrides,
    onFail: (errorMsg: string) => void,
    onClaimReplaced?: (claim: ReturnType<typeof claimAgentStreamSession>) => void
  ) => Promise<void>
  finishStream: (
    sessionId: string,
    options?: { waitForLatestUsage?: boolean; releaseRetryEpoch?: number }
  ) => Promise<void>
  releaseRetryAction: () => void
  onModelRequired?: () => void
  scheduleMobileDrainWhenIdle: (sessionId: string) => void
  drainAgainSessionsRef: MutableRefObject<Set<string>>
  drainAfterSteerAbortRef: MutableRefObject<Set<string>>
}) {
  const {
    refs,
    currentProviderId,
    currentModelId,
    setIsStreaming,
    setStreamError,
    setIsCompressing,
    setCompressionText,
    setCompressionReasoning,
    setCompressionTriggerMessageId,
    interruptActiveStream,
    resetStreamingBuffers,
    resetCompressionBuffers,
    invokeAgentStreamChat,
    finishStream,
    releaseRetryAction,
    onModelRequired,
    scheduleMobileDrainWhenIdle,
    drainAgainSessionsRef,
    drainAfterSteerAbortRef
  } = params
  const { t } = useTranslation()
  const toast = useNativeToast()
  const setLoading = useAgentStore((s) => s.setLoading)
  const {
    searchModeRef,
    streamAbortRef,
    streamAttemptErrorRef,
    userStoppedStreamRef,
    pendingRetryReleaseEpochRef,
    isStreamingRef
  } = refs

  const latestModelSelectionRef = useRef({ currentProviderId, currentModelId, onModelRequired })
  latestModelSelectionRef.current = { currentProviderId, currentModelId, onModelRequired }

  return useCallback(
    async (
      sessionId: string,
      userMessage: { id: string; content: string; attachments?: unknown[] },
      options?: { retryReleaseEpoch?: number }
    ) => {
      const {
        currentProviderId: activeProviderId,
        currentModelId: activeModelId,
        onModelRequired: openModelPicker
      } = latestModelSelectionRef.current
      if (
        !isConfiguredProviderId(activeProviderId) ||
        !isConfiguredDialogueModelId(activeModelId)
      ) {
        if (openModelPicker) {
          openModelPicker()
        } else {
          toast.showInfo(t('agent.error.no_model', '请先在输入栏选择一个模型'))
        }
        if (options?.retryReleaseEpoch !== undefined) {
          releaseRetryAction()
        }
        return
      }

      const releaseEpoch = options?.retryReleaseEpoch ?? null
      if (releaseEpoch !== null) {
        pendingRetryReleaseEpochRef.current = releaseEpoch
      }

      const fail = (errorMsg: string) => {
        if (!userStoppedStreamRef.current) setStreamError(errorMsg)
      }

      userStoppedStreamRef.current = false
      clearPendingAgentStreamStop(sessionId)
      interruptActiveStream()
      sessionFileWatcher.suppressSession(sessionId)
      let claim = claimAgentStreamSession(sessionId)
      streamAbortRef.current = claim.abort
      isStreamingRef.current = true
      setLoading(true)
      setIsStreaming(true)
      acquireAgentStreamKeepAlive(sessionId)
      setStreamError(null)
      useAgentGateInboxStore.getState().clearResolvedLiveForSession(sessionId)
      resetStreamingBuffers()
      resetCompressionBuffers()
      setIsCompressing(false)
      setCompressionText('')
      setCompressionReasoning('')
      setCompressionTriggerMessageId(null)

      let stoppedByUser = false
      try {
        await invokeAgentStreamChat(
          sessionId,
          userMessage.content,
          {
            providerId: activeProviderId || undefined,
            modelId: activeModelId || undefined,
            searchMode: searchModeRef.current,
            abortSignal: claim.signal,
            userMessageId: userMessage.id,
            skipUserMessageRecording: true,
            forceRecompress: true,
            streamClaimGeneration: claim.generation,
            attachments: userMessage.attachments
          },
          fail,
          (nextClaim) => {
            claim = nextClaim
          }
        )
        stoppedByUser = userStoppedStreamRef.current
        if (stoppedByUser) setStreamError(null)
        await finishStream(sessionId, {
          waitForLatestUsage: !stoppedByUser && !streamAttemptErrorRef.current,
          releaseRetryEpoch: releaseEpoch ?? undefined
        })
      } catch (e) {
        stoppedByUser = userStoppedStreamRef.current
        if (stoppedByUser) setStreamError(null)
        else fail(e instanceof Error ? e.message : String(e))
        await finishStream(sessionId, {
          waitForLatestUsage: false,
          releaseRetryEpoch: releaseEpoch ?? undefined
        })
      } finally {
        releaseAgentStreamSession(sessionId, claim.generation)
        releaseAgentStreamKeepAlive(sessionId)
        const steered = drainAfterSteerAbortRef.current.delete(sessionId)
        userStoppedStreamRef.current = false
        if (
          (!stoppedByUser || steered) &&
          (drainAgainSessionsRef.current.delete(sessionId) ||
            getSharedSessionInbox().listPending(sessionId).length > 0)
        ) {
          scheduleMobileDrainWhenIdle(sessionId)
        }
      }
    },
    [
      toast,
      t,
      finishStream,
      interruptActiveStream,
      releaseRetryAction,
      resetStreamingBuffers,
      resetCompressionBuffers,
      setLoading,
      setIsStreaming,
      setStreamError,
      setIsCompressing,
      setCompressionText,
      setCompressionReasoning,
      setCompressionTriggerMessageId,
      invokeAgentStreamChat,
      scheduleMobileDrainWhenIdle,
      drainAgainSessionsRef,
      drainAfterSteerAbortRef,
      searchModeRef,
      streamAbortRef,
      streamAttemptErrorRef,
      userStoppedStreamRef,
      pendingRetryReleaseEpochRef,
      isStreamingRef
    ]
  )
}
