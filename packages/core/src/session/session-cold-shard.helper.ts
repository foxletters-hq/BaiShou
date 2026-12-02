import {
  extractSessionIdFromSessionJsonFileName,
  formatSessionColdShardFileName,
  isSessionColdShardFileName,
  normalizeSessionColdShards,
  parseSessionColdShardFileName,
  resolveAggregateSnapshots,
  type PortableCompressionSnapshot,
  type SessionColdShardFilePayload,
  type SessionColdShardMeta
} from '@baishou/shared'
import { md5Hex } from '../fs/md5'

export {
  extractSessionIdFromSessionJsonFileName,
  formatSessionColdShardFileName,
  isSessionColdShardFileName,
  normalizeSessionColdShards,
  parseSessionColdShardFileName,
  type SessionColdShardFilePayload,
  type SessionColdShardMeta
}

/** 热主文件 Sessions/<sessionId>.json 至少保留的最新活跃消息条数 */
export const DEFAULT_HOT_TAIL_MIN_MESSAGES = 400

/** 单个只读冷分片 Sessions/<sessionId>.part-XXXX.json 的封存批次条数 */
export const DEFAULT_COLD_SHARD_BATCH_SIZE = 400

export interface SessionColdShardOptions {
  /** 热主文件至少保留的尾部消息条数（默认 400） */
  hotTailMinMessages?: number
  /** 单个冷分片封存批次大小（默认 400） */
  coldShardBatchSize?: number
}

export interface PlannedColdShardArtifact {
  meta: SessionColdShardMeta
  json: string
}

export interface PlannedSessionColdShardsResult {
  /** 全部有效冷分片元数据（按 part 1..N 升序） */
  coldShards: SessionColdShardMeta[]
  /** 本次需要校验/落盘的冷分片（增量模式下仅包含新满批分片，已有分片零重算） */
  artifactsToPersist: PlannedColdShardArtifact[]
  /** 留在热主文件 <sessionId>.json 中的活跃尾部消息 */
  hotMessages: any[]
}

function normalizePositiveInt(value: number | undefined, fallback: number): number {
  if (typeof value === 'number' && Number.isFinite(value) && value >= 1) {
    return Math.floor(value)
  }
  return fallback
}

function getMessageOrderIndex(message: any, fallbackIndex: number): number {
  const raw = message?.orderIndex ?? message?.order_index
  const num = Number(raw)
  return Number.isFinite(num) ? Math.floor(num) : fallbackIndex
}

function getMessageId(message: any): string | undefined {
  const id = message?.id
  return typeof id === 'string' && id.trim() ? id.trim() : undefined
}

/**
 * 计算热区起始下标：
 * 1. 至少保留最新 `hotTailMinMessages` 条消息；
 * 2. 若存在压缩快照，必须同时保留最新快照 `tailStartMessageId` 及其之后的全部未压缩尾部消息。
 */
export function resolveHotTailStartIndex(
  messages: readonly any[],
  snapshots: readonly PortableCompressionSnapshot[],
  hotTailMinMessages: number = DEFAULT_HOT_TAIL_MIN_MESSAGES
): number {
  const minKeep = normalizePositiveInt(hotTailMinMessages, DEFAULT_HOT_TAIL_MIN_MESSAGES)
  let hotStartIdx = Math.max(0, messages.length - minKeep)

  if (snapshots.length > 0) {
    const latestSnapshot = snapshots.reduce((acc, cur) =>
      cur.createdAt >= acc.createdAt ? cur : acc
    )
    if (latestSnapshot.tailStartMessageId) {
      const tailIdx = messages.findIndex(
        (m) => String(m?.id ?? '') === latestSnapshot.tailStartMessageId
      )
      if (tailIdx >= 0) {
        hotStartIdx = Math.min(hotStartIdx, tailIdx)
      }
    } else if (latestSnapshot.coveredUpToMessageId) {
      const coveredIdx = messages.findIndex(
        (m) => String(m?.id ?? '') === latestSnapshot.coveredUpToMessageId
      )
      if (coveredIdx >= 0) {
        hotStartIdx = Math.min(hotStartIdx, coveredIdx + 1)
      }
    }
  }

  return Math.max(0, Math.min(messages.length, hotStartIdx))
}

function buildColdShardArtifact(
  sessionId: string,
  part: number,
  batchMessages: any[],
  fallbackBaseIndex: number
): PlannedColdShardArtifact {
  const firstMsg = batchMessages[0]
  const lastMsg = batchMessages[batchMessages.length - 1]
  const minOrderIndex = getMessageOrderIndex(firstMsg, fallbackBaseIndex)
  const maxOrderIndex = getMessageOrderIndex(
    lastMsg,
    fallbackBaseIndex + Math.max(0, batchMessages.length - 1)
  )
  const fileName = formatSessionColdShardFileName(sessionId, part)
  const payload: SessionColdShardFilePayload = {
    formatVersion: 1,
    sessionId,
    part,
    minOrderIndex,
    maxOrderIndex,
    messageCount: batchMessages.length,
    messages: batchMessages
  }
  const json = JSON.stringify(payload)
  const md5 = md5Hex(json)
  const firstMessageId = getMessageId(firstMsg)
  const lastMessageId = getMessageId(lastMsg)

  return {
    meta: {
      part,
      fileName,
      minOrderIndex,
      maxOrderIndex,
      messageCount: batchMessages.length,
      md5,
      ...(firstMessageId ? { firstMessageId } : {}),
      ...(lastMessageId ? { lastMessageId } : {})
    },
    json
  }
}

/**
 * 规划会话的冷分片与热主文件尾部消息：
 * - 全量模式：将早于热区边界的历史消息按 `coldShardBatchSize` 满批切分为 part-0001..part-N；
 * - 增量模式（传入 `preservedColdShards`）：已封存分片元数据直接复用（零 JSON 序列化、零重算），
 *   仅当未封存消息继续积累满一个新批次时才生成 part-(K+1)。
 */
export function planSessionColdShards(params: {
  sessionId: string
  messages: readonly any[]
  snapshots?: unknown
  options?: SessionColdShardOptions
  preservedColdShards?: readonly SessionColdShardMeta[]
}): PlannedSessionColdShardsResult {
  const hotTailMin = normalizePositiveInt(
    params.options?.hotTailMinMessages,
    DEFAULT_HOT_TAIL_MIN_MESSAGES
  )
  const batchSize = normalizePositiveInt(
    params.options?.coldShardBatchSize,
    DEFAULT_COLD_SHARD_BATCH_SIZE
  )
  const messages = Array.from(params.messages ?? [])
  const resolvedSnapshots = resolveAggregateSnapshots({
    snapshots: params.snapshots,
    messages
  })

  const hotStartIdx = resolveHotTailStartIndex(messages, resolvedSnapshots, hotTailMin)
  const sealableCount = Math.floor(hotStartIdx / batchSize) * batchSize
  const preserved = params.preservedColdShards ? [...params.preservedColdShards] : []
  const basePart = preserved.length
  const baseFallbackOrder =
    preserved.length > 0 ? preserved[preserved.length - 1]!.maxOrderIndex + 1 : 0

  const artifactsToPersist: PlannedColdShardArtifact[] = []
  for (let offset = 0; offset < sealableCount; offset += batchSize) {
    const part = basePart + offset / batchSize + 1
    const batch = messages.slice(offset, offset + batchSize)
    artifactsToPersist.push(
      buildColdShardArtifact(params.sessionId, part, batch, baseFallbackOrder + offset)
    )
  }

  const coldShards: SessionColdShardMeta[] = [
    ...preserved,
    ...artifactsToPersist.map((item) => item.meta)
  ]
  const hotMessages = messages.slice(sealableCount)

  return {
    coldShards,
    artifactsToPersist,
    hotMessages
  }
}

/**
 * 合并按分片顺序读出的冷分片消息与热主文件尾部消息，去重并保持严格稳定的消息顺序。
 */
export function mergeColdShardsWithHotMessages(
  coldBatches: ReadonlyArray<readonly any[]>,
  hotMessages: readonly any[]
): any[] {
  const combined: Array<{ msg: any; seq: number }> = []
  const indexById = new Map<string, number>()
  let seq = 0

  const appendMessage = (msg: any, preferOverwrite: boolean) => {
    if (!msg || typeof msg !== 'object') return
    const id = getMessageId(msg)
    if (id !== undefined) {
      const existingIdx = indexById.get(id)
      if (existingIdx !== undefined) {
        if (preferOverwrite) {
          combined[existingIdx] = { msg, seq: combined[existingIdx]!.seq }
        }
        return
      }
      indexById.set(id, combined.length)
    }
    combined.push({ msg, seq: seq++ })
  }

  for (const batch of coldBatches) {
    for (const msg of batch) {
      appendMessage(msg, false)
    }
  }
  for (const msg of hotMessages) {
    appendMessage(msg, true)
  }

  combined.sort((a, b) => {
    const orderA = getMessageOrderIndex(a.msg, a.seq)
    const orderB = getMessageOrderIndex(b.msg, b.seq)
    if (orderA !== orderB) return orderA - orderB
    const roleA = String(a.msg?.role ?? '')
    const roleB = String(b.msg?.role ?? '')
    if (roleA === 'assistant' && roleB === 'user') return -1
    if (roleA === 'user' && roleB === 'assistant') return 1
    return a.seq - b.seq
  })

  return combined.map((entry) => entry.msg)
}
