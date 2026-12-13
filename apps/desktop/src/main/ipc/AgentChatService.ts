import {
  DEFAULT_ASSISTANT_COMPRESS_KEEP_TURNS,
  DEFAULT_ASSISTANT_COMPRESS_TOKEN_THRESHOLD,
  DEFAULT_ASSISTANT_CONTEXT_WINDOW,
  DEFAULT_LATTE_ASSISTANT_ID,
  SYSTEM_LATTE_ASSISTANT_ID,
  logger,
  assistantRowToEmojiPrefs,
  isAgentStreamAbortError,
  type AssistantEmojiPrefs,
  type SessionInputDelivery,
  type SessionInputRecord
} from '@baishou/shared'
import {
  AgentChatCoreService,
  PrecomputedCompactionStore,
  emitAgentSessionRuntime,
  getSharedSessionInbox,
  isAgentStreamClaimDiscardingOutput,
  isAgentStreamSessionBusy,
  reconcileCompressionStateAfterTruncate
} from '@baishou/ai'
import { connectionManager } from '@baishou/database-desktop'
import { cleanupAttachmentsForParts } from '@baishou/core-desktop'
import {
  beginMainStreamSnapshot,
  clearMainStreamSnapshot,
  ElectronStreamEmitter,
  getActiveMainStreamSnapshot
} from './electron-stream-emitter'
import {
  getAgentManagers,
  toolRegistry,
  createDiarySearcher,
  createWebSearchResultFetcher,
  createFetchSearchPage,
  buildStreamConfig,
  resolveStreamDialogueSelection,
  applySessionReasoningEffort
} from './agent-helpers'
import { buildCompanionStreamHost } from './companion-stream-host'
import { resolveActiveVaultId } from './vault.ipc'
import { searchService } from '../services/search.service'
import { cancelAllAgentGateSessions, cancelAgentGateSession } from '../services/agent-gate.service'
import {
  drainSessionInbox,
  isSessionInboxDraining,
  markDrainAfterAbort,
  scheduleDrainWhenIdle,
  takeDrainAfterAbort,
  waitForSessionInboxDrainLock
} from '../services/session-inbox-drain'
import { initDesktopSessionInboxStore } from '../services/session-inbox.store'

function isCompanionSessionBusy(sessionId: string): boolean {
  return (
    isAgentStreamSessionBusy(sessionId) ||
    Boolean(getActiveMainStreamSnapshot(sessionId)) ||
    isSessionInboxDraining(sessionId)
  )
}

async function drainCompanionInbox(
  event: Electron.IpcMainInvokeEvent,
  sessionId: string
): Promise<void> {
  await initDesktopSessionInboxStore()
  await drainSessionInbox({
    sessionId,
    isBusy: (id) => isAgentStreamSessionBusy(id) || Boolean(getActiveMainStreamSnapshot(id)),
    logLabel: 'CompanionChat',
    runPromoted: async (promoted) => {
      const payload = (promoted.payload ?? {}) as {
        providerId?: string
        modelId?: string
        reasoningEffort?: string
        searchMode?: boolean
        attachments?: unknown[]
      }
      const chatResult = await AgentChatService.chat(event, {
        sessionId,
        text: promoted.text,
        userMsgId: promoted.userMessageId,
        providerId: payload.providerId,
        modelId: payload.modelId,
        reasoningEffort: payload.reasoningEffort,
        searchMode: payload.searchMode,
        attachments: payload.attachments,
        skipInboxDrain: true
      })
      return chatResult === 'aborted' ? 'aborted' : 'ok'
    }
  })
}

export class AgentChatService {
  public static stopStream(sessionId?: string) {
    clearMainStreamSnapshot(sessionId)
    if (sessionId) {
      cancelAgentGateSession(sessionId, 'stream_stopped')
    } else {
      cancelAllAgentGateSessions('stream_stopped')
    }
    const stopped = AgentChatCoreService.stopStream(sessionId)
    searchService.requestAbort()
    void searchService.closeAllSearchWindows()
    return stopped
  }

  /**
   * 切存储根目录、切小窝、导入备份或重建数据库前调用：
   * 立即终止所有在途对话与 AgentGate 阻塞，标记丢弃未落库输出，防止旧闭包写入已关闭 DB。
   */
  public static stopStreamForTeardown(reason = 'runtime-teardown') {
    clearMainStreamSnapshot()
    cancelAllAgentGateSessions(reason)
    const stopped = AgentChatCoreService.stopStream(undefined, { discardOutput: true })
    PrecomputedCompactionStore.invalidateAll()
    searchService.requestAbort()
    void searchService.closeAllSearchWindows()
    return stopped
  }

  public static resetAbortController() {
    AgentChatCoreService.resetAbortController()
  }

  public static async getAssistantSessionPrefs(sessionId: string): Promise<{
    assistantContextWindow?: number
    compressTokenThreshold?: number
    compressKeepTurns?: number
    compressSystemPrompt?: string | null
    compressModelContextWindow?: number | null
    compressPreserveRecentTokens?: number | null
    activeVaultId?: string
    assistantEmojiPrefs?: AssistantEmojiPrefs
  }> {
    let activeVaultId: string | undefined
    try {
      activeVaultId = resolveActiveVaultId()
    } catch {
      activeVaultId = undefined
    }
    try {
      const { realSessionRepo, realAssistantRepo } = getAgentManagers()
      const session = await realSessionRepo.getSessionById(sessionId)
      const linkedAssistantId = session?.assistantId?.trim()
      let assistant = linkedAssistantId
        ? await realAssistantRepo.findById(linkedAssistantId)
        : undefined
      if (!assistant) {
        assistant =
          (await realAssistantRepo.findById(SYSTEM_LATTE_ASSISTANT_ID)) ??
          (await realAssistantRepo.findById(DEFAULT_LATTE_ASSISTANT_ID))
      }
      if (!assistant) {
        const all = await realAssistantRepo.findAll()
        assistant = all.find((row) => row.isDefault) ?? all[0]
      }
      if (!assistant) {
        return activeVaultId ? { activeVaultId } : {}
      }
      const rawThreshold = assistant.compressTokenThreshold
      return {
        assistantContextWindow: DEFAULT_ASSISTANT_CONTEXT_WINDOW,
        compressTokenThreshold:
          rawThreshold != null && rawThreshold > 0
            ? rawThreshold
            : DEFAULT_ASSISTANT_COMPRESS_TOKEN_THRESHOLD,
        compressKeepTurns: assistant.compressKeepTurns ?? DEFAULT_ASSISTANT_COMPRESS_KEEP_TURNS,
        compressSystemPrompt: assistant.compressSystemPrompt ?? null,
        compressModelContextWindow: assistant.compressModelContextWindow ?? null,
        compressPreserveRecentTokens: assistant.compressPreserveRecentTokens ?? null,
        ...(activeVaultId ? { activeVaultId } : {}),
        assistantEmojiPrefs: assistantRowToEmojiPrefs(assistant)
      }
    } catch (e: unknown) {
      logger.warn(
        'Failed to load assistant session prefs:',
        e instanceof Error ? e.message : String(e)
      )
      return activeVaultId ? { activeVaultId } : {}
    }
  }

  public static async getAssistantContextWindow(sessionId: string): Promise<number | undefined> {
    const prefs = await this.getAssistantSessionPrefs(sessionId)
    return prefs.assistantContextWindow
  }

  public static async buildStreamConfigForSession(
    sessionId: string,
    requestedProviderId?: string,
    requestedModelId?: string,
    searchMode?: boolean
  ) {
    const prefs = await this.getAssistantSessionPrefs(sessionId)
    return buildStreamConfig(
      requestedProviderId,
      requestedModelId,
      searchMode,
      prefs.assistantContextWindow,
      prefs.assistantEmojiPrefs,
      prefs
    )
  }

  public static async runStreamChat(params: {
    event: Electron.IpcMainInvokeEvent
    sessionId: string
    userText: string
    userMessageId?: string
    provider: unknown
    modelId: string
    systemModels: unknown
    userConfig: unknown
    attachments?: unknown[]
    skipUserMessageRecording?: boolean
    forceRecompress?: boolean
  }) {
    const { realSessionRepo, realSnapshotRepo, sessionManager } = getAgentManagers()
    beginMainStreamSnapshot(params.sessionId)
    const emitter = new ElectronStreamEmitter(params.event)
    const streamHost = await buildCompanionStreamHost({
      sessionId: params.sessionId,
      systemModels: params.systemModels
    })

    try {
      return await AgentChatCoreService.runStreamChat({
        ...streamHost,
        emitter,
        sessionId: params.sessionId,
        userText: params.userText,
        userMessageId: params.userMessageId,
        provider: params.provider,
        modelId: params.modelId,
        systemModels: params.systemModels,
        userConfig: params.userConfig,
        attachments: params.attachments,
        skipUserMessageRecording: params.skipUserMessageRecording,
        forceRecompress: params.forceRecompress,
        realSessionRepo,
        realSnapshotRepo,
        toolRegistry,
        diarySearcher: createDiarySearcher(),
        webSearchResultFetcher: createWebSearchResultFetcher(),
        fetchSearchPage: createFetchSearchPage(),
        flushSessionToDisk: async (sessionId) => {
          // SQLite 已完成落库：登记 dirty + 防抖落盘并立即放行 agent:stream-finish，避免回复刚结束时同步写盘阻塞渲染与切页
          sessionManager.notifySessionMutated(sessionId, 'debounced')
        }
      })
    } finally {
      clearMainStreamSnapshot(params.sessionId)
    }
  }

  public static async chat(
    event: Electron.IpcMainInvokeEvent,
    args: {
      sessionId: string
      text: string
      providerId?: string
      modelId?: string
      attachments?: unknown[]
      searchMode?: boolean
      userMsgId?: string
      reasoningEffort?: string
      /** 内部 drain 循环调用时跳过 finally 再入队，避免与锁冲突 */
      skipInboxDrain?: boolean
    }
  ): Promise<boolean | 'aborted'> {
    /** 正常结束才 drain；Stop/abort 或运行时切库收尾均不排空 inbox */
    let shouldDrainInbox = false
    let discardedForTeardown = false
    beginMainStreamSnapshot(args.sessionId)
    try {
      const prefs = await this.getAssistantSessionPrefs(args.sessionId)
      const resolved = await resolveStreamDialogueSelection({
        sessionId: args.sessionId,
        requestedProviderId: args.providerId,
        requestedModelId: args.modelId
      })
      const { provider, systemModels, userConfig } = await buildStreamConfig(
        resolved.providerId,
        resolved.modelId,
        args.searchMode,
        prefs.assistantContextWindow,
        prefs.assistantEmojiPrefs,
        prefs
      )

      const mergedUserConfig = applySessionReasoningEffort(
        userConfig as Record<string, unknown>,
        args.reasoningEffort
      )

      const streamResult = await this.runStreamChat({
        event,
        sessionId: args.sessionId,
        userText: args.text,
        userMessageId: args.userMsgId,
        provider,
        modelId: resolved.modelId,
        systemModels,
        userConfig: mergedUserConfig,
        attachments: args.attachments,
        skipUserMessageRecording: Boolean(args.userMsgId)
      })

      if (streamResult?.discardedForTeardown) {
        discardedForTeardown = true
        return 'aborted'
      }
      if (streamResult?.aborted) {
        return 'aborted'
      }
      shouldDrainInbox = !args.skipInboxDrain
      return true
    } catch (error: unknown) {
      const tornDown = discardedForTeardown || isAgentStreamClaimDiscardingOutput(args.sessionId)
      if (isAgentStreamAbortError(error)) {
        if (tornDown) {
          discardedForTeardown = true
          return 'aborted'
        }
        cancelAgentGateSession(args.sessionId, 'stream_stopped')
        try {
          if (connectionManager?.isConnected?.() !== false) {
            await getAgentManagers().sessionManager.flushSessionToDisk(args.sessionId)
          }
        } catch (e: unknown) {
          logger.error(
            'Agent IPC persistence SSOT Error after abort',
            e instanceof Error ? e.message : String(e)
          )
        }
        if (!event.sender.isDestroyed()) {
          event.sender.send('agent:stream-finish', { sessionId: args.sessionId, success: true })
        }
        return 'aborted'
      }
      if (tornDown) {
        discardedForTeardown = true
        logger.info(
          '[AgentChatService] Suppressed stream error during runtime teardown:',
          error instanceof Error ? error.message : String(error)
        )
        return 'aborted'
      }
      logger.error(
        'Agent IPC stream error:',
        error instanceof Error ? error.message : String(error)
      )
      if (!event.sender.isDestroyed()) {
        event.sender.send('agent:stream-finish', {
          sessionId: args.sessionId,
          error: error instanceof Error ? error.message : 'Stream Error'
        })
      }
      return false
    } finally {
      clearMainStreamSnapshot(args.sessionId)
      AgentChatCoreService.resetAbortController()
      const hadPendingDrainAfterAbort = takeDrainAfterAbort(args.sessionId)
      if (!discardedForTeardown && (shouldDrainInbox || hadPendingDrainAfterAbort)) {
        scheduleDrainWhenIdle({
          sessionId: args.sessionId,
          isBusy: (id) => isCompanionSessionBusy(id),
          run: () => drainCompanionInbox(event, args.sessionId)
        })
      }
    }
  }

  public static async admit(
    event: Electron.IpcMainInvokeEvent,
    args: {
      sessionId: string
      text: string
      delivery?: SessionInputDelivery
      userMessageId?: string
      providerId?: string
      modelId?: string
      reasoningEffort?: string
      searchMode?: boolean
      attachments?: unknown[]
    }
  ): Promise<{ input: SessionInputRecord; started: boolean; queued: boolean }> {
    await initDesktopSessionInboxStore()
    const inbox = getSharedSessionInbox()
    const delivery: SessionInputDelivery = args.delivery === 'steer' ? 'steer' : 'queue'
    const input = inbox.admit({
      sessionId: args.sessionId,
      text: args.text,
      delivery,
      userMessageId: args.userMessageId,
      payload: {
        providerId: args.providerId,
        modelId: args.modelId,
        reasoningEffort: args.reasoningEffort,
        searchMode: args.searchMode,
        attachments: args.attachments
      }
    })
    emitAgentSessionRuntime({
      type: 'session.input_queued',
      sessionId: args.sessionId,
      inputId: input.id,
      delivery,
      timestamp: Date.now()
    })

    await waitForSessionInboxDrainLock(args.sessionId)

    const busy = isCompanionSessionBusy(args.sessionId)
    if (busy) {
      return { input, started: false, queued: true }
    }

    void drainCompanionInbox(event, args.sessionId)
    return { input, started: true, queued: false }
  }

  public static async listPendingInputs(sessionId: string): Promise<SessionInputRecord[]> {
    await initDesktopSessionInboxStore()
    return getSharedSessionInbox().listPending(sessionId)
  }

  public static async cancelPendingInput(inputId: string): Promise<SessionInputRecord | null> {
    await initDesktopSessionInboxStore()
    const cancelled = getSharedSessionInbox().cancelInput(inputId)
    if (!cancelled) return null
    const userMessageId = cancelled.userMessageId?.trim()
    if (userMessageId) {
      try {
        await deleteCompanionQueuedUserMessage(cancelled.sessionId, userMessageId)
      } catch (error) {
        logger.warn(
          `[CompanionChat] cancel pending failed session=${cancelled.sessionId} userMessage=${userMessageId}:`,
          error instanceof Error ? error.message : String(error)
        )
      }
    }
    return cancelled
  }

  public static async updatePendingInput(
    event: Electron.IpcMainInvokeEvent,
    params: {
      inputId: string
      text?: string
      delivery?: SessionInputDelivery
    }
  ): Promise<SessionInputRecord | null> {
    await initDesktopSessionInboxStore()
    const inbox = getSharedSessionInbox()
    let updated: SessionInputRecord | null = null
    if (typeof params.text === 'string') {
      updated = inbox.updatePendingText(params.inputId, params.text)
      if (!updated) return null
      const userMessageId = updated.userMessageId?.trim()
      if (userMessageId) {
        try {
          const { realSessionRepo, sessionManager } = getAgentManagers()
          await realSessionRepo.updateMessageTextPart(userMessageId, params.text)
          await sessionManager.flushSessionToDisk(updated.sessionId)
        } catch (error) {
          logger.warn(
            `[CompanionChat] update pending text failed session=${updated.sessionId}:`,
            error instanceof Error ? error.message : String(error)
          )
        }
      }
    }
    if (params.delivery) {
      updated = inbox.setPendingDelivery(params.inputId, params.delivery) ?? updated
    }
    if (updated && params.delivery === 'steer') {
      const sessionId = updated.sessionId
      if (isCompanionSessionBusy(sessionId)) {
        markDrainAfterAbort(sessionId)
        this.stopStream(sessionId)
      }
      scheduleDrainWhenIdle({
        sessionId,
        isBusy: (id) => isCompanionSessionBusy(id),
        run: () => drainCompanionInbox(event, sessionId)
      })
    }
    return updated
  }

  public static getActiveStreamSnapshot(sessionId: string) {
    const snap = getActiveMainStreamSnapshot(sessionId)
    if (snap) return snap
    if (isAgentStreamSessionBusy(sessionId)) {
      return {
        sessionId,
        isStreaming: true,
        text: '',
        reasoning: '',
        timeline: [],
        activeTool: null,
        completedTools: [],
        pendingEmojis: []
      }
    }
    return null
  }
}

async function deleteCompanionQueuedUserMessage(
  sessionId: string,
  userMessageId: string
): Promise<void> {
  const { realSessionRepo, realSnapshotRepo, sessionManager, attachmentManager } =
    getAgentManagers()
  const ids = await realSessionRepo.listMessageIdsFromMessageAndFollowing(sessionId, userMessageId)
  const parts = ids.length > 0 ? await realSessionRepo.getPartsByMessageIds(ids) : []
  await realSessionRepo.deleteMessageAndFollowing(sessionId, userMessageId)
  await reconcileCompressionStateAfterTruncate(realSessionRepo, realSnapshotRepo, sessionId)
  await cleanupAttachmentsForParts(attachmentManager, sessionId, parts)
  await sessionManager.flushSessionToDisk(sessionId)
}
