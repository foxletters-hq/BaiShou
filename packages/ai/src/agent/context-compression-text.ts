import type { ModelMessage } from 'ai'
import {
  buildCompressionPreviousSummaryBlock,
  classifyPromptAttachmentKind,
  truncateTextSafe,
  wrapMessageBodyForModel
} from '@baishou/shared'
import type { MessageWithParts } from './message.adapter'
import type { CompressionSnapshotRef } from './context-compression.types'
import { SINGLE_MESSAGE_COMPRESS_MAX_CHARS, TOOL_OUTPUT_MAX_CHARS } from './compression.constants'
import { estimateTextTokens } from './call-chain-view-model.builder'

const COMPRESSION_ROLE_LABELS: Record<string, string> = {
  user: '用户',
  assistant: '助手',
  tool: '工具',
  system: '系统'
}

const TOOL_ARGS_BRIEF_MAX_CHARS = 240
/** 多模态图片在主流视觉模型中的保守等效输入预算（避免仅按文件名字符估算为 <10 tokens） */
const IMAGE_ATTACHMENT_ESTIMATED_TOKENS = 1_200

function stringifyUnknown(value: unknown): string {
  if (typeof value === 'string') return value
  if (value === undefined || value === null) return ''
  try {
    return JSON.stringify(value)
  } catch {
    return String(value)
  }
}

function formatToolPartForCompression(data: {
  name?: string
  arguments?: unknown
  result?: unknown
}): string {
  const toolName = typeof data.name === 'string' && data.name.trim() ? data.name.trim() : 'tool'
  const rawArgs = stringifyUnknown(data.arguments).trim()
  const briefArgs = rawArgs ? truncateTextSafe(rawArgs, TOOL_ARGS_BRIEF_MAX_CHARS, '…') : ''
  const header = briefArgs ? `[工具调用 ${toolName}(${briefArgs})]` : `[工具调用 ${toolName}]`

  if (data.result !== undefined) {
    const rawResult = stringifyUnknown(data.result).trim()
    const cappedResult = truncateForCompression(rawResult, TOOL_OUTPUT_MAX_CHARS)
    return cappedResult ? `${header}\n${cappedResult}` : header
  }
  return header
}

export function extractMessageText(msg: MessageWithParts): string {
  if (!msg.parts?.length) return ''
  const chunks: string[] = []
  for (const p of msg.parts) {
    const partType: string = p.type
    if (partType === 'text' || partType === 'reasoning' || partType === 'thought') {
      const data = p.data as { text?: string } | string | undefined
      const text = typeof data === 'string' ? data : data?.text
      if (text) chunks.push(text)
    } else if (p.type === 'tool') {
      const data = p.data as {
        result?: unknown
        arguments?: unknown
        name?: string
      } | null
      if (!data) continue
      const toolPieces: string[] = []
      if (typeof data.name === 'string' && data.name) toolPieces.push(data.name)
      if (data.arguments !== undefined) toolPieces.push(stringifyUnknown(data.arguments))
      if (data.result !== undefined) toolPieces.push(stringifyUnknown(data.result))
      const joined = toolPieces.filter(Boolean).join('\n')
      if (joined) chunks.push(joined)
    } else if (p.type === 'context_snapshot') {
      const snaps = (p.data as { snapshots?: Array<{ title?: string; content?: string }> })
        ?.snapshots
      if (Array.isArray(snaps)) {
        for (const s of snaps) {
          chunks.push(`${s.title ?? 'Context'}\n${s.content ?? ''}`)
        }
      }
    } else if (p.type === 'image') {
      const att = p.data as { name?: string; fileName?: string } | null | undefined
      chunks.push(`[图片附件 ${att?.name || att?.fileName || ''}]`)
    } else if (p.type === 'attachment') {
      const att = p.data as
        | { textContent?: string; name?: string; fileName?: string }
        | null
        | undefined
      if (att?.textContent) {
        chunks.push(`[附件 ${att.name || att.fileName || ''}]\n${att.textContent}`)
      }
    }
  }
  return chunks.join('\n')
}

function truncateForCompression(text: string, maxChars: number): string {
  if (text.length <= maxChars) return text
  return truncateTextSafe(text, maxChars, '\n…[已截断]')
}

/**
 * 单条超长消息头尾保留截断：
 * 当用户粘贴数万字长文或导入巨型会话时，保留前 70% 与末尾 25%，避免单条消息把压缩模型自身窗口撑爆。
 */
export function capSingleMessageForCompression(
  text: string,
  maxChars: number = SINGLE_MESSAGE_COMPRESS_MAX_CHARS
): string {
  if (text.length <= maxChars || maxChars <= 0) return text
  const headBudget = Math.max(200, Math.floor(maxChars * 0.7))
  const tailBudget = Math.max(100, Math.floor(maxChars * 0.25))
  if (headBudget + tailBudget >= text.length) return text
  const head = truncateTextSafe(text, headBudget, '')
  const tail = text.slice(text.length - tailBudget)
  const omitted = Math.max(0, text.length - head.length - tail.length)
  return `${head}\n…[单条内容过长，中间省略 ${omitted} 字]…\n${tail}`
}

/** 压缩专用文本提取（含工具名/参数摘要，tool 输出与单条总长均受控） */
export function extractMessageTextForCompression(msg: MessageWithParts): string {
  if (!msg.parts?.length) return ''
  const chunks: string[] = []
  for (const p of msg.parts) {
    if (p.type === 'text') {
      const data = p.data as { text?: string } | string | undefined
      const text = typeof data === 'string' ? data : data?.text
      if (text) chunks.push(text)
    } else if (p.type === 'tool') {
      const data = p.data as { name?: string; result?: unknown; arguments?: unknown } | null
      if (!data) continue
      chunks.push(formatToolPartForCompression(data))
    } else if (p.type === 'context_snapshot') {
      const snaps = (p.data as { snapshots?: Array<{ title?: string; content?: string }> })
        ?.snapshots
      if (Array.isArray(snaps)) {
        for (const s of snaps) {
          chunks.push(`${s.title ?? 'Context'}\n${s.content ?? ''}`)
        }
      }
    } else if (p.type === 'image') {
      const att = p.data as { name?: string; fileName?: string } | null | undefined
      chunks.push(`[图片附件 ${att?.name || att?.fileName || ''}]`)
    } else if (p.type === 'attachment') {
      const att = p.data as
        | { textContent?: string; name?: string; fileName?: string }
        | null
        | undefined
      if (att?.textContent) {
        chunks.push(`[附件 ${att.name || att.fileName || ''}]\n${att.textContent}`)
      }
    }
  }
  return capSingleMessageForCompression(chunks.join('\n'))
}

export function estimateMessagesTokens(
  messages: MessageWithParts[],
  forCompression = false
): number {
  return messages.reduce(
    (sum, m) =>
      sum +
      estimateTextTokens(
        forCompression ? extractMessageTextForCompression(m) : extractMessageText(m)
      ),
    0
  )
}

interface SingleTextWindowTokenCacheEntry {
  partsRef: MessageWithParts['parts']
  partRef: unknown
  textRef: string
  tokens: number
}

const singleTextWindowTokenCache = new WeakMap<MessageWithParts, SingleTextWindowTokenCacheEntry>()

/**
 * 估算单条消息真实送入主对话模型的窗口 token（不套用压缩摘要截断上限，且计入图片多模态开销）。
 * 对最常见的单 text part 消息通过 WeakMap + 不可变字符串引用比对复用结果，避免同轮内重复逐字扫描。
 */
export function estimateWindowMessageTokens(msg: MessageWithParts): number {
  const parts = msg.parts
  if (!parts || parts.length === 0) return 0

  if (parts.length === 1 && parts[0]?.type === 'text') {
    const part = parts[0]
    const data = part.data as { text?: string } | string | undefined
    const text = typeof data === 'string' ? data : data?.text
    if (typeof text === 'string') {
      const cached = singleTextWindowTokenCache.get(msg)
      if (
        cached &&
        cached.partsRef === parts &&
        cached.partRef === part &&
        cached.textRef === text
      ) {
        return cached.tokens
      }
      const tokens = estimateTextTokens(text)
      singleTextWindowTokenCache.set(msg, {
        partsRef: parts,
        partRef: part,
        textRef: text,
        tokens
      })
      return tokens
    }
  }

  const textTokens = estimateTextTokens(extractMessageText(msg))
  let imageCount = 0
  for (let i = 0; i < parts.length; i++) {
    const part = parts[i]
    if (!part) continue
    if (part.type === 'image') {
      imageCount += 1
    } else if (part.type === 'attachment') {
      const att = (part.data ?? {}) as {
        type?: string
        isImage?: boolean
        name?: string
        fileName?: string
        relativePath?: string
        mimeType?: string
      }
      const fileName = String(att.name || att.fileName || att.relativePath || '')
      if (
        att.isImage === true ||
        att.type === 'image' ||
        classifyPromptAttachmentKind(fileName, att.mimeType).isImage
      ) {
        imageCount += 1
      }
    }
  }
  return textTokens + imageCount * IMAGE_ATTACHMENT_ESTIMATED_TOKENS
}

/**
 * 估算消息列表真实送入主对话模型的窗口 token（未截断全文 + 工具完整输出 + 图片开销）。
 */
export function estimateWindowMessagesTokens(messages: MessageWithParts[]): number {
  return messages.reduce((sum, m) => sum + estimateWindowMessageTokens(m), 0)
}

/**
 * 估算注入给模型的工具定义 Schema 占用的输入 token（与 UI 圆环显示的真实 prompt tokens 对齐）。
 */
export function estimateEnabledToolsTokens(enabledTools?: Record<string, unknown>): number {
  if (!enabledTools) return 0
  const entries = Object.entries(enabledTools)
  if (entries.length === 0) return 0

  let total = 0
  for (const [name, rawTool] of entries) {
    total += estimateTextTokens(name) + 12
    if (!rawTool || typeof rawTool !== 'object') continue
    const toolObj = rawTool as {
      description?: unknown
      inputSchema?: unknown
      parameters?: unknown
    }
    if (typeof toolObj.description === 'string' && toolObj.description) {
      total += estimateTextTokens(toolObj.description)
    }
    const schema = toolObj.inputSchema ?? toolObj.parameters
    if (schema && typeof schema === 'object') {
      const schemaRecord = schema as { jsonSchema?: unknown }
      const rawSchema = schemaRecord.jsonSchema ?? schema
      const serialized = stringifyUnknown(rawSchema)
      if (serialized) {
        total += estimateTextTokens(serialized)
      }
    }
  }
  return total
}

function toEpochMs(value: Date | string | number | null | undefined): number | null {
  if (value instanceof Date) {
    const ms = value.getTime()
    return Number.isFinite(ms) ? ms : null
  }
  if (typeof value === 'number' && Number.isFinite(value)) return value
  if (typeof value === 'string' && value.trim()) {
    const parsed = Date.parse(value)
    return Number.isFinite(parsed) ? parsed : null
  }
  return null
}

/**
 * 结合窗口内最近一轮真实供应商 prompt tokens 校准触发水位（与 UI `SessionContextUsageRing` 4w 显示对齐）：
 * - 严格忽略最新压缩快照之前产生的旧 assistant usage；
 * - 若该轮包含 k 次工具调用（至多 k+1 步累计），按 `inclusivePrompt / (k + 1)` 取单步真实下界，杜绝多步累加虚高；
 * - 叠加上一轮输出与本轮新增用户消息增量。
 */
export function calibrateTriggerTokensWithLastRoundUsage(params: {
  structuralTokens: number
  windowMessages: MessageWithParts[]
  retainMessagesCount: number
  latestSnapshot: CompressionSnapshotRef | null
}): number {
  const { structuralTokens, windowMessages, retainMessagesCount, latestSnapshot } = params
  if (windowMessages.length === 0 || windowMessages.length < retainMessagesCount) {
    return structuralTokens
  }

  const snapMs = latestSnapshot ? toEpochMs(latestSnapshot.createdAt) : null
  if (latestSnapshot && snapMs === null) {
    return structuralTokens
  }

  for (let i = windowMessages.length - 1; i >= 0; i--) {
    const msg = windowMessages[i]!
    if (msg.role !== 'assistant') continue

    if (snapMs !== null) {
      const msgMs = toEpochMs(msg.createdAt)
      if (msgMs === null || msgMs <= snapMs) {
        return structuralTokens
      }
    }

    const rawInput =
      typeof msg.inputTokens === 'number' && msg.inputTokens > 0 ? msg.inputTokens : 0
    const cacheSum =
      (typeof msg.cacheReadInputTokens === 'number' && msg.cacheReadInputTokens > 0
        ? msg.cacheReadInputTokens
        : 0) +
      (typeof msg.cacheWriteInputTokens === 'number' && msg.cacheWriteInputTokens > 0
        ? msg.cacheWriteInputTokens
        : 0)
    const inclusivePrompt = Math.max(rawInput, cacheSum)
    if (inclusivePrompt <= 0) {
      continue
    }

    const toolCallPartsCount = msg.parts?.filter((part) => part.type === 'tool').length ?? 0
    const maxStepCount = Math.max(1, toolCallPartsCount + 1)
    const perStepPromptLowerBound = Math.floor(inclusivePrompt / maxStepCount)

    const rawOutput =
      typeof msg.outputTokens === 'number' && msg.outputTokens > 0 ? msg.outputTokens : 0
    const assistantOutputTokens = Math.max(rawOutput, estimateWindowMessageTokens(msg))
    const trailingDeltaTokens = estimateWindowMessagesTokens(windowMessages.slice(i + 1))

    return Math.max(
      structuralTokens,
      perStepPromptLowerBound + assistantOutputTokens + trailingDeltaTokens
    )
  }

  return structuralTokens
}

/**
 * 压缩摘要专用：将历史消息压平为纯文本 user/assistant 轮次。
 * 避免 thinking 模式 + tool-call 结构在压缩请求中触发 400。
 */
export function toFlatTextModelMessages(messages: MessageWithParts[]): ModelMessage[] {
  const result: ModelMessage[] = []
  for (const msg of messages) {
    if (msg.role !== 'user' && msg.role !== 'assistant' && msg.role !== 'tool') {
      continue
    }
    const text = extractMessageTextForCompression(msg).trim()
    if (!text) continue

    if (msg.role === 'tool') {
      result.push({ role: 'user', content: `[工具输出]\n${text}` })
      continue
    }
    result.push({ role: msg.role, content: text })
  }
  return result
}

/** 送入摘要模型前截断超长 tool part（不修改库内原文） */
export function cloneMessagesForCompressionModel(messages: MessageWithParts[]): MessageWithParts[] {
  return messages.map((msg) => {
    if (!msg.parts?.length) return msg
    const parts = msg.parts.map((p) => {
      if (p.type !== 'tool') return p
      const data = p.data as { result?: unknown; arguments?: unknown; name?: string }
      if (typeof data?.result === 'string' && data.result.length > TOOL_OUTPUT_MAX_CHARS) {
        return {
          ...p,
          data: {
            ...data,
            result: truncateForCompression(data.result, TOOL_OUTPUT_MAX_CHARS)
          }
        }
      }
      return p
    })
    return { ...msg, parts }
  })
}

function formatMessageBlocksForCompression(
  messages: MessageWithParts[],
  options?: { wrapMessageTime?: boolean }
): string[] {
  const wrapMessageTime = options?.wrapMessageTime !== false
  const blocks: string[] = []
  for (const msg of messages) {
    const text = extractMessageTextForCompression(msg).trim()
    if (!text) continue
    const label = COMPRESSION_ROLE_LABELS[msg.role] ?? msg.role
    const body = wrapMessageTime ? wrapMessageBodyForModel(text, msg.createdAt) : text
    blocks.push(`【${label}】\n${body}`)
  }
  return blocks
}

/** 将待压缩消息格式化为带角色标记的原文，避免模型只看见助手尾句 */
export function formatMessagesAsCompressionTranscript(
  messages: MessageWithParts[],
  options?: { wrapMessageTime?: boolean }
): string {
  return formatMessageBlocksForCompression(messages, options).join('\n\n---\n\n')
}

function budgetTranscriptBlocks(blocks: string[], maxTranscriptTokens: number): string {
  const full = blocks.join('\n\n---\n\n')
  if (maxTranscriptTokens <= 0 || estimateTextTokens(full) <= maxTranscriptTokens) {
    return full
  }
  if (blocks.length === 1) {
    const approxMaxChars = Math.max(1_000, maxTranscriptTokens * 2)
    return capSingleMessageForCompression(blocks[0]!, approxMaxChars)
  }

  // 保首锚点（第一条消息）+ 从后往前尽可能多保留最新待压轮次，中间插入省略标记（对齐 opencode 防二次溢出）
  const firstBlock = blocks[0]!
  const firstTokens = estimateTextTokens(firstBlock)
  const remainingBudget = Math.max(500, maxTranscriptTokens - firstTokens - 80)

  const tailBlocks: string[] = []
  let usedTailTokens = 0
  for (let i = blocks.length - 1; i >= 1; i--) {
    const b = blocks[i]!
    const t = estimateTextTokens(b)
    if (tailBlocks.length > 0 && usedTailTokens + t > remainingBudget) {
      break
    }
    if (tailBlocks.length === 0 && t > remainingBudget) {
      tailBlocks.unshift(capSingleMessageForCompression(b, Math.max(800, remainingBudget * 2)))
      usedTailTokens += remainingBudget
      break
    }
    tailBlocks.unshift(b)
    usedTailTokens += t
  }

  const omittedCount = Math.max(0, blocks.length - 1 - tailBlocks.length)
  if (omittedCount === 0) {
    return [firstBlock, ...tailBlocks].join('\n\n---\n\n')
  }
  const omittedNotice = `[…中段早期对话因超出单次摘要窗口已省略 ${omittedCount} 条消息…]`
  return [firstBlock, omittedNotice, ...tailBlocks].join('\n\n---\n\n')
}

/**
 * 构建送入压缩模型的单条 user 消息：<previous-summary> 在前，带角色标记的对话 transcript 在后。
 * 支持 maxInputTokens 总预算上限，防止待压缩原文过大导致压缩请求本身触发 400 Context Overflow。
 */
export function buildCompressionUserMessageContent(
  messages: MessageWithParts[],
  priorSummaryText?: string | null,
  options?: { wrapMessageTime?: boolean; maxInputTokens?: number }
): string | null {
  const cloned = cloneMessagesForCompressionModel(messages)
  const blocks = formatMessageBlocksForCompression(cloned, options)
  if (blocks.length === 0) return null

  const previousSummaryBlock = buildCompressionPreviousSummaryBlock(
    priorSummaryText?.trim() || undefined
  )
  const summaryTokens = previousSummaryBlock ? estimateTextTokens(previousSummaryBlock) : 0
  const maxTranscriptTokens =
    options?.maxInputTokens && options.maxInputTokens > 0
      ? Math.max(2_000, options.maxInputTokens - summaryTokens)
      : 0

  const transcript = budgetTranscriptBlocks(blocks, maxTranscriptTokens).trim()
  if (!transcript) return null

  return [previousSummaryBlock, transcript].filter(Boolean).join('\n\n')
}

export function hasUserContentInCompressionBatch(messages: MessageWithParts[]): boolean {
  return messages.some((m) => m.role === 'user' && extractMessageText(m).trim().length > 0)
}

export function hasEnoughMessagesForRecompress(messages: MessageWithParts[]): boolean {
  const withText = messages.filter((m) => extractMessageText(m).trim().length > 0)
  if (withText.length >= 2) return true
  return withText.some((m) => m.role === 'user')
}
