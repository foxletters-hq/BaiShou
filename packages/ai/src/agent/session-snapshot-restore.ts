import type { SessionRepository, SnapshotRepository } from '@baishou/database'
import { resolveAggregateSnapshots } from '@baishou/shared'
import { COMPRESSION_MESSAGE_FETCH_LIMIT } from './compression.constants'

export async function ensureSessionSnapshotsRestored(
  sessionId: string,
  snapshotRepo: SnapshotRepository,
  sessionRepo: Pick<SessionRepository, 'getSessionAggregate'>,
  options?: {
    restoreSynthesizedFromMarkers?: boolean
    prefetchedMessages?: ReadonlyArray<{ parts?: ReadonlyArray<{ type?: string }> }>
  }
): Promise<Awaited<ReturnType<SnapshotRepository['getLatestSnapshot']>>> {
  const existing = await snapshotRepo.getLatestSnapshot(sessionId)
  if (existing) return existing
  // 重发截断会删掉失效快照；此时不能从留下的 compaction 标记再合成写回
  if (options?.restoreSynthesizedFromMarkers === false) return null

  // 快路径：若已预取全量会话消息且不存在任何 compaction 标记块，无需再执行昂贵的 getSessionAggregate 二次全表加载
  if (
    options?.prefetchedMessages &&
    options.prefetchedMessages.length < COMPRESSION_MESSAGE_FETCH_LIMIT &&
    !options.prefetchedMessages.some((msg) =>
      msg.parts?.some((part) => part?.type === 'compaction')
    )
  ) {
    return null
  }

  const aggregate = await sessionRepo.getSessionAggregate(sessionId)
  if (!aggregate) return null
  const snapshots = resolveAggregateSnapshots(aggregate)
  if (snapshots.length === 0) return null

  await snapshotRepo.replaceSnapshotsForSession(sessionId, snapshots)
  return snapshotRepo.getLatestSnapshot(sessionId)
}
