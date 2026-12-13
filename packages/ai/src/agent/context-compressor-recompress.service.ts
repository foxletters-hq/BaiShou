import type { SessionRepository, SnapshotRepository } from '@baishou/database'
import { CompressionErrorCode, compressionError, logger } from '@baishou/shared'
import type { IAIProvider } from '../providers/provider.interface'
import { finalizeCompressionForStorage, writeCompactionMarker } from './compaction-marker'
import { recordCompressionSuccess } from './compression-circuit-breaker'
import { emitCompressionLifecycle } from './compression-lifecycle'
import { runRecompressWithSessionLock } from './compression-session-lock'
import {
  computeTailStartMessageId,
  extractMessageText,
  hasEnoughMessagesForRecompress,
  hasUserContentInCompressionBatch,
  preserveRecentTokenBudget,
  resolveCompressionBatch,
  resolveSessionCompressionConfig,
  type SessionCompressionConfig
} from './context-compression.utils'
import {
  generateCompressionSummaryText,
  resolveRecompressMarkerMessageId
} from './context-compressor-summary.service'
import { stripPartnerSessionMemoryEnvelope } from './partner-self-compaction.helper'
import { PrecomputedCompactionStore } from './precomputed-compaction.store'
import { resolveSessionAssistantContext } from './session-assistant-context.util'
import { loadSessionMessagesAlignedWithSnapshots } from './session-message-window.loader'

export type ManualRecompressResult = {
  ok: boolean
  summaryText?: string
  error?: string
  errorCode?: string
}

export type ManualRecompressOptions = {
  wrapMessageTime?: boolean
  partnerSystemPrompt?: string
  enabledTools?: Record<string, unknown>
  dialogueModelId?: string
  compressionModelId?: string
}

async function resolveFallbackPartnerPrompt(
  sessionRepo: SessionRepository,
  sessionId: string
): Promise<string | undefined> {
  if (typeof sessionRepo.getSessionById !== 'function') return undefined
  try {
    const sessionObj = await sessionRepo.getSessionById(sessionId)
    const resolved = await resolveSessionAssistantContext({
      sessionId,
      sessionRepo: sessionRepo as Parameters<
        typeof resolveSessionAssistantContext
      >[0]['sessionRepo'],
      userConfig: {},
      sessionObj
    })
    return resolved.effectiveSystemPrompt
  } catch {
    return undefined
  }
}

export async function executeManualRecompressCurrentSnapshot(
  provider: IAIProvider,
  modelId: string,
  sessionRepo: SessionRepository,
  snapshotRepo: SnapshotRepository,
  sessionId: string,
  config?: SessionCompressionConfig,
  providerType = '',
  options?: ManualRecompressOptions
): Promise<ManualRecompressResult> {
  PrecomputedCompactionStore.invalidateSession(sessionId)
  emitCompressionLifecycle({ type: 'start', sessionId, phase: 'manual' })
  const locked = await runRecompressWithSessionLock(sessionId, async () => {
    let coveredUpToMessageId: string | undefined
    let snapshotId: number | undefined
    let succeeded = false
    try {
      const compressionConfig =
        config ??
        (await resolveSessionCompressionConfig(sessionId, sessionRepo, {
          modelId: options?.compressionModelId?.trim() || modelId
        }))

      const snapshots = await snapshotRepo.listSnapshotsBySession(sessionId)
      const latestSnapshot = snapshots[snapshots.length - 1]
      if (!latestSnapshot?.summaryText?.trim()) {
        return compressionError(CompressionErrorCode.NO_SNAPSHOT)
      }

      snapshotId = latestSnapshot.id
      const previousSnapshot = snapshots.length >= 2 ? snapshots[snapshots.length - 2]! : null

      const allMessages = await loadSessionMessagesAlignedWithSnapshots(sessionRepo, sessionId, [
        previousSnapshot,
        latestSnapshot
      ])

      const preserveTokens = preserveRecentTokenBudget(compressionConfig)
      const { toCompress, tailStartMessageId: splitTailStart } = resolveCompressionBatch(
        allMessages,
        {
          priorSnapshot: previousSnapshot,
          targetSnapshot: latestSnapshot,
          keepTurns: compressionConfig.keepTurns,
          preserveRecentTokens: preserveTokens
        }
      )

      if (!hasEnoughMessagesForRecompress(toCompress)) {
        return compressionError(CompressionErrorCode.NOT_ENOUGH_MESSAGES)
      }

      if (!hasUserContentInCompressionBatch(toCompress)) {
        return compressionError(CompressionErrorCode.NO_USER_CONTENT)
      }

      const partnerSystemPrompt =
        options?.partnerSystemPrompt ?? (await resolveFallbackPartnerPrompt(sessionRepo, sessionId))

      const generated = await generateCompressionSummaryText(
        provider,
        modelId,
        sessionId,
        toCompress,
        compressionConfig,
        previousSnapshot?.summaryText ?? null,
        providerType,
        undefined,
        {
          wrapMessageTime: options?.wrapMessageTime,
          partnerSystemPrompt,
          enabledTools: options?.enabledTools,
          dialogueModelId: options?.dialogueModelId ?? modelId,
          compressionModelId: options?.compressionModelId,
          priorSnapshot: previousSnapshot
        }
      )

      if (!generated?.text.trim()) {
        return compressionError(CompressionErrorCode.EMPTY_SUMMARY)
      }

      const stored = finalizeCompressionForStorage(
        stripPartnerSessionMemoryEnvelope(generated.text),
        generated.reasoning
      )
      const normalizedSummary = stored.summaryText
      const lastAssistant = [...toCompress].reverse().find((m) => m.role === 'assistant')
      const lastAssistantText = lastAssistant ? extractMessageText(lastAssistant).trim() : ''
      if (lastAssistantText.length > 40 && normalizedSummary === lastAssistantText) {
        return compressionError(CompressionErrorCode.VERBATIM_SUMMARY)
      }

      const coveredLastMsg = toCompress[toCompress.length - 1]!
      coveredUpToMessageId = coveredLastMsg.id
      const tailStartMessageId =
        splitTailStart ?? computeTailStartMessageId(allMessages, coveredLastMsg.id)

      await snapshotRepo.updateSnapshot(latestSnapshot.id, {
        summaryText: normalizedSummary,
        coveredUpToMessageId: coveredLastMsg.id,
        tailStartMessageId,
        messageCount: latestSnapshot.messageCount,
        tokenCount: generated.completionTokens
      })

      await writeCompactionMarker(
        sessionRepo,
        sessionId,
        resolveRecompressMarkerMessageId(allMessages, latestSnapshot.id, coveredLastMsg.id),
        {
          snapshotId: latestSnapshot.id,
          compressedAt: Date.now(),
          coveredUpToMessageId: coveredLastMsg.id,
          streamTranscript: stored.summaryText,
          streamReasoning: stored.reasoningText,
          phase: 'manual',
          status: 'completed',
          thoughtDurationMs: generated.thoughtDurationMs,
          summaryDurationMs: generated.summaryDurationMs
        }
      )

      logger.info(
        `[ContextCompressor] Recompress updated snapshot #${latestSnapshot.id} Session(${sessionId}).`
      )

      recordCompressionSuccess(sessionId)
      succeeded = true
      return { ok: true, summaryText: normalizedSummary }
    } catch (e: unknown) {
      const message = e instanceof Error ? e.message : String(e)
      logger.error('[ContextCompressor] Manual recompress failed:', message)
      return { ...compressionError(CompressionErrorCode.GENERIC, message), ok: false }
    } finally {
      emitCompressionLifecycle({
        type: 'finish',
        sessionId,
        phase: 'manual',
        ok: succeeded,
        coveredUpToMessageId,
        snapshotId
      })
    }
  })

  if (locked === undefined) {
    emitCompressionLifecycle({ type: 'finish', sessionId, phase: 'manual', ok: false })
    return compressionError(CompressionErrorCode.ALREADY_RUNNING)
  }
  return locked
}
