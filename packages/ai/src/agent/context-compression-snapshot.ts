import { estimateTextTokens } from './call-chain-view-model.builder'
import type { MessageWithParts } from './message.adapter'
import type {
  CompressionBatchResult,
  CompressionSnapshotRef,
  SessionCompressionConfig
} from './context-compression.types'
import {
  calibrateTriggerTokensWithLastRoundUsage,
  estimateWindowMessageTokens,
  estimateWindowMessagesTokens,
  hasEnoughMessagesForRecompress
} from './context-compression-text'

export interface TriggerTokenEstimateOptions {
  recentCount?: number
  systemPrompt?: string
  toolsTokens?: number
  calibrateWithLastRoundUsage?: boolean
}

/**
 * 触发压缩时的上下文 token 估算：与 ContextWindowBuilder 及 UI 用量圆环对齐——
 * 未截断窗口消息（含完整工具输出与图片多模态开销）+ 摘要 + 系统提示词 + 工具 Schema + 可选上一轮真实 usage 校准。
 */
export function estimateContextTokensForTrigger(
  allMessages: MessageWithParts[],
  latestSnapshot: CompressionSnapshotRef | null,
  options?: TriggerTokenEstimateOptions
): number {
  const retain = latestSnapshot
    ? resolveRetainMessagesAfterSnapshot(allMessages, latestSnapshot)
    : trimLeadingOrphanMessagesAfterSnapshot([...allMessages])

  const windowMessages =
    options?.recentCount != null && options.recentCount > 0
      ? sliceMessagesByRecentTurns(retain, options.recentCount)
      : retain

  let tokens = estimateWindowMessagesTokens(windowMessages)
  const summary = latestSnapshot?.summaryText?.trim()
  if (summary) {
    tokens += estimateTextTokens(summary)
  }
  if (options?.systemPrompt?.trim()) {
    tokens += estimateTextTokens(options.systemPrompt.trim())
  }
  if (options?.toolsTokens != null && options.toolsTokens > 0) {
    tokens += Math.floor(options.toolsTokens)
  }

  if (options?.calibrateWithLastRoundUsage) {
    tokens = calibrateTriggerTokensWithLastRoundUsage({
      structuralTokens: tokens,
      windowMessages,
      retainMessagesCount: retain.length,
      latestSnapshot
    })
  }
  return tokens
}

/** 重发：只估上一张快照之后的真实窗口消息，不含摘要、系统提示、recentCount */
export function estimateTokensSinceLastSnapshot(
  allMessages: MessageWithParts[],
  latestSnapshot: CompressionSnapshotRef
): number {
  return estimateWindowMessagesTokens(
    resolveRetainMessagesAfterSnapshot(allMessages, latestSnapshot)
  )
}

/** 解析快照之后应保留的消息（优先 tailStartMessageId，其次 coveredUpTo） */
export function resolveRetainMessagesAfterSnapshot(
  messages: MessageWithParts[],
  snapshot: CompressionSnapshotRef
): MessageWithParts[] {
  if (snapshot.tailStartMessageId) {
    const tailIdx = messages.findIndex((m) => m.id === snapshot.tailStartMessageId)
    if (tailIdx >= 0) {
      return trimLeadingOrphanMessagesAfterSnapshot(messages.slice(tailIdx))
    }
  }

  const cutoffIndex = resolveSnapshotCutoffIndex(messages, snapshot)
  if (cutoffIndex >= 0) {
    return trimLeadingOrphanMessagesAfterSnapshot(messages.slice(cutoffIndex + 1))
  }

  // 快照存在但锚点丢失时，不应把整段历史当作保留区（否则会误触发压缩）
  return trimLeadingOrphanMessagesAfterSnapshot([])
}

/** 与 ContextWindowBuilder 一致的按用户轮次截断（不含摘要占位消息） */
export function sliceMessagesByRecentTurns(
  messages: MessageWithParts[],
  recentCount: number
): MessageWithParts[] {
  if (recentCount <= 0 || messages.length === 0) return messages

  let startIndex = 0
  let rounds = 0

  for (let i = messages.length - 1; i >= 0; i--) {
    const msg = messages[i]!
    const nextMsgInTimeline = i < messages.length - 1 ? messages[i + 1] : null
    const isUser = msg.role === 'user'

    if (isUser && (!nextMsgInTimeline || nextMsgInTimeline.role !== 'user')) {
      rounds++
    }

    if (rounds === recentCount && isUser) {
      startIndex = i
    } else if (rounds > recentCount) {
      break
    }
  }

  while (startIndex > 0 && startIndex < messages.length && messages[startIndex]!.role === 'tool') {
    startIndex--
  }
  while (
    startIndex > 0 &&
    startIndex < messages.length &&
    messages[startIndex]!.role === 'assistant'
  ) {
    startIndex--
  }

  return messages.slice(Math.max(0, startIndex))
}

function resolveSnapshotCutoffByIdOrOrder(
  allMessages: MessageWithParts[],
  snapshot: CompressionSnapshotRef
): number {
  const byId = allMessages.findIndex((m) => m.id === snapshot.coveredUpToMessageId)
  if (byId >= 0) return byId

  const orderIdx = Number(snapshot.coveredUpToMessageId)
  if (!Number.isNaN(orderIdx)) {
    return allMessages.findIndex((m) => m.orderIndex === orderIdx)
  }

  return -1
}

/** 解析快照截止点（兼容历史误存 orderIndex、锚点消息已删） */
export function resolveSnapshotCutoffIndex(
  allMessages: MessageWithParts[],
  snapshot: CompressionSnapshotRef | null,
  previousSnapshot?: CompressionSnapshotRef | null
): number {
  if (!snapshot) return -1

  const direct = resolveSnapshotCutoffByIdOrOrder(allMessages, snapshot)
  if (direct >= 0) return direct

  if (snapshot.messageCount != null && snapshot.messageCount > 0) {
    const prevCount = previousSnapshot?.messageCount ?? 0
    const spanLen = snapshot.messageCount - prevCount
    if (spanLen > 0) {
      const prevIdx = previousSnapshot
        ? resolveSnapshotCutoffByIdOrOrder(allMessages, previousSnapshot)
        : -1
      const startIdx = prevIdx >= 0 ? prevIdx + 1 : 0
      const endBySpan = startIdx + spanLen - 1
      if (endBySpan >= 0 && endBySpan < allMessages.length) return endBySpan
    }
  }

  return -1
}

/** 快照之后的消息：去掉因历史锚点落在 user 上而残留的孤立 assistant/tool 前缀 */
export function trimLeadingOrphanMessagesAfterSnapshot(
  messages: MessageWithParts[]
): MessageWithParts[] {
  let start = 0
  while (start < messages.length && messages[start]!.role !== 'user') {
    start++
  }
  return start > 0 ? messages.slice(start) : messages
}

/** 待压缩区末尾若只有未回复的用户消息（含中断后连续多条），全部归入保留区，不参与摘要 */
export function trimTrailingIncompleteUserTurn(messages: MessageWithParts[]): MessageWithParts[] {
  let end = messages.length
  while (end > 0 && messages[end - 1]!.role === 'user') {
    end--
  }
  return end === messages.length ? messages : messages.slice(0, end)
}

export function getMessagesAfterSnapshot(
  allMessages: MessageWithParts[],
  snapshot: CompressionSnapshotRef | null
): MessageWithParts[] {
  if (!snapshot) {
    return trimLeadingOrphanMessagesAfterSnapshot([...allMessages])
  }
  return resolveRetainMessagesAfterSnapshot(allMessages, snapshot)
}

function trimTrailingToolTail(messages: MessageWithParts[]): MessageWithParts[] {
  let cutIndex = messages.length
  while (cutIndex > 0 && messages[cutIndex - 1]!.role === 'tool') {
    cutIndex--
  }
  return messages.slice(0, cutIndex)
}

/**
 * 若待压缩切片末尾停在某条 assistant 消息，但原时间线中紧随其后的是独立 role='tool' 结果消息，
 * 必须将该 assistant 一并退回保留区，严禁把成对的 assistant(tool_call) 与 tool(result) 撕裂到摘要边界两侧。
 */
export function alignSplitIndexToSafeTurnBoundary(
  messages: MessageWithParts[],
  splitIndex: number
): number {
  let idx = Math.max(0, Math.min(messages.length, splitIndex))
  while (idx > 0 && idx < messages.length && messages[idx]!.role === 'tool') {
    idx--
    while (idx > 0 && messages[idx]!.role === 'assistant') {
      idx--
    }
  }
  return idx
}

/** 送入模型 system 的「旧摘要」前缀（无上一段摘要则为空） */
export function buildCompressionOldSummaryPrefix(
  priorSnapshot: { summaryText?: string | null } | null
): string {
  const text = priorSnapshot?.summaryText?.trim()
  if (!text) return ''
  return `旧有的前情提要为：\n${text}\n\n`
}

/** 锚点切片回退：上一摘要之后 → 本快照 coveredUpTo（含） */
function sliceMessagesThroughSnapshotAnchor(
  allMessages: MessageWithParts[],
  targetSnapshot: CompressionSnapshotRef,
  priorSnapshot: CompressionSnapshotRef | null
): MessageWithParts[] {
  const endIdx = resolveSnapshotCutoffIndex(allMessages, targetSnapshot, priorSnapshot)
  if (endIdx < 0) return []

  let startIdx = 0
  if (priorSnapshot) {
    const prevIdx = resolveSnapshotCutoffIndex(allMessages, priorSnapshot, null)
    startIdx = prevIdx >= 0 ? prevIdx + 1 : 0
  }
  if (startIdx > endIdx) return []

  return trimTrailingToolTail(
    trimLeadingOrphanMessagesAfterSnapshot(allMessages.slice(startIdx, endIdx + 1))
  )
}

/**
 * 自动压缩与重新压缩共用：选定「准备送去摘要」的消息批次。
 */
export function resolveCompressionBatch(
  allMessages: MessageWithParts[],
  options: {
    priorSnapshot: CompressionSnapshotRef | null
    targetSnapshot?: CompressionSnapshotRef | null
    keepTurns: number
    preserveRecentTokens?: number
  }
): CompressionBatchResult {
  const window =
    options.priorSnapshot != null
      ? getMessagesAfterSnapshot(allMessages, options.priorSnapshot)
      : trimLeadingOrphanMessagesAfterSnapshot([...allMessages])

  const split = splitMessagesForCompression(window, options.keepTurns, options.preserveRecentTokens)

  if (!options.targetSnapshot) {
    return { toCompress: split.toCompress, tailStartMessageId: split.tailStartMessageId }
  }

  const anchorId = options.targetSnapshot.coveredUpToMessageId
  if (
    split.toCompress.length > 0 &&
    split.toCompress[split.toCompress.length - 1]!.id === anchorId
  ) {
    return { toCompress: split.toCompress, tailStartMessageId: split.tailStartMessageId }
  }

  const anchored = sliceMessagesThroughSnapshotAnchor(
    allMessages,
    options.targetSnapshot,
    options.priorSnapshot
  )
  if (hasEnoughMessagesForRecompress(anchored)) {
    const tailStart = computeTailStartMessageId(allMessages, anchorId) ?? split.tailStartMessageId
    return { toCompress: anchored, tailStartMessageId: tailStart }
  }

  return {
    toCompress: split.toCompress.length > 0 ? split.toCompress : anchored,
    tailStartMessageId: split.tailStartMessageId
  }
}

/**
 * 计算压缩后「保留区起点」消息 id。
 * = 待压批次最后一条（coveredUpTo）在全量消息中的下一条。
 */
export function computeTailStartMessageId(
  allMessages: MessageWithParts[],
  coveredUpToMessageId: string
): string | null {
  const idx = allMessages.findIndex((m) => m.id === coveredUpToMessageId)
  if (idx < 0) return null
  return allMessages[idx + 1]?.id ?? null
}

/** @deprecated 使用 resolveCompressionBatch */
export function getMessagesForRecompress(
  allMessages: MessageWithParts[],
  latestSnapshot: CompressionSnapshotRef,
  previousSnapshot: CompressionSnapshotRef | null,
  keepTurns = 3,
  preserveRecentTokens?: number
): MessageWithParts[] {
  return resolveCompressionBatch(allMessages, {
    priorSnapshot: previousSnapshot,
    targetSnapshot: latestSnapshot,
    keepTurns,
    preserveRecentTokens
  }).toCompress
}

function findNextUserTurnStart(messages: MessageWithParts[], fromIndex: number): number {
  for (let i = fromIndex; i < messages.length; i++) {
    if (messages[i]!.role === 'user') return i
  }
  return messages.length
}

/**
 * 按「保留最近 N 轮用户对话」+ 可选 token 预算切分。
 * 当轮数 <= keepTurns 但总 token 已超出 preserveRecentTokens（少轮次大消息）时，
 * 自动按 preserveRecentTokens 向后收敛保留区，确保不会因轮数不足 keepTurns 而漏压。
 */
export function splitMessagesForCompression(
  messagesAfterSnapshot: MessageWithParts[],
  keepTurns: number,
  preserveRecentTokens?: number
): {
  toCompress: MessageWithParts[]
  retain: MessageWithParts[]
  tailStartMessageId: string | null
} {
  if (messagesAfterSnapshot.length === 0) {
    return { toCompress: [], retain: [], tailStartMessageId: null }
  }

  const retainTurns = Math.max(1, keepTurns)
  const hasTokenBudget = preserveRecentTokens != null && preserveRecentTokens > 0
  let userTurnsSeen = 0
  let retainFromIndex = messagesAfterSnapshot.length

  let lastUserTurnStart = -1
  for (let i = messagesAfterSnapshot.length - 1; i >= 0; i--) {
    const msg = messagesAfterSnapshot[i]!
    const nextMsgInTimeline =
      i < messagesAfterSnapshot.length - 1 ? messagesAfterSnapshot[i + 1] : null
    const isUser = msg.role === 'user'

    if (isUser && (!nextMsgInTimeline || nextMsgInTimeline.role !== 'user')) {
      if (lastUserTurnStart < 0) {
        let firstContiguousUser = i
        while (
          firstContiguousUser > 0 &&
          messagesAfterSnapshot[firstContiguousUser - 1]!.role === 'user'
        ) {
          firstContiguousUser--
        }
        lastUserTurnStart = firstContiguousUser
      }
      userTurnsSeen++
    }

    if (userTurnsSeen === retainTurns && isUser) {
      retainFromIndex = i
    } else if (userTurnsSeen > retainTurns) {
      break
    }
  }

  if (!hasTokenBudget) {
    while (retainFromIndex > 0 && messagesAfterSnapshot[retainFromIndex - 1]?.role === 'user') {
      retainFromIndex--
    }
    retainFromIndex = alignSplitIndexToSafeTurnBoundary(messagesAfterSnapshot, retainFromIndex)
    if (userTurnsSeen < retainTurns || retainFromIndex <= 0) {
      return { toCompress: [], retain: messagesAfterSnapshot, tailStartMessageId: null }
    }
  } else {
    if (userTurnsSeen <= retainTurns) {
      retainFromIndex = findNextUserTurnStart(messagesAfterSnapshot, 0)
    }
    while (retainFromIndex > 0 && messagesAfterSnapshot[retainFromIndex - 1]?.role === 'user') {
      retainFromIndex--
    }
    retainFromIndex = alignSplitIndexToSafeTurnBoundary(messagesAfterSnapshot, retainFromIndex)

    // 预计算后缀 token 和，将预算收缩循环从 O(N^2) 降至 O(N)
    if (retainFromIndex < messagesAfterSnapshot.length) {
      const len = messagesAfterSnapshot.length
      const suffixTokens = new Array<number>(len + 1)
      suffixTokens[len] = 0
      for (let idx = len - 1; idx >= retainFromIndex; idx--) {
        suffixTokens[idx] =
          suffixTokens[idx + 1]! + estimateWindowMessageTokens(messagesAfterSnapshot[idx]!)
      }

      while (retainFromIndex < len) {
        if (suffixTokens[retainFromIndex]! <= preserveRecentTokens!) break
        const next = findNextUserTurnStart(messagesAfterSnapshot, retainFromIndex + 1)
        // 严禁把最后一轮活跃对话也压空（至少保留最新一轮）
        if (next >= len || (lastUserTurnStart > 0 && next > lastUserTurnStart)) {
          break
        }
        const alignedNext = alignSplitIndexToSafeTurnBoundary(messagesAfterSnapshot, next)
        if (alignedNext <= retainFromIndex) {
          break
        }
        retainFromIndex = alignedNext
      }
    }

    if (retainFromIndex <= 0) {
      return { toCompress: [], retain: messagesAfterSnapshot, tailStartMessageId: null }
    }
  }

  if (retainFromIndex >= messagesAfterSnapshot.length) {
    return {
      toCompress: trimTrailingToolTail(
        trimLeadingOrphanMessagesAfterSnapshot([...messagesAfterSnapshot])
      ),
      retain: [],
      tailStartMessageId: null
    }
  }

  let toCompress = trimTrailingIncompleteUserTurn(messagesAfterSnapshot.slice(0, retainFromIndex))
  let cutIndex = toCompress.length
  while (cutIndex > 0 && toCompress[cutIndex - 1]!.role === 'tool') {
    cutIndex--
  }
  while (
    cutIndex > 0 &&
    cutIndex < messagesAfterSnapshot.length &&
    messagesAfterSnapshot[cutIndex]?.role === 'tool' &&
    toCompress[cutIndex - 1]?.role === 'assistant'
  ) {
    cutIndex--
  }
  toCompress = toCompress.slice(0, cutIndex)
  const effectiveRetainFrom =
    cutIndex < retainFromIndex && cutIndex > 0 ? cutIndex : retainFromIndex

  if (toCompress.length === 0) {
    return {
      toCompress: [],
      retain: messagesAfterSnapshot,
      tailStartMessageId: null
    }
  }

  if (toCompress.length === 1 && toCompress[0]!.role === 'assistant') {
    return {
      toCompress: [],
      retain: messagesAfterSnapshot,
      tailStartMessageId: null
    }
  }

  const retain = messagesAfterSnapshot.slice(effectiveRetainFrom)
  return {
    toCompress,
    retain,
    tailStartMessageId: retain[0]?.id ?? null
  }
}

export type { SessionCompressionConfig }
