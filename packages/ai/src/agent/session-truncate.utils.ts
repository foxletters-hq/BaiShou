import type { SessionRepository, SnapshotRepository } from '@baishou/database'
import { resetCompressionCircuitBreaker } from './compression-circuit-breaker'
import { PrecomputedCompactionStore } from './precomputed-compaction.store'
import { loadSessionMessagesAlignedWithSnapshots } from './session-message-window.loader'

/** 截断后清理预压缩缓存、回滚无效压缩快照，并清除截断点起 compaction marker */
export async function reconcileCompressionStateAfterTruncate(
  sessionRepo: SessionRepository,
  snapshotRepo: SnapshotRepository,
  sessionId: string,
  clearMarkersFromOrderIndex?: number
): Promise<void> {
  PrecomputedCompactionStore.invalidateSession(sessionId)
  resetCompressionCircuitBreaker(sessionId)
  if (clearMarkersFromOrderIndex !== undefined) {
    await sessionRepo.clearCompactionMarkersFromOrderIndex(sessionId, clearMarkersFromOrderIndex)
  }

  const snapshots = await snapshotRepo.listSnapshotsBySession(sessionId)
  const remaining = await loadSessionMessagesAlignedWithSnapshots(sessionRepo, sessionId, snapshots)

  const msgOrderMap = new Map<string, number>(remaining.map((m) => [m.id, m.orderIndex]))

  const idsToDelete: number[] = []
  for (const snap of snapshots) {
    const coveredOrder = msgOrderMap.get(snap.coveredUpToMessageId)
    const tailOrder = snap.tailStartMessageId ? msgOrderMap.get(snap.tailStartMessageId) : undefined

    // 1. 保留区起点若明确指定：不存在于剩余消息中，或位于截断点及之后，则快照失效
    if (snap.tailStartMessageId) {
      if (tailOrder === undefined) {
        idsToDelete.push(snap.id)
        continue
      }
      if (clearMarkersFromOrderIndex !== undefined && tailOrder >= clearMarkersFromOrderIndex) {
        idsToDelete.push(snap.id)
        continue
      }
    }

    // 2. 覆盖上界消息存在时：若其 orderIndex 大于或等于截断点，说明历史分叉，快照失效
    if (coveredOrder !== undefined) {
      if (clearMarkersFromOrderIndex !== undefined && coveredOrder >= clearMarkersFromOrderIndex) {
        idsToDelete.push(snap.id)
      }
      continue
    }

    // 3. 覆盖上界消息缺失（例如历史分支会话遗留了父会话 coveredUpToMessageId，或冷归档裁剪），
    //    若 tailStartMessageId 仍在剩余消息中且严格早于截断点，快照依然有效，禁止误删导致全量历史倒灌
    if (tailOrder !== undefined) {
      continue
    }

    idsToDelete.push(snap.id)
  }

  if (idsToDelete.length > 0) {
    const deletableRepo = snapshotRepo as SnapshotRepository & {
      deleteSnapshots: (sessionId: string, ids: number[]) => Promise<void>
    }
    await deletableRepo.deleteSnapshots(sessionId, idsToDelete)
  }
}

export type TruncateSessionOptions = {
  /** 截断后同步 JSON 会话文件，避免 file watcher 从磁盘恢复已删消息 */
  flushSessionToDisk?: (sessionId: string) => Promise<void>
  /**
   * 删库后清理会话本地附件。
   * 传入的是截断前取出的 parts（删库后 parts 已不在库中）。
   */
  cleanupAttachments?: (
    sessionId: string,
    parts: ReadonlyArray<{ type?: string; data?: unknown }>
  ) => Promise<void>
}

export function truncateOptionsWithDiskFlush(
  sessionManager?: {
    flushSessionToDisk(sessionId: string): Promise<void>
    notifySessionMutated?: (sessionId: string, urgency?: 'immediate' | 'debounced') => void
  },
  cleanupAttachments?: (
    sessionId: string,
    parts: ReadonlyArray<{ type?: string; data?: unknown }>
  ) => Promise<void>,
  options?: { debouncedDiskFlush?: boolean }
): TruncateSessionOptions | undefined {
  if (!sessionManager && !cleanupAttachments) return undefined
  return {
    ...(sessionManager
      ? {
          flushSessionToDisk: async (sessionId: string) => {
            if (
              options?.debouncedDiskFlush &&
              typeof sessionManager.notifySessionMutated === 'function'
            ) {
              sessionManager.notifySessionMutated(sessionId, 'debounced')
              return
            }
            await sessionManager.flushSessionToDisk(sessionId)
          }
        }
      : {}),
    ...(cleanupAttachments ? { cleanupAttachments } : {})
  }
}

/**
 * 从 cutoffOrderIndex 之后截断会话：删除后续消息、回滚无效压缩快照、清除截断点上的 compaction marker。
 * 用于重发/编辑/重新生成，确保后续压缩 UI 与上下文可被重新生成。
 */
export async function truncateSessionAfterOrderIndex(
  sessionRepo: SessionRepository,
  snapshotRepo: SnapshotRepository,
  sessionId: string,
  cutoffOrderIndex: number,
  options?: TruncateSessionOptions
): Promise<void> {
  let partsToClean: Array<{ type?: string; data?: unknown }> = []
  if (options?.cleanupAttachments) {
    const ids = await sessionRepo.listMessageIdsAfterOrderIndex(sessionId, cutoffOrderIndex)
    if (ids.length > 0) {
      partsToClean = await sessionRepo.getPartsByMessageIds(ids)
    }
  }

  await sessionRepo.deleteMessagesAfter(sessionId, cutoffOrderIndex)
  await reconcileCompressionStateAfterTruncate(
    sessionRepo,
    snapshotRepo,
    sessionId,
    cutoffOrderIndex
  )

  if (options?.cleanupAttachments && partsToClean.length > 0) {
    await options.cleanupAttachments(sessionId, partsToClean)
  }
  if (options?.flushSessionToDisk) {
    await options.flushSessionToDisk(sessionId)
  }
}
