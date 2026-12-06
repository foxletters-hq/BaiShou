import { IAIProvider } from '../providers/provider.interface'
import { SessionRepository, SnapshotRepository } from '@baishou/database'
import { createAgentStreamAbortError, isAgentStreamAbortError, logger } from '@baishou/shared'
import { MessageWithParts } from './message.adapter'
import {
  estimateContextTokensForTrigger,
  estimateTokensSinceLastSnapshot,
  resolveCompressionBatch,
  hasUserContentInCompressionBatch,
  resolveSessionCompressionConfig,
  resolveCompressionTrigger,
  usableContextTokens,
  computeTailStartMessageId,
  preserveRecentTokenBudget,
  type SessionCompressionConfig
} from './context-compression.utils'
import { runCompressionWithSessionLock } from './compression-session-lock'
import { CompressionPruneService, type CompressionPruneOptions } from './compression-prune.service'
import {
  isCompressionCircuitOpen,
  recordCompressionFailure,
  recordCompressionSuccess
} from './compression-circuit-breaker'
import { emitCompressionLifecycle } from './compression-lifecycle'
import {
  writeCompactionMarker,
  messageHasCompactionMarker,
  resolveLatestUserMessageId,
  finalizeCompressionForStorage
} from './compaction-marker'
import { isAgentFirstOutputTimeoutError } from './agent-stream-timeout'
import { generateCompressionSummaryText } from './context-compressor-summary.service'
import {
  executeManualRecompressCurrentSnapshot,
  type ManualRecompressOptions,
  type ManualRecompressResult
} from './context-compressor-recompress.service'
import { tryCommitPrecomputedCompaction } from './idle-compaction-precompute.service'
import { stripPartnerSessionMemoryEnvelope } from './partner-self-compaction.helper'
import { loadSessionMessagesAlignedWithSnapshots } from './session-message-window.loader'
import { resolveEffectiveProviderType } from '../providers/opencodego/opencodego.model-protocol'

export type { SessionCompressionConfig } from './context-compression.utils'

export type CompressionRunOptions = {
  /** 方案 A：触发发送前压缩的用户消息 ID */
  triggerUserMessageId?: string
  abortSignal?: AbortSignal
  /** 当前对话流 claim 代数；压缩超时时只中止这一轮 */
  streamClaimGeneration?: number
  /** 是否在压缩 transcript 中包裹消息时间元数据，默认 true */
  wrapMessageTime?: boolean
  /** 调用方已加载的会话消息，避免重复全量查询 */
  prefetchedMessages?: MessageWithParts[]
  /** 与 ContextWindowBuilder 一致的最近轮次截断 */
  recentCount?: number
  /** 对话系统提示词，用于触发估算、UI 对齐与伙伴自压缩复用 */
  systemPrompt?: string
  /** 当前启用的工具定义，用于 Partner Self-Compaction 对齐 tools+system+messages 前缀缓存 */
  enabledTools?: Record<string, unknown>
  /** 当前启用的工具 Schema token 开销估算 */
  toolsTokens?: number
  /** 是否结合窗口内最近一轮真实供应商 prompt tokens 校准触发水位 */
  calibrateWithLastRoundUsage?: boolean
  /** 宿主透传的用户/伙伴运行时配置（用于跨仓回退读取压缩参数） */
  userConfig?: Record<string, unknown>
  /** 当前会话绑定的伙伴 ID（用于预压缩手札匹配校验） */
  assistantId?: string | null
  /** 当前主对话模型 ID（用于判定是否启用伙伴自压缩） */
  dialogueModelId?: string
  /** 显式配置的异构压缩模型 ID（为空或等于 dialogueModelId 时启用伙伴自压缩） */
  compressionModelId?: string
  /** 显式配置的异构压缩模型 Provider */
  compressionProvider?: IAIProvider
  /** 重发：触发量只算上一张快照之后的增量 */
  countTokensSinceLastSnapshot?: boolean
}

export type RecompressResult = ManualRecompressResult

export class ContextCompressorService {
  /** 带会话锁的压缩入口（每轮发消息时上游压缩一次） */
  static async tryCompress(
    provider: IAIProvider,
    modelId: string,
    sessionRepo: SessionRepository,
    snapshotRepo: SnapshotRepository,
    sessionId: string,
    config?: SessionCompressionConfig,
    providerType?: string,
    runOptions?: CompressionRunOptions
  ): Promise<boolean> {
    return runCompressionWithSessionLock(sessionId, () =>
      ContextCompressorService.compress(
        provider,
        modelId,
        sessionRepo,
        snapshotRepo,
        sessionId,
        config,
        providerType,
        runOptions
      )
    )
  }

  static schedulePrune(
    sessionRepo: SessionRepository,
    sessionId: string,
    allMessages?: MessageWithParts[],
    options?: CompressionPruneOptions & {
      flushSessionToDisk?: (sessionId: string) => Promise<void>
    }
  ): void {
    void ContextCompressorService.runPrune(sessionRepo, sessionId, allMessages, options)
  }

  static async runPrune(
    sessionRepo: SessionRepository,
    sessionId: string,
    allMessages?: MessageWithParts[],
    options?: CompressionPruneOptions & {
      flushSessionToDisk?: (sessionId: string) => Promise<void>
    }
  ): Promise<number> {
    const count = await CompressionPruneService.pruneSession(
      sessionRepo,
      sessionId,
      allMessages,
      options
    )
    if (count > 0 && options?.flushSessionToDisk) {
      try {
        await options.flushSessionToDisk(sessionId)
      } catch (e: unknown) {
        const message = e instanceof Error ? e.message : String(e)
        logger.warn('[ContextCompressor] flushSessionToDisk after prune failed:', message)
      }
    }
    return count
  }

  static async compress(
    provider: IAIProvider,
    modelId: string,
    sessionRepo: SessionRepository,
    snapshotRepo: SnapshotRepository,
    sessionId: string,
    config?: SessionCompressionConfig,
    providerType = '',
    runOptions?: CompressionRunOptions
  ): Promise<boolean> {
    const explicitTriggerUserMessageId = runOptions?.triggerUserMessageId
    let compressionStarted = false
    let loadedMessageCount = 0

    try {
      const compressionConfig =
        config ??
        (await resolveSessionCompressionConfig(sessionId, sessionRepo, {
          modelId: runOptions?.compressionModelId?.trim() || modelId,
          userConfig: runOptions?.userConfig
        }))

      if (runOptions?.abortSignal?.aborted) {
        throw createAgentStreamAbortError()
      }

      const usableWindow = usableContextTokens(
        compressionConfig.modelContextWindow ?? 0,
        compressionConfig.reservedTokens
      )
      if (compressionConfig.threshold <= 0 && usableWindow <= 0 && !compressionConfig.force) {
        return false
      }

      const { ensureSessionSnapshotsRestored } = await import('./session-snapshot-restore')
      const latestSnapshot = await ensureSessionSnapshotsRestored(
        sessionId,
        snapshotRepo,
        sessionRepo,
        {
          restoreSynthesizedFromMarkers: runOptions?.countTokensSinceLastSnapshot !== true,
          prefetchedMessages: runOptions?.prefetchedMessages
        }
      )

      const allMessages = await loadSessionMessagesAlignedWithSnapshots(
        sessionRepo,
        sessionId,
        [latestSnapshot],
        { initialMessages: runOptions?.prefetchedMessages }
      )
      loadedMessageCount = allMessages.length

      if (allMessages.length < 3) {
        return false
      }

      if (
        isCompressionCircuitOpen(sessionId, allMessages.length, Boolean(compressionConfig.force))
      ) {
        logger.info(
          `[ContextCompressor] Session(${sessionId}) skip: compression circuit breaker is in cooldown.`
        )
        return false
      }

      if (runOptions?.countTokensSinceLastSnapshot && !latestSnapshot) {
        return false
      }
      const contextTokens =
        runOptions?.countTokensSinceLastSnapshot && latestSnapshot
          ? estimateTokensSinceLastSnapshot(allMessages, latestSnapshot)
          : estimateContextTokensForTrigger(allMessages, latestSnapshot, {
              recentCount: runOptions?.recentCount,
              systemPrompt: runOptions?.systemPrompt,
              toolsTokens: runOptions?.toolsTokens,
              calibrateWithLastRoundUsage: runOptions?.calibrateWithLastRoundUsage !== false
            })
      if (!resolveCompressionTrigger(contextTokens, compressionConfig)) {
        logger.info(
          `[ContextCompressor] Session(${sessionId}) skip: ~${contextTokens} tokens below threshold ${compressionConfig.threshold}.`
        )
        return false
      }

      const markerMessageId =
        explicitTriggerUserMessageId ?? resolveLatestUserMessageId(allMessages)

      if (markerMessageId && !compressionConfig.force) {
        const alreadyCompressed = await messageHasCompactionMarker(sessionRepo, markerMessageId)
        if (alreadyCompressed) {
          logger.info(
            `[ContextCompressor] Session(${sessionId}) skip: trigger message ${markerMessageId} already has compaction marker.`
          )
          return false
        }
      }

      const resolvedAssistantId =
        runOptions?.assistantId !== undefined
          ? runOptions.assistantId
          : ((await sessionRepo.getSessionById?.(sessionId))?.assistantId ?? null)

      // 优先检查 80% 水位后台预压缩手札：校验通过则 0ms 直接转正落库，免去同步模型调用等待
      const swappedFromPrecompute = await tryCommitPrecomputedCompaction({
        sessionId,
        assistantId: resolvedAssistantId,
        sessionRepo,
        snapshotRepo,
        allMessages,
        latestSnapshot,
        compressionConfig,
        usableWindow,
        markerMessageId,
        recentCount: runOptions?.recentCount,
        systemPrompt: runOptions?.systemPrompt,
        toolsTokens: runOptions?.toolsTokens
      })
      if (swappedFromPrecompute) {
        return true
      }

      const preserveTokens = preserveRecentTokenBudget(compressionConfig)
      let { toCompress, tailStartMessageId: splitTailStart } = resolveCompressionBatch(
        allMessages,
        {
          priorSnapshot: latestSnapshot,
          keepTurns: compressionConfig.keepTurns,
          preserveRecentTokens: preserveTokens
        }
      )
      // 当总上下文已超阈值（如大量固定开销/MCP工具/图片使几轮短文本对话即达 4w > 2w），但常规 keepTurns/preserveTokens 切分仍为空时，降级仅保留最新一轮以归档已完成轮次
      if (toCompress.length < 2) {
        const fallbackSplit = resolveCompressionBatch(allMessages, {
          priorSnapshot: latestSnapshot,
          keepTurns: 1,
          preserveRecentTokens: 0
        })
        toCompress = fallbackSplit.toCompress
        splitTailStart = fallbackSplit.tailStartMessageId
      }

      if (toCompress.length < 2) {
        logger.info(
          `[ContextCompressor] Session(${sessionId}) context ~${contextTokens} but not enough history to compress.`
        )
        return false
      }

      if (!hasUserContentInCompressionBatch(toCompress)) {
        logger.info(`[ContextCompressor] Session(${sessionId}) skip: no user text in batch.`)
        return false
      }

      emitCompressionLifecycle({
        type: 'start',
        sessionId,
        phase: 'auto',
        triggerUserMessageId: markerMessageId
      })
      compressionStarted = true

      const effectiveProvider = runOptions?.compressionProvider ?? provider
      const effectiveModelId = runOptions?.compressionModelId?.trim() || modelId
      const effectiveProviderType = runOptions?.compressionProvider
        ? resolveEffectiveProviderType(effectiveProvider.config?.type ?? '', effectiveModelId)
        : providerType

      const generated = await generateCompressionSummaryText(
        effectiveProvider,
        effectiveModelId,
        sessionId,
        toCompress,
        compressionConfig,
        latestSnapshot?.summaryText ?? null,
        effectiveProviderType,
        runOptions?.abortSignal,
        {
          wrapMessageTime: runOptions?.wrapMessageTime,
          streamClaimGeneration: runOptions?.streamClaimGeneration,
          partnerSystemPrompt: runOptions?.systemPrompt,
          enabledTools: runOptions?.enabledTools,
          dialogueModelId: runOptions?.dialogueModelId ?? modelId,
          compressionModelId: runOptions?.compressionModelId,
          priorSnapshot: latestSnapshot
        }
      )
      if (!generated) {
        recordCompressionFailure(sessionId, loadedMessageCount)
        emitCompressionLifecycle({ type: 'finish', sessionId, phase: 'auto', ok: false })
        return false
      }

      const coveredLastMsg = toCompress[toCompress.length - 1]!
      const tailStartMessageId =
        splitTailStart ?? computeTailStartMessageId(allMessages, coveredLastMsg.id)

      const prevTokenCount = latestSnapshot?.tokenCount ?? 0
      const stored = finalizeCompressionForStorage(
        stripPartnerSessionMemoryEnvelope(generated.text),
        generated.reasoning
      )

      await snapshotRepo.appendSnapshot({
        sessionId: sessionId as string,
        summaryText: stored.summaryText,
        coveredUpToMessageId: coveredLastMsg.id,
        tailStartMessageId,
        messageCount: latestSnapshot
          ? latestSnapshot.messageCount + toCompress.length
          : toCompress.length,
        tokenCount: prevTokenCount + generated.completionTokens
      })

      const newSnapshot = await snapshotRepo.getLatestSnapshot(sessionId)
      const markerTargetId = markerMessageId ?? coveredLastMsg.id
      await writeCompactionMarker(sessionRepo, sessionId, markerTargetId, {
        snapshotId: newSnapshot?.id,
        compressedAt: Date.now(),
        coveredUpToMessageId: coveredLastMsg.id,
        streamTranscript: stored.summaryText,
        streamReasoning: stored.reasoningText,
        phase: 'auto',
        status: 'completed',
        thoughtDurationMs: generated.thoughtDurationMs,
        summaryDurationMs: generated.summaryDurationMs
      })

      recordCompressionSuccess(sessionId)
      logger.info(
        `[ContextCompressor] Snapshot Session(${sessionId}); context ~${contextTokens} tokens.`
      )
      emitCompressionLifecycle({
        type: 'finish',
        sessionId,
        phase: 'auto',
        ok: true,
        triggerUserMessageId: markerMessageId,
        coveredUpToMessageId: coveredLastMsg.id,
        snapshotId: newSnapshot?.id
      })
      return true
    } catch (e: unknown) {
      const message = e instanceof Error ? e.message : String(e)
      const aborted = isAgentStreamAbortError(e)
      if (!aborted) {
        recordCompressionFailure(sessionId, loadedMessageCount)
        logger.error('[ContextCompressor] Compression failed:', message)
      }
      if (compressionStarted) {
        emitCompressionLifecycle({ type: 'finish', sessionId, phase: 'auto', ok: false })
      }
      if (aborted || isAgentFirstOutputTimeoutError(e)) {
        throw e
      }
      return false
    }
  }

  static async recompressCurrentSnapshot(
    provider: IAIProvider,
    modelId: string,
    sessionRepo: SessionRepository,
    snapshotRepo: SnapshotRepository,
    sessionId: string,
    config?: SessionCompressionConfig,
    providerType = '',
    options?: ManualRecompressOptions
  ): Promise<RecompressResult> {
    return executeManualRecompressCurrentSnapshot(
      provider,
      modelId,
      sessionRepo,
      snapshotRepo,
      sessionId,
      config,
      providerType,
      options
    )
  }
}
