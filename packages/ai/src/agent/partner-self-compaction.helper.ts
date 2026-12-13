import type { ModelMessage } from 'ai'
import {
  adaptCompressionSystemPrompt,
  getDefaultCompressionSystemPrompt,
  normalizeCompressionOutput
} from '@baishou/shared'
import {
  inferAttachmentFlags,
  resolveSessionImageMarkerFileName,
  type AttachmentLike
} from './attachment-content.builder'
import { COMPACTION_SUMMARY_PREFIX, estimateTextTokens } from './call-chain-view-model.builder'
import {
  buildCompressionUserMessageContent,
  cloneMessagesForCompressionModel,
  estimateWindowMessageTokens,
  estimateWindowMessagesTokens
} from './context-compression-text'
import type { SessionCompressionConfig } from './context-compression.types'
import { MessageAdapter, type MessageWithParts } from './message.adapter'
import { sanitizeModelMessages } from './message-sequence-sanitizer'
import { buildMiddlewareChain, type ProviderType } from '../middleware/middleware-factory'

export const PARTNER_SESSION_MEMORY_TAG = 'partner-session-memory'

const PARTNER_MEMORY_GUIDANCE_LINE =
  '以下是你自己亲手写下的本会话早期记忆手札，请自然延续情感与默契；当用户问及早期某句精确原话或某张发过的照片细节时，请主动调用 session_recall 工具查阅原文或重看原图，不要凭空猜测。'

const FALLBACK_PARTNER_SELF_SYSTEM_PROMPT =
  '你是用户的专属陪伴伙伴，请保持温暖、真诚且细腻的第一人称口吻整理你们在本会话中的共同记忆手札。'

export interface BatchImageIndexHint {
  fileName: string
  messageId: string
  sentAt: string
}

export interface BuiltCompactionModelRequest {
  mode: 'partner-self' | 'heterogeneous'
  system: string
  messages: ModelMessage[]
}

function escapeXmlAttr(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
}

function formatMessageSentTime(createdAt?: Date | string | number | null): string {
  if (createdAt == null) return '未知时间'
  const date = createdAt instanceof Date ? createdAt : new Date(createdAt)
  if (Number.isNaN(date.getTime())) return String(createdAt)
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`
}

/**
 * 剥离可能重复包裹的 `[往期对话摘要压缩]` 前缀或 `<partner-session-memory>` 外壳，
 * 确保存储到数据库与 UI 卡片的正文始终是干净的 Markdown 手札。
 */
export function stripPartnerSessionMemoryEnvelope(raw: string): string {
  let text = raw.trim()
  if (!text) return ''

  if (text.startsWith(COMPACTION_SUMMARY_PREFIX)) {
    text = text.slice(COMPACTION_SUMMARY_PREFIX.length).trim()
    if (text.startsWith('：') || text.startsWith(':')) {
      text = text.slice(1).trim()
    }
  }

  const openTagRe = /^<partner-session-memory\b[^>]*>\s*/i
  const closeTagRe = /\s*<\/partner-session-memory>\s*$/i
  if (openTagRe.test(text) && closeTagRe.test(text)) {
    text = text.replace(openTagRe, '').replace(closeTagRe, '').trim()
  }

  if (text.startsWith(PARTNER_MEMORY_GUIDANCE_LINE)) {
    text = text.slice(PARTNER_MEMORY_GUIDANCE_LINE.length).trim()
  }

  return text
}

/**
 * 构建注入上下文窗口与增量自压缩前缀的 `<partner-session-memory>` 系统消息文本。
 * 保留 `[往期对话摘要压缩]：` 头以无缝兼容调用链视图与消息展示组件。
 */
export function formatPartnerSessionMemorySystemText(
  summaryText: string,
  coveredUpToMessageId?: string | null
): string {
  const normalized = normalizeCompressionOutput(summaryText, '').summaryText
  const cleanBody = stripPartnerSessionMemoryEnvelope(normalized)
  const attrValue = escapeXmlAttr((coveredUpToMessageId ?? '').trim())
  const attr = ` covered_up_to_msg="${attrValue}"`
  return (
    `${COMPACTION_SUMMARY_PREFIX}：\n` +
    `<${PARTNER_SESSION_MEMORY_TAG}${attr}>\n` +
    `${PARTNER_MEMORY_GUIDANCE_LINE}\n\n` +
    `${cleanBody}\n` +
    `</${PARTNER_SESSION_MEMORY_TAG}>`
  )
}

/**
 * 生成统一的摘要 System MessageWithParts（供 ContextWindowBuilder 与增量自压缩 100% 共享前缀）。
 */
export function buildPartnerSessionMemoryMessage(
  sessionId: string,
  snapshot: {
    id?: number | string | null
    summaryText?: string | null
    coveredUpToMessageId?: string | null
    createdAt?: Date | string | number | null
  }
): MessageWithParts | null {
  const rawSummary = snapshot.summaryText ?? ''
  const normalized = normalizeCompressionOutput(rawSummary, '').summaryText
  const cleanSummary = stripPartnerSessionMemoryEnvelope(normalized)
  if (!cleanSummary.trim()) return null

  const messageId = `snapshot_${snapshot.id ?? 'prior'}`
  const createdDate =
    snapshot.createdAt instanceof Date
      ? snapshot.createdAt
      : snapshot.createdAt != null
        ? new Date(snapshot.createdAt)
        : new Date()

  return {
    id: messageId,
    sessionId,
    role: 'system',
    isSummary: true,
    orderIndex: -1,
    createdAt: Number.isNaN(createdDate.getTime()) ? new Date() : createdDate,
    parts: [
      {
        id: `p_${messageId}`,
        messageId,
        sessionId,
        type: 'text',
        data: {
          text: formatPartnerSessionMemorySystemText(cleanSummary, snapshot.coveredUpToMessageId)
        }
      }
    ]
  }
}

/**
 * 判定是否启用伙伴第一视角亲自压缩（Partner Self-Compaction）：
 * 当未单独指定异构压缩小模型（`!compressionModelId || compressionModelId === dialogueModelId`）时默认启用。
 */
export function shouldUsePartnerSelfCompaction(params: {
  modelId: string
  dialogueModelId?: string
  compressionModelId?: string
}): boolean {
  const effectiveCompressionModelId = (params.compressionModelId ?? params.modelId).trim()
  const dialogueModelId = params.dialogueModelId?.trim()
  if (!effectiveCompressionModelId || !dialogueModelId) {
    return true
  }
  return effectiveCompressionModelId === dialogueModelId
}

/**
 * 扫描待压缩消息批次中的图片/图像附件，提取精确的 (fileName, messageId, 发送时间) 供手札建立索引。
 */
export function extractBatchImageIndexHints(messages: MessageWithParts[]): BatchImageIndexHint[] {
  const hints: BatchImageIndexHint[] = []
  const seen = new Set<string>()

  for (const msg of messages) {
    if (!msg.parts?.length) continue
    const sentAt = formatMessageSentTime(msg.createdAt)

    for (const part of msg.parts) {
      if (part.type !== 'image' && part.type !== 'attachment') continue
      const att = (part.data ?? {}) as AttachmentLike
      if (part.type === 'attachment' && !inferAttachmentFlags(att).isImage) {
        continue
      }
      const fileName =
        resolveSessionImageMarkerFileName(att) ||
        String(att.fileName || att.name || 'image').trim() ||
        'image'
      const dedupKey = `${msg.id}::${fileName}`
      if (seen.has(dedupKey)) continue
      seen.add(dedupKey)
      hints.push({
        fileName,
        messageId: msg.id,
        sentAt
      })
    }
  }

  return hints
}

/** 首次压缩超大导入会话时的单批软上限下界，既保护常规会话 100% 命中 Prompt Cache，又避免一次性上传百万 token */
const MIN_SELF_COMPACTION_MEGA_BATCH_CAP = 180_000

function budgetMessagesForSelfCompaction(params: {
  messages: MessageWithParts[]
  maxInputTokens?: number
  priorSummaryText?: string | null
  partnerSystemPrompt?: string
  toolsTokens?: number
  compressionThreshold?: number
}): MessageWithParts[] {
  const {
    messages,
    maxInputTokens,
    priorSummaryText,
    partnerSystemPrompt,
    toolsTokens,
    compressionThreshold
  } = params
  if (messages.length <= 2) {
    return messages
  }
  const priorTokens = priorSummaryText?.trim() ? estimateTextTokens(priorSummaryText) : 0
  const systemTokens = partnerSystemPrompt?.trim() ? estimateTextTokens(partnerSystemPrompt) : 0
  const safeToolsTokens = toolsTokens && toolsTokens > 0 ? Math.floor(toolsTokens) : 0
  const instructionReserve = 1_500
  const windowCap =
    maxInputTokens && maxInputTokens > 0
      ? Math.max(
          2_000,
          Math.floor(maxInputTokens * 0.9) -
            priorTokens -
            systemTokens -
            safeToolsTokens -
            instructionReserve
        )
      : 0
  const megaBatchCap =
    compressionThreshold && compressionThreshold > 0
      ? Math.max(Math.floor(compressionThreshold * 2), MIN_SELF_COMPACTION_MEGA_BATCH_CAP)
      : 0
  const available =
    windowCap > 0 && megaBatchCap > 0
      ? Math.min(windowCap, megaBatchCap)
      : windowCap || megaBatchCap
  if (available <= 0) {
    return messages
  }
  if (estimateWindowMessagesTokens(messages) <= available) {
    return messages
  }

  const tailSlice: MessageWithParts[] = []
  let usedTokens = 0
  for (let i = messages.length - 1; i >= 0; i--) {
    const msg = messages[i]!
    const msgTokens = estimateWindowMessageTokens(msg)
    if (tailSlice.length >= 2 && usedTokens + msgTokens > available) {
      break
    }
    tailSlice.unshift(msg)
    usedTokens += msgTokens
  }

  while (tailSlice.length > 0 && tailSlice[0]!.role !== 'user') {
    tailSlice.shift()
  }
  return tailSlice.length >= 2 ? tailSlice : messages.slice(-2)
}

export function buildPartnerSelfCompactionInstructionPrompt(params: {
  imageHints: BatchImageIndexHint[]
  hasPriorMemory: boolean
  customPreference?: string
  omittedEarlierCount?: number
}): string {
  const imageHintLines =
    params.imageHints.length > 0
      ? [
          '',
          '【本段消息内出现过的图片元数据参考（请结合你亲眼看到的画面细节写入第 4 节）】',
          ...params.imageHints.map((h) => `- [图片: ${h.fileName}, ${h.messageId}, ${h.sentAt}]`)
        ].join('\n')
      : ''

  const priorMergeNote = params.hasPriorMemory
    ? '消息开头已附带上一份 `<partner-session-memory>` 早期手札，请将其中的关键心境、未完约定、核心事实与早期照片索引同本段新对话无缝融合，不要遗漏早期重要信息。'
    : '这是本会话的首份记忆手札，请完整覆盖上述对话中的核心脉络与细节。'

  const omittedEarlierNote =
    params.omittedEarlierCount && params.omittedEarlierCount > 0
      ? `\n【更早历史回溯说明】本批次之前另有 ${params.omittedEarlierCount} 条更早对话因超出单次压缩预算未一并展开，但均已完整保留在本地历史记录中；后续若用户问及更早期的经历、原话或照片，请主动调用 \`message_search\` 与 \`session_recall\` 工具查阅，切勿凭空编造。`
      : ''

  const customPrefBlock = params.customPreference?.trim()
    ? `\n【附加记忆整理偏好】\n${params.customPreference.trim()}\n`
    : ''

  return [
    '【内部记忆手札整理指令｜仅用于你整理本会话自身记忆，绝不展示为普通聊天回复】',
    '请保持你自己的角色身份、性格温度、自称与对用户的日常称呼习惯，以**你自己的第一人称视角**整理一份温情且精确的《本会话记忆手札》。',
    priorMergeNote,
    omittedEarlierNote,
    '',
    '请严格输出以下四个 Markdown 二级标题分节（不要调用任何工具，不要向用户搭话或寒暄，不要输出 `<partner-session-memory>` 外层标签）：',
    '',
    '## 我们的近期脉络与心境',
    '- 记录近期对话的情绪起伏、温柔陪伴或打闹互动细节、用户流露出的真实心事与在意之处。',
    '',
    '## 关键约定与待办跟进',
    '- 记录你答应过用户的事、共同商定的计划、尚未聊完的话题与后续待跟进事项（已完成的简要标注结果）。',
    '',
    '## 具体事实、偏好与重要结论',
    '- 精确保留具体日期、时间、人名、数字、专有名词、生活细节、个人偏好以及代码/技术或决策结论，切勿模糊泛化。',
    '',
    '## 聊过的照片与回溯索引',
    '- 逐张记录窗口内出现过的图片，严格保留 `[图片: fileName, messageId, 发送时间]` 索引格式并写明你看到的画面关键细节（如人物神态、穿搭、物品、文字、场景），以便日后需要时调用 `session_recall` 工具重看原图；若包含旧手札中的早期照片索引也请一并保留；若迄今未发送过图片，写明“暂无照片记录”。',
    imageHintLines,
    customPrefBlock
  ]
    .filter(Boolean)
    .join('\n')
    .trim()
}

/**
 * 构建 Partner Self-Compaction 请求：
 * 1. System 直接复用会话已构建的伙伴 `builtSystemPrompt`；
 * 2. Messages 前缀复用 `[priorMemorySystemMsg?, ...toCompress]` -> `MessageAdapter.toVercelMessages`，
 *    完整保留 user/assistant/tool 序列与真实图片 FilePart，实现 Prompt Cache 高命中与多模态直视；
 * 3. 末尾追加单条内部 user 引导消息（仅在内存使用，绝不入库）。
 */
export async function buildPartnerSelfCompactionRequest(params: {
  sessionId: string
  modelId: string
  providerType: string
  partnerSystemPrompt?: string
  toCompress: MessageWithParts[]
  priorSummaryText: string | null
  priorSnapshot?: {
    id?: number | string | null
    coveredUpToMessageId?: string | null
    createdAt?: Date | string | number | null
  } | null
  compressionConfig: SessionCompressionConfig
  wrapMessageTime: boolean
  maxInputTokens?: number
  toolsTokens?: number
}): Promise<BuiltCompactionModelRequest | null> {
  const budgeted = budgetMessagesForSelfCompaction({
    messages: params.toCompress,
    maxInputTokens: params.maxInputTokens,
    priorSummaryText: params.priorSummaryText,
    partnerSystemPrompt: params.partnerSystemPrompt,
    toolsTokens: params.toolsTokens,
    compressionThreshold: params.compressionConfig.threshold
  })
  const imageHints = extractBatchImageIndexHints(budgeted)
  const cloned = cloneMessagesForCompressionModel(budgeted)
  if (cloned.length === 0) return null

  const priorMemoryMsg = params.priorSummaryText?.trim()
    ? buildPartnerSessionMemoryMessage(params.sessionId, {
        id: params.priorSnapshot?.id ?? 'prior',
        summaryText: params.priorSummaryText,
        coveredUpToMessageId: params.priorSnapshot?.coveredUpToMessageId ?? '',
        createdAt: params.priorSnapshot?.createdAt ?? null
      })
    : null

  const prefixDbMessages = priorMemoryMsg ? [priorMemoryMsg, ...cloned] : cloned
  const corePrefix = await MessageAdapter.toVercelMessages(
    prefixDbMessages,
    params.modelId,
    params.providerType,
    { wrapMessageTime: params.wrapMessageTime }
  )
  if (corePrefix.length === 0) return null

  const middlewareChain = buildMiddlewareChain(params.providerType as ProviderType)
  const normalizedPrefix = middlewareChain.isEmpty ? corePrefix : middlewareChain.apply(corePrefix)

  const omittedEarlierCount = Math.max(0, params.toCompress.length - budgeted.length)
  const instructionText = buildPartnerSelfCompactionInstructionPrompt({
    imageHints,
    hasPriorMemory: Boolean(priorMemoryMsg),
    customPreference: params.compressionConfig.systemPrompt,
    omittedEarlierCount
  })

  const system = params.partnerSystemPrompt?.trim() || FALLBACK_PARTNER_SELF_SYSTEM_PROMPT
  const messages: ModelMessage[] = sanitizeModelMessages([
    ...normalizedPrefix,
    {
      role: 'user',
      content: instructionText
    }
  ])

  return {
    mode: 'partner-self',
    system,
    messages
  }
}

function enrichMessagesWithImageIndexForHeterogeneousModel(
  messages: MessageWithParts[]
): MessageWithParts[] {
  return messages.map((msg) => {
    if (!msg.parts?.length) return msg
    const hints = extractBatchImageIndexHints([msg])
    if (hints.length === 0) return msg
    const indexLines = hints
      .map((h) => `[图片: ${h.fileName}, ${h.messageId}, ${h.sentAt}]`)
      .join('\n')
    return {
      ...msg,
      parts: [
        ...msg.parts,
        {
          id: `img_idx_${msg.id}`,
          messageId: msg.id,
          sessionId: msg.sessionId,
          type: 'text',
          data: { text: indexLines }
        }
      ]
    }
  })
}

/**
 * 异构廉价压缩小模型（`compressionModelId !== dialogueModelId`）兼容分支：
 * 同样升级提示词，要求完整保留情感细节、承诺事项、精确事实以及 `[图片: fileName, messageId, 发送时间]` 索引。
 */
export function buildHeterogeneousCompressionRequest(params: {
  toCompress: MessageWithParts[]
  priorSummaryText: string | null
  compressionConfig: SessionCompressionConfig
  wrapMessageTime: boolean
  maxInputTokens?: number
}): BuiltCompactionModelRequest | null {
  const rawSystem =
    params.compressionConfig.systemPrompt?.trim() ||
    getDefaultCompressionSystemPrompt(params.compressionConfig.locale)
  const baseAdapted = adaptCompressionSystemPrompt(rawSystem, params.compressionConfig.locale, {
    wrapMessageTime: params.wrapMessageTime
  })
  const upgradedSystem = [
    baseAdapted,
    '',
    '【陪伴记忆与多模态索引补充要求】',
    '1. 必须完整保留双方情感互动细节（情绪起伏、安慰/打闹/心事流露），切勿干瘪抽干温度；',
    '2. 必须逐项保留所有承诺事项、约定与未完待办跟进；',
    '3. 必须精确保留日期、人名、数字、偏好与技术/决策结论；',
    '4. 凡出现过的图片必须原样保留 `[图片: fileName, messageId, 发送时间]` 索引及上下文描述，供主对话后续调用 `session_recall` 回溯原图。'
  ].join('\n')

  const enrichedMessages = enrichMessagesWithImageIndexForHeterogeneousModel(params.toCompress)
  const cleanPrior = params.priorSummaryText
    ? stripPartnerSessionMemoryEnvelope(params.priorSummaryText)
    : null

  const userContent = buildCompressionUserMessageContent(enrichedMessages, cleanPrior, {
    wrapMessageTime: params.wrapMessageTime,
    maxInputTokens: params.maxInputTokens
  })
  if (!userContent) return null

  return {
    mode: 'heterogeneous',
    system: upgradedSystem,
    messages: [{ role: 'user', content: userContent }]
  }
}
