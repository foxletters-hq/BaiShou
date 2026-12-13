import type { SessionRepository, SnapshotRepository } from '@baishou/database'
import { createAgentStreamAbortError, logger } from '@baishou/shared'
import { finalizeCompressionForStorage, writeCompactionMarker } from './compaction-marker'
import { recordCompressionSuccess } from './compression-circuit-breaker'
import { emitCompressionLifecycle } from './compression-lifecycle'
import {
  computeTailStartMessageId,
  estimateContextTokensForTrigger,
  resolveCompressionTrigger,
  type SessionCompressionConfig
} from './context-compression.utils'
import type { CompressionSnapshotRef } from './context-compression.types'
import type { MessageWithParts } from './message.adapter'
import {
  normalizeCompactionAssistantId,
  PrecomputedCompactionStore
} from './precomputed-compaction.store'

/**
 * 新一轮用户发消息时的预压缩并发协调：
 * - 若伙伴已切换，立即作废旧预压缩任务与缓存；
 * - 若当前尚未触及 100% 硬阈值（或后台仅处于延迟等待态），立即 `abort` 后台预压缩，0ms 让路；
 * - 若已触及 100% 硬阈值且后台预压缩已在流式请求中（`phase === 'running'`），直接复用等待其完成，避免重复发起压缩请求。
 */
export async function coordinateIncomingTurnWithPrecompute(params: {
  sessionId: string
  assistantId?: string | null
  reachedHardThreshold: boolean
  abortSignal?: AbortSignal
}): Promise<void> {
  const normalizedAssistantId = normalizeCompactionAssistantId(params.assistantId)
  const ready = PrecomputedCompactionStore.getReady(params.sessionId)
  if (ready && ready.assistantId !== normalizedAssistantId) {
    PrecomputedCompactionStore.invalidateSession(params.sessionId)
    return
  }

  const inFlight = PrecomputedCompactionStore.getInFlight(params.sessionId)
  if (!inFlight) return

  if (inFlight.assistantId !== normalizedAssistantId) {
    PrecomputedCompactionStore.invalidateSession(params.sessionId)
    return
  }

  if (!params.reachedHardThreshold || inFlight.phase === 'scheduled') {
    PrecomputedCompactionStore.abortInFlight(params.sessionId)
    return
  }

  if (params.abortSignal?.aborted) {
    PrecomputedCompactionStore.abortInFlight(params.sessionId)
    throw createAgentStreamAbortError()
  }

  const onCallerAbort = () => {
    PrecomputedCompactionStore.abortInFlight(params.sessionId)
  }
  params.abortSignal?.addEventListener('abort', onCallerAbort, { once: true })
  try {
    await inFlight.promise
  } finally {
    params.abortSignal?.removeEventListener('abort', onCallerAbort)
  }

  if (params.abortSignal?.aborted) {
    throw createAgentStreamAbortError()
  }
}

/**
 * 达到 100% 压缩阈值时尝试 0ms 瞬时转正已匹配的预压缩手札：
 * 校验 assistantId、priorSnapshotId、coveredUpToMessageId / tailStartMessageId 仍在消息链上，且转正后尾部未超预算。
 */
export async function tryCommitPrecomputedCompaction(params: {
  sessionId: string
  assistantId?: string | null
  sessionRepo: SessionRepository
  snapshotRepo: SnapshotRepository
  allMessages: MessageWithParts[]
  latestSnapshot: (CompressionSnapshotRef & { id?: number; tokenCount?: number | null }) | null
  compressionConfig: SessionCompressionConfig
  usableWindow: number
  markerMessageId?: string
  recentCount?: number
  systemPrompt?: string
  toolsTokens?: number
}): Promise<boolean> {
  const ready = PrecomputedCompactionStore.getReady(params.sessionId)
  if (!ready || !ready.summaryText.trim()) {
    return false
  }

  const normalizedAssistantId = normalizeCompactionAssistantId(params.assistantId)
  if (ready.assistantId !== normalizedAssistantId) {
    PrecomputedCompactionStore.invalidateSession(params.sessionId)
    return false
  }

  const currentPriorId = params.latestSnapshot?.id ?? null
  if (ready.priorSnapshotId !== currentPriorId) {
    PrecomputedCompactionStore.consumeReady(params.sessionId, ready)
    return false
  }

  const coveredIndex = params.allMessages.findIndex((m) => m.id === ready.coveredUpToMessageId)
  if (coveredIndex < 0) {
    PrecomputedCompactionStore.consumeReady(params.sessionId, ready)
    return false
  }

  if (ready.tailStartMessageId !== null) {
    const tailIndex = params.allMessages.findIndex((m) => m.id === ready.tailStartMessageId)
    if (tailIndex <= coveredIndex) {
      PrecomputedCompactionStore.consumeReady(params.sessionId, ready)
      return false
    }
  }

  const effectiveTailStartId =
    ready.tailStartMessageId ??
    computeTailStartMessageId(params.allMessages, ready.coveredUpToMessageId)

  const candidateSnapshot: CompressionSnapshotRef = {
    coveredUpToMessageId: ready.coveredUpToMessageId,
    tailStartMessageId: effectiveTailStartId,
    summaryText: ready.summaryText
  }
  const postSwapTokens = estimateContextTokensForTrigger(params.allMessages, candidateSnapshot, {
    recentCount: params.recentCount,
    systemPrompt: params.systemPrompt,
    toolsTokens: params.toolsTokens,
    calibrateWithLastRoundUsage: false
  })
  const stillOverThreshold = resolveCompressionTrigger(postSwapTokens, {
    ...params.compressionConfig,
    force: false
  })
  const stillOverWindow = params.usableWindow > 0 && postSwapTokens > params.usableWindow
  if (stillOverThreshold || stillOverWindow) {
    PrecomputedCompactionStore.consumeReady(params.sessionId, ready)
    return false
  }

  if (!PrecomputedCompactionStore.consumeReady(params.sessionId, ready)) {
    return false
  }

  emitCompressionLifecycle({
    type: 'start',
    sessionId: params.sessionId,
    phase: 'auto',
    triggerUserMessageId: params.markerMessageId
  })

  const stored = finalizeCompressionForStorage(ready.summaryText, ready.reasoningText)
  const prevTokenCount = params.latestSnapshot?.tokenCount ?? 0

  await params.snapshotRepo.appendSnapshot({
    sessionId: params.sessionId,
    summaryText: stored.summaryText,
    coveredUpToMessageId: ready.coveredUpToMessageId,
    tailStartMessageId: effectiveTailStartId,
    messageCount: params.latestSnapshot
      ? (params.latestSnapshot.messageCount ?? 0) + ready.compressedMessageCount
      : ready.compressedMessageCount,
    tokenCount: prevTokenCount + ready.completionTokens
  })

  const newSnapshot = await params.snapshotRepo.getLatestSnapshot(params.sessionId)
  const markerTargetId = params.markerMessageId ?? ready.coveredUpToMessageId
  await writeCompactionMarker(params.sessionRepo, params.sessionId, markerTargetId, {
    snapshotId: newSnapshot?.id,
    compressedAt: Date.now(),
    coveredUpToMessageId: ready.coveredUpToMessageId,
    streamTranscript: stored.summaryText,
    streamReasoning: stored.reasoningText,
    phase: 'auto',
    status: 'completed',
    thoughtDurationMs: ready.thoughtDurationMs,
    summaryDurationMs: ready.summaryDurationMs
  })

  recordCompressionSuccess(params.sessionId)
  logger.info(
    `[IdlePrecompute] Session(${params.sessionId}) 0ms swapped precomputed snapshot #${newSnapshot?.id ?? '?'} (post-swap ~${postSwapTokens} tokens).`
  )
  emitCompressionLifecycle({
    type: 'finish',
    sessionId: params.sessionId,
    phase: 'auto',
    ok: true,
    triggerUserMessageId: params.markerMessageId,
    coveredUpToMessageId: ready.coveredUpToMessageId,
    snapshotId: newSnapshot?.id
  })
  return true
}
