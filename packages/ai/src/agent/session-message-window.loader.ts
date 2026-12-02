import type { SessionRepository } from '@baishou/database'
import type { MessageWithParts } from './message.adapter'
import type { CompressionSnapshotRef } from './context-compression.types'
import {
  COMPRESSION_MAX_PAGED_MESSAGES,
  COMPRESSION_MESSAGE_FETCH_LIMIT
} from './compression.constants'

function collectRequiredAnchorIds(
  snapshots: ReadonlyArray<CompressionSnapshotRef | null | undefined>
): Set<string> {
  const ids = new Set<string>()
  for (const snap of snapshots) {
    if (!snap) continue
    const covered = snap.coveredUpToMessageId?.trim()
    if (covered && Number.isNaN(Number(covered))) {
      ids.add(covered)
    }
    const tailStart = snap.tailStartMessageId?.trim()
    if (tailStart) {
      ids.add(tailStart)
    }
  }
  return ids
}

function hasAllRequiredAnchors(
  loadedIds: { has(id: string): boolean },
  requiredIds: ReadonlySet<string>
): boolean {
  for (const id of requiredIds) {
    if (!loadedIds.has(id)) {
      return false
    }
  }
  return true
}

function sortMessagesChronologically(messages: MessageWithParts[]): MessageWithParts[] {
  return [...messages].sort((a, b) => {
    if (a.orderIndex !== b.orderIndex) return a.orderIndex - b.orderIndex
    if (a.role === 'assistant' && b.role === 'user') return -1
    if (a.role === 'user' && b.role === 'assistant') return 1
    return 0
  })
}

/**
 * 拉取会话消息并确保在超长会话中覆盖目标压缩快照的锚点消息：
 * - 常规会话（<= COMPRESSION_MESSAGE_FETCH_LIMIT）仅触发单次查询，零额外开销；
 * - 超长会话若单页未命中快照锚点（coveredUpToMessageId / tailStartMessageId），
 *   自动按 offset 向前分页补齐，避免固定条数上限导致活跃保留区切片错位。
 */
export async function loadSessionMessagesAlignedWithSnapshots(
  sessionRepo: Pick<SessionRepository, 'getMessagesBySession'>,
  sessionId: string,
  snapshots: ReadonlyArray<CompressionSnapshotRef | null | undefined> = [],
  options?: {
    initialMessages?: MessageWithParts[]
    pageSize?: number
    maxMessages?: number
  }
): Promise<MessageWithParts[]> {
  const pageSize = Math.max(1, options?.pageSize ?? COMPRESSION_MESSAGE_FETCH_LIMIT)
  const maxMessages = Math.max(pageSize, options?.maxMessages ?? COMPRESSION_MAX_PAGED_MESSAGES)

  const firstBatch =
    options?.initialMessages ??
    ((await sessionRepo.getMessagesBySession(sessionId, pageSize)) as MessageWithParts[])

  if (firstBatch.length < pageSize) {
    return firstBatch
  }

  const requiredAnchors = collectRequiredAnchorIds(snapshots)
  const byId = new Map<string, MessageWithParts>()
  for (const msg of firstBatch) {
    byId.set(msg.id, msg)
  }

  if (requiredAnchors.size > 0 && hasAllRequiredAnchors(byId, requiredAnchors)) {
    return firstBatch
  }

  let offset = firstBatch.length
  while (byId.size < maxMessages) {
    const remainingBudget = maxMessages - byId.size
    const fetchLimit = Math.min(pageSize, remainingBudget)
    const olderPage = (await sessionRepo.getMessagesBySession(
      sessionId,
      fetchLimit,
      offset
    )) as MessageWithParts[]

    if (!Array.isArray(olderPage) || olderPage.length === 0) {
      break
    }

    let addedCount = 0
    for (const msg of olderPage) {
      if (!byId.has(msg.id)) {
        byId.set(msg.id, msg)
        addedCount++
      }
    }

    if (addedCount === 0) {
      break
    }

    offset += olderPage.length
    if (requiredAnchors.size > 0 && hasAllRequiredAnchors(byId, requiredAnchors)) {
      break
    }
    if (olderPage.length < fetchLimit) {
      break
    }
  }

  return sortMessagesChronologically(Array.from(byId.values()))
}
