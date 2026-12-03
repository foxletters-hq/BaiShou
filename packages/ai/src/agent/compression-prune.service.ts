import { SessionRepository } from '@baishou/database'
import { logger } from '@baishou/shared'
import type { MessageWithParts } from './message.adapter'
import {
  COMPRESSION_MESSAGE_FETCH_LIMIT,
  PRUNE_MINIMUM_TOKENS,
  PRUNE_PROTECTED_TOOLS,
  PRUNE_PROTECT_TOKENS,
  PRUNE_PROTECT_USER_TURNS,
  TOOL_PAYLOAD_MAX_BYTES
} from './compression.constants'
import {
  estimateToolPayloadSize,
  isPrunedToolPayload,
  sanitizeToolPayloadForPrune
} from './session-tool-payload-sanitizer'

export interface CompressionPruneOptions {
  /**
   * - `pre-compress`：两阶段压缩第 1 阶段，参考 opencode `SessionCompaction.prune`，
   *   保护近期工具输出 token 预算（默认 40k），且仅在预计节省达到最小阈值（默认 20k）或存在超大单条 payload 时写库。
   * - `post-compress`（默认）：摘要落盘后或常规清理，按保护轮数清理窗口外的长工具输出。
   */
  mode?: 'pre-compress' | 'post-compress'
  /** 伙伴配置的保留互动轮数（与 PRUNE_PROTECT_USER_TURNS 取较大值保护近期上下文） */
  keepTurns?: number
  /** 近期工具输出保护预算（估算 token） */
  protectTokens?: number
  /** pre-compress 模式下触发写库的最小节省估算 token */
  minimumSavingsTokens?: number
}

function payloadEquals(a: unknown, b: unknown): boolean {
  try {
    return JSON.stringify(a) === JSON.stringify(b)
  } catch {
    return a === b
  }
}

function isProtectedToolName(data: unknown): boolean {
  if (!data || typeof data !== 'object') return false
  const name = (data as { name?: unknown }).name
  if (typeof name !== 'string') return false
  return (PRUNE_PROTECTED_TOOLS as readonly string[]).includes(name)
}

function estimateBytesToTokens(byteSize: number): number {
  if (byteSize <= 0) return 0
  return Math.max(1, Math.ceil(byteSize / 3.5))
}

/**
 * 从后往前扫描会话工具调用输出：
 * 保护最近 N 个用户回合、核心技能读取指令（skill_read）与近期工具 token 预算；
 * 对更早的历史工具大输出做无损结构化瘦身，推迟甚至避免昂贵的 LLM 摘要压缩。
 */
export class CompressionPruneService {
  static async pruneSession(
    sessionRepo: SessionRepository,
    sessionId: string,
    allMessages?: MessageWithParts[],
    options?: CompressionPruneOptions
  ): Promise<number> {
    try {
      const messages =
        allMessages ??
        ((await sessionRepo.getMessagesBySession(
          sessionId,
          COMPRESSION_MESSAGE_FETCH_LIMIT
        )) as MessageWithParts[])

      const mode = options?.mode ?? 'post-compress'
      const protectUserTurns = Math.max(PRUNE_PROTECT_USER_TURNS, options?.keepTurns ?? 0)
      const protectTokenBudget =
        mode === 'pre-compress' ? (options?.protectTokens ?? PRUNE_PROTECT_TOKENS) : 0
      const minimumSavingsTokens =
        mode === 'pre-compress' ? (options?.minimumSavingsTokens ?? PRUNE_MINIMUM_TOKENS) : 0

      const updates: Array<{ id: string; data: unknown }> = []
      let userTurnsFromEnd = 0
      let recentToolTokensSeen = 0
      let estimatedSavedTokens = 0
      let hasOversizedPayload = false

      for (let i = messages.length - 1; i >= 0; i--) {
        const msg = messages[i]!
        if (msg.role === 'user') userTurnsFromEnd++
        if (!msg.parts?.length) continue

        for (let pIdx = msg.parts.length - 1; pIdx >= 0; pIdx--) {
          const part = msg.parts[pIdx]!
          if (part.type !== 'tool') continue
          if (isPrunedToolPayload(part.data)) continue

          const payloadSize = estimateToolPayloadSize(part.data)
          if (payloadSize === 0) continue

          const payloadTokens = estimateBytesToTokens(payloadSize)
          const oversized = payloadSize >= TOOL_PAYLOAD_MAX_BYTES

          if (!oversized && isProtectedToolName(part.data)) {
            recentToolTokensSeen += payloadTokens
            continue
          }

          const inProtectedTurnWindow = userTurnsFromEnd < protectUserTurns
          const inProtectedTokenWindow =
            protectTokenBudget > 0 && recentToolTokensSeen < protectTokenBudget
          recentToolTokensSeen += payloadTokens

          if ((inProtectedTurnWindow || inProtectedTokenWindow) && !oversized) {
            continue
          }

          const sanitized = sanitizeToolPayloadForPrune(part.data)
          if (payloadEquals(sanitized, part.data)) continue

          const afterSize = estimateToolPayloadSize(sanitized)
          const savedBytes = Math.max(0, payloadSize - afterSize)
          estimatedSavedTokens += estimateBytesToTokens(savedBytes)
          if (oversized) hasOversizedPayload = true

          updates.push({ id: part.id, data: sanitized })
        }
      }

      if (updates.length === 0) return 0
      if (
        mode === 'pre-compress' &&
        !hasOversizedPayload &&
        estimatedSavedTokens < minimumSavingsTokens
      ) {
        return 0
      }

      await sessionRepo.updatePartsDataById(updates)

      logger.info(
        `[CompressionPrune] Session(${sessionId}) mode=${mode} pruned ${updates.length} tool parts (~${estimatedSavedTokens} tokens saved, protectTurns=${protectUserTurns}).`
      )
      return updates.length
    } catch (e: unknown) {
      const message = e instanceof Error ? e.message : String(e)
      logger.warn('[CompressionPrune] prune failed:', message)
      return 0
    }
  }
}
