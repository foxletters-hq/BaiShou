import type { SessionRepository, SnapshotRepository } from '@baishou/database'
import { isAgentStreamAbortError, logger } from '@baishou/shared'
import type { IAIProvider } from '../providers/provider.interface'
import { resolveEffectiveProviderType } from '../providers/opencodego/opencodego.model-protocol'
import { isCompressionCircuitOpen } from './compression-circuit-breaker'
import {
  COMPRESSION_MESSAGE_FETCH_LIMIT,
  IDLE_PRECOMPUTE_DELAY_MS,
  IDLE_PRECOMPUTE_TRIGGER_RATIO
} from './compression.constants'
import {
  computeTailStartMessageId,
  estimateContextTokensForTrigger,
  hasUserContentInCompressionBatch,
  preserveRecentTokenBudget,
  resolveCompressionBatch,
  resolveSessionCompressionConfig,
  usableContextTokens,
  type SessionCompressionConfig
} from './context-compression.utils'
import { generateCompressionSummaryText } from './context-compressor-summary.service'
import type { MessageWithParts } from './message.adapter'
import { stripPartnerSessionMemoryEnvelope } from './partner-self-compaction.helper'
import {
  normalizeCompactionAssistantId,
  PrecomputedCompactionStore,
  type InFlightPrecomputedCompaction,
  type PrecomputedCompactionEntry
} from './precomputed-compaction.store'
import { loadSessionMessagesAlignedWithSnapshots } from './session-message-window.loader'
import { ensureSessionSnapshotsRestored } from './session-snapshot-restore'
import { isAgentStreamSessionBusy } from './stream-session-guard'

export {
  coordinateIncomingTurnWithPrecompute,
  tryCommitPrecomputedCompaction
} from './precomputed-compaction-commit.helper'

const VIRTUAL_NEXT_USER_MSG_ID = '__idle_precompute_virtual_next_user__'

export function resolveEffectiveCompressionBudget(config: SessionCompressionConfig): number {
  if (config.threshold > 0) {
    return config.threshold
  }
  if (config.threshold === 0) {
    return 0
  }
  return usableContextTokens(config.modelContextWindow ?? 0, config.reservedTokens)
}

function buildVirtualNextUserSentinel(
  sessionId: string,
  allMessages: MessageWithParts[]
): MessageWithParts {
  const lastOrderIndex =
    allMessages.length > 0 ? allMessages[allMessages.length - 1]!.orderIndex : 0
  return {
    id: VIRTUAL_NEXT_USER_MSG_ID,
    sessionId,
    role: 'user',
    isSummary: false,
    orderIndex: lastOrderIndex + 1,
    createdAt: new Date(),
    parts: [
      {
        id: `p_${VIRTUAL_NEXT_USER_MSG_ID}`,
        messageId: VIRTUAL_NEXT_USER_MSG_ID,
        sessionId,
        type: 'text',
        data: { text: '…' }
      }
    ]
  }
}

export interface ScheduleIdlePrecomputeInput {
  sessionId: string
  provider: IAIProvider
  modelId: string
  compressionProvider?: IAIProvider
  compressionModelId?: string
  sessionRepo: SessionRepository
  snapshotRepo: SnapshotRepository
  builtSystemPrompt: string
  enabledTools?: Record<string, unknown>
  toolsTokens?: number
  userConfig?: Record<string, unknown>
  assistantId?: string | null
  recentCount?: number
  wrapMessageTime?: boolean
  streamError?: unknown
  userAborted?: boolean
  doomTripped?: boolean
  hasToolCalls?: boolean
  lastTurnInputTokens?: number
  lastTurnOutputTokens?: number
  delayMs?: number
}

/**
 * 在会话流正常结束落盘后检查上下文水位：
 * 若达到压缩阈值的 80%（`ratio >= triggerRatio * 0.8`）且尚无匹配预压缩手札，
 * 延迟 `1500ms` 趁 Prompt Cache 温热在后台静默预生成《本会话记忆手札》。
 */
export async function maybeScheduleIdleCompactionPrecompute(
  input: ScheduleIdlePrecomputeInput
): Promise<boolean> {
  if (input.streamError || input.userAborted || input.doomTripped) {
    return false
  }
  if (
    typeof input.provider?.getLanguageModel !== 'function' ||
    typeof input.sessionRepo?.getMessagesBySession !== 'function' ||
    typeof input.snapshotRepo?.getLatestSnapshot !== 'function'
  ) {
    return false
  }

  const { sessionId, sessionRepo, snapshotRepo } = input
  const sessionObj = await sessionRepo.getSessionById?.(sessionId)
  const resolvedAssistantId = normalizeCompactionAssistantId(
    input.assistantId !== undefined ? input.assistantId : sessionObj?.assistantId
  )
  const locale =
    typeof input.userConfig?.['locale'] === 'string'
      ? (input.userConfig['locale'] as string)
      : undefined
  const compressionConfig = await resolveSessionCompressionConfig(sessionId, sessionRepo, {
    ...(sessionObj ? { session: sessionObj } : {}),
    ...(input.compressionModelId?.trim() || input.modelId?.trim()
      ? { modelId: input.compressionModelId?.trim() || input.modelId?.trim() }
      : {}),
    ...(input.userConfig ? { userConfig: input.userConfig } : {}),
    ...(locale ? { locale } : {})
  })

  const effectiveBudget = resolveEffectiveCompressionBudget(compressionConfig)
  if (effectiveBudget <= 0) {
    return false
  }

  const existingSnapshot = await snapshotRepo.getLatestSnapshot(sessionId)
  let latestSnapshot = existingSnapshot
  let allMessages: MessageWithParts[]

  if (existingSnapshot) {
    allMessages = await loadSessionMessagesAlignedWithSnapshots(
      sessionRepo,
      sessionId,
      [existingSnapshot],
      { anchorLowerBoundOnly: true }
    )
  } else {
    const initialMessages = (await sessionRepo.getMessagesBySession(
      sessionId,
      COMPRESSION_MESSAGE_FETCH_LIMIT
    )) as MessageWithParts[]
    latestSnapshot =
      typeof sessionRepo.getSessionAggregate === 'function'
        ? await ensureSessionSnapshotsRestored(sessionId, snapshotRepo, sessionRepo, {
            prefetchedMessages: initialMessages
          })
        : null
    allMessages = await loadSessionMessagesAlignedWithSnapshots(
      sessionRepo,
      sessionId,
      [latestSnapshot],
      { initialMessages }
    )
  }
  if (allMessages.length < 2 || isCompressionCircuitOpen(sessionId, allMessages.length, false)) {
    return false
  }

  const estimatedTokens = estimateContextTokensForTrigger(allMessages, latestSnapshot, {
    recentCount: input.recentCount,
    systemPrompt: input.builtSystemPrompt,
    toolsTokens: input.toolsTokens,
    calibrateWithLastRoundUsage: true
  })
  const singleTurnActualTokens =
    input.hasToolCalls === false
      ? Math.max(0, (input.lastTurnInputTokens ?? 0) + (input.lastTurnOutputTokens ?? 0))
      : 0
  const watermarkTokens = Math.max(estimatedTokens, singleTurnActualTokens)

  if (watermarkTokens < effectiveBudget * IDLE_PRECOMPUTE_TRIGGER_RATIO) {
    return false
  }

  const preserveTokens = preserveRecentTokenBudget(compressionConfig)
  const virtualNextUser = buildVirtualNextUserSentinel(sessionId, allMessages)
  const sentinelMessages = [...allMessages, virtualNextUser]
  let { toCompress: rawBatch } = resolveCompressionBatch(sentinelMessages, {
    priorSnapshot: latestSnapshot,
    keepTurns: compressionConfig.keepTurns,
    preserveRecentTokens: preserveTokens
  })
  let toCompress = rawBatch.filter((m) => m.id !== VIRTUAL_NEXT_USER_MSG_ID)
  if (toCompress.length < 2) {
    rawBatch = resolveCompressionBatch(sentinelMessages, {
      priorSnapshot: latestSnapshot,
      keepTurns: 1,
      preserveRecentTokens: 0
    }).toCompress
    toCompress = rawBatch.filter((m) => m.id !== VIRTUAL_NEXT_USER_MSG_ID)
  }
  if (toCompress.length < 2 || !hasUserContentInCompressionBatch(toCompress)) {
    return false
  }

  const coveredLastMsg = toCompress[toCompress.length - 1]!
  const priorSnapshotId = latestSnapshot?.id ?? null

  const existingReady = PrecomputedCompactionStore.getReady(sessionId)
  if (
    existingReady &&
    existingReady.assistantId === resolvedAssistantId &&
    existingReady.coveredUpToMessageId === coveredLastMsg.id &&
    existingReady.priorSnapshotId === priorSnapshotId
  ) {
    return false
  }

  const existingInFlight = PrecomputedCompactionStore.getInFlight(sessionId)
  if (
    existingInFlight &&
    !existingInFlight.abortController.signal.aborted &&
    existingInFlight.assistantId === resolvedAssistantId &&
    existingInFlight.coveredUpToMessageId === coveredLastMsg.id
  ) {
    return false
  }

  const tailStartMessageId = computeTailStartMessageId(allMessages, coveredLastMsg.id)
  const abortController = new AbortController()
  const delayMs = Math.max(0, input.delayMs ?? IDLE_PRECOMPUTE_DELAY_MS)

  let timerHandle: ReturnType<typeof setTimeout> | null = null
  let resolveDelay: (() => void) | null = null
  const clearTimer = () => {
    if (timerHandle !== null) {
      clearTimeout(timerHandle)
      timerHandle = null
    }
  }
  const flushNow = () => {
    clearTimer()
    resolveDelay?.()
  }

  const delayPromise = new Promise<void>((resolve) => {
    resolveDelay = resolve
    if (delayMs === 0) {
      resolve()
      return
    }
    timerHandle = setTimeout(() => {
      timerHandle = null
      resolve()
    }, delayMs)
    if (typeof timerHandle === 'object' && timerHandle !== null && 'unref' in timerHandle) {
      timerHandle.unref()
    }
  })

  const effectiveCompProvider = input.compressionProvider ?? input.provider
  const effectiveCompModelId = input.compressionModelId?.trim() || input.modelId
  const effectiveProviderType = resolveEffectiveProviderType(
    effectiveCompProvider.config?.type ?? '',
    effectiveCompModelId
  )

  const jobRef: InFlightPrecomputedCompaction = {
    sessionId,
    assistantId: resolvedAssistantId,
    modelId: effectiveCompModelId,
    coveredUpToMessageId: coveredLastMsg.id,
    abortController,
    phase: delayMs === 0 ? 'running' : 'scheduled',
    cancelScheduledTimer: clearTimer,
    flushScheduledNow: flushNow,
    promise: Promise.resolve(null),
    startedAt: Date.now()
  }

  jobRef.promise = (async (): Promise<PrecomputedCompactionEntry | null> => {
    try {
      await delayPromise
      if (abortController.signal.aborted || isAgentStreamSessionBusy(sessionId)) {
        return null
      }

      jobRef.phase = 'running'

      const generated = await generateCompressionSummaryText(
        effectiveCompProvider,
        effectiveCompModelId,
        sessionId,
        toCompress,
        compressionConfig,
        latestSnapshot?.summaryText ?? null,
        effectiveProviderType,
        abortController.signal,
        {
          wrapMessageTime: input.wrapMessageTime,
          partnerSystemPrompt: input.builtSystemPrompt,
          enabledTools: input.enabledTools,
          dialogueModelId: input.modelId,
          compressionModelId: input.compressionModelId,
          priorSnapshot: latestSnapshot,
          silentLifecycle: true
        }
      )

      if (abortController.signal.aborted || !generated?.text.trim()) {
        return null
      }

      const cleanSummary = stripPartnerSessionMemoryEnvelope(generated.text)
      if (!cleanSummary.trim()) {
        return null
      }

      const entry: PrecomputedCompactionEntry = {
        sessionId,
        assistantId: resolvedAssistantId,
        modelId: effectiveCompModelId,
        coveredUpToMessageId: coveredLastMsg.id,
        tailStartMessageId,
        compressedMessageCount: toCompress.length,
        priorSnapshotId,
        summaryText: cleanSummary,
        reasoningText: generated.reasoning,
        completionTokens: generated.completionTokens,
        thoughtDurationMs: generated.thoughtDurationMs,
        summaryDurationMs: generated.summaryDurationMs,
        createdAt: Date.now()
      }
      PrecomputedCompactionStore.setReady(entry)
      logger.info(
        `[IdlePrecompute] Session(${sessionId}) precomputed partner memory up to ${coveredLastMsg.id} (~${watermarkTokens}/${effectiveBudget} tokens).`
      )
      return entry
    } catch (err: unknown) {
      if (!isAgentStreamAbortError(err) && !abortController.signal.aborted) {
        const detail = err instanceof Error ? err.message : String(err)
        logger.warn(`[IdlePrecompute] Session(${sessionId}) silent precompute skipped: ${detail}`)
      }
      return null
    } finally {
      clearTimer()
      PrecomputedCompactionStore.clearInFlight(sessionId, jobRef)
    }
  })()

  PrecomputedCompactionStore.registerInFlight(jobRef)
  return true
}
