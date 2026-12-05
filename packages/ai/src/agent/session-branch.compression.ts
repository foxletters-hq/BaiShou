import type { SnapshotRepository, Snapshot } from '@baishou/database'

export interface BranchMessageRef {
  id: string
  orderIndex: number
}

/**
 * 复制消息 parts 到分支会话时重写 `compaction` 标记块内的旧消息锚点：
 * - 将 `coveredUpToMessageId` 映射为新会话消息 ID，并移除旧会话的 `snapshotId`；
 * - 若原 `coveredUpToMessageId` 不在本次分支复制范围内，跳过该失效 `compaction` part，
 *   防止冷启动/重装后从磁盘合成出指向父会话旧 ID 的幽灵快照。
 */
export function remapBranchMessageParts<T extends { type?: string; data?: unknown }>(
  parts: readonly T[],
  oldToNewMessageId: ReadonlyMap<string, string>,
  copiedMessages: readonly BranchMessageRef[]
): T[] {
  const out: T[] = []
  for (const part of parts) {
    if (String(part.type ?? '').toLowerCase() !== 'compaction') {
      out.push(part)
      continue
    }

    let parsedRecord: Record<string, unknown> | null = null
    if (part.data && typeof part.data === 'object' && !Array.isArray(part.data)) {
      parsedRecord = { ...(part.data as Record<string, unknown>) }
    } else if (typeof part.data === 'string') {
      try {
        const parsed = JSON.parse(part.data) as unknown
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
          parsedRecord = { ...(parsed as Record<string, unknown>) }
        }
      } catch {
        parsedRecord = null
      }
    }
    if (!parsedRecord) continue

    const rawCovered =
      typeof parsedRecord.coveredUpToMessageId === 'string'
        ? parsedRecord.coveredUpToMessageId.trim()
        : typeof parsedRecord.covered_up_to_message_id === 'string'
          ? parsedRecord.covered_up_to_message_id.trim()
          : ''
    if (!rawCovered) {
      delete parsedRecord.snapshotId
      out.push({
        ...part,
        data: typeof part.data === 'string' ? JSON.stringify(parsedRecord) : parsedRecord
      })
      continue
    }

    let remappedCovered = oldToNewMessageId.get(rawCovered) ?? null
    if (!remappedCovered) {
      const orderIdx = Number(rawCovered)
      if (!Number.isNaN(orderIdx)) {
        const sourceMsg = copiedMessages.find((m) => m.orderIndex === orderIdx)
        if (sourceMsg) {
          remappedCovered = oldToNewMessageId.get(sourceMsg.id) ?? null
        }
      }
    }
    if (!remappedCovered) {
      continue
    }

    delete parsedRecord.snapshotId
    delete parsedRecord.covered_up_to_message_id
    parsedRecord.coveredUpToMessageId = remappedCovered

    out.push({
      ...part,
      data: typeof part.data === 'string' ? JSON.stringify(parsedRecord) : parsedRecord
    })
  }
  return out
}

/**
 * 在分支复制的消息范围内，选取仍有效且最新的一条压缩快照。
 * （上下文构建只读 getLatestSnapshot，故只需复制这一条。）
 */
export function selectLatestSnapshotForBranch(
  snapshots: Snapshot[],
  copiedMessageIds: Set<string>,
  copiedMessages: BranchMessageRef[]
): Snapshot | null {
  let best: Snapshot | null = null

  for (const snapshot of snapshots) {
    if (!isSnapshotAnchorInCopiedSet(snapshot, copiedMessageIds, copiedMessages)) {
      continue
    }
    if (!best || snapshot.createdAt >= best.createdAt) {
      best = snapshot
    }
  }

  return best
}

export function isSnapshotAnchorInCopiedSet(
  snapshot: Snapshot,
  copiedMessageIds: Set<string>,
  copiedMessages: BranchMessageRef[]
): boolean {
  if (copiedMessageIds.has(snapshot.coveredUpToMessageId)) {
    return true
  }

  const orderIdx = Number(snapshot.coveredUpToMessageId)
  if (Number.isNaN(orderIdx)) {
    return false
  }

  return copiedMessages.some((m) => m.orderIndex === orderIdx)
}

/**
 * 将快照锚点映射到分支会话中的新消息 ID（兼容历史误存 orderIndex 的快照）。
 */
export function remapSnapshotAnchorToBranch(
  snapshot: Snapshot,
  oldToNewMessageId: Map<string, string>,
  copiedMessages: BranchMessageRef[]
): string | null {
  const direct = oldToNewMessageId.get(snapshot.coveredUpToMessageId)
  if (direct) return direct

  const orderIdx = Number(snapshot.coveredUpToMessageId)
  if (Number.isNaN(orderIdx)) {
    return null
  }

  const sourceMsg = copiedMessages.find((m) => m.orderIndex === orderIdx)
  if (!sourceMsg) {
    return null
  }

  return oldToNewMessageId.get(sourceMsg.id) ?? null
}

/**
 * 分支创建时复制仍适用的压缩快照，使新会话与分叉点处的上下文行为一致。
 */
export async function copyBranchCompressionSnapshots(
  snapshotRepo: SnapshotRepository,
  sourceSessionId: string,
  newSessionId: string,
  oldToNewMessageId: Map<string, string>,
  copiedMessages: BranchMessageRef[]
): Promise<boolean> {
  const snapshots = await snapshotRepo.listSnapshotsBySession(sourceSessionId)
  if (snapshots.length === 0) {
    return false
  }

  const copiedIds = new Set(copiedMessages.map((m) => m.id))
  const snapshotToCopy = selectLatestSnapshotForBranch(snapshots, copiedIds, copiedMessages)
  if (!snapshotToCopy) {
    return false
  }

  const newAnchorId = remapSnapshotAnchorToBranch(snapshotToCopy, oldToNewMessageId, copiedMessages)
  if (!newAnchorId) {
    return false
  }

  const newTailStartId = snapshotToCopy.tailStartMessageId
    ? (oldToNewMessageId.get(snapshotToCopy.tailStartMessageId) ?? null)
    : null

  await snapshotRepo.appendSnapshot({
    sessionId: newSessionId,
    summaryText: snapshotToCopy.summaryText,
    coveredUpToMessageId: newAnchorId,
    tailStartMessageId: newTailStartId,
    messageCount: snapshotToCopy.messageCount,
    tokenCount: snapshotToCopy.tokenCount
  })

  return true
}
