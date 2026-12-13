import {
  mapAttachmentsFromParts,
  normalizeFileCiteRefs,
  normalizePartData,
  normalizeSkillCiteRefs,
  readAssistantStreamStatus,
  sortAgentMessageParts,
  unwrapMessageMetadataForDisplay,
  type FileCiteRef,
  type SkillCiteRef
} from '@baishou/shared'
import { parseCompactionMarkerData } from '@baishou/ai'
import type { AgentMessage, AgentPart } from '@baishou/shared'

export type RendererAgentMessage = AgentMessage & {
  content: string
  reasoning?: string
  toolInvocations?: Array<{
    state: string
    toolCallId: string
    toolName: string
    args: Record<string, unknown>
    result?: unknown
  }>
  attachments: ReturnType<typeof mapAttachmentsFromParts>
  hasCompactionMarker: boolean
  compactionRecord: ReturnType<typeof parseCompactionMarkerData>
  parts?: AgentPart[]
  skillRefs?: SkillCiteRef[]
  fileRefs?: FileCiteRef[]
  streamStatus?: 'in_progress'
}

function textFromNormalizedData(normalized: Record<string, unknown>): string {
  const display =
    typeof normalized.displayText === 'string' && normalized.displayText.trim()
      ? normalized.displayText
      : null
  const raw =
    display ??
    (typeof normalized.text === 'string'
      ? normalized.text
      : typeof normalized.content === 'string'
        ? normalized.content
        : '')
  return unwrapMessageMetadataForDisplay(raw)
}

export function groupPartsByMessageId(parts: AgentPart[]): Map<string, AgentPart[]> {
  const grouped = new Map<string, AgentPart[]>()
  for (const part of parts) {
    const bucket = grouped.get(part.messageId)
    if (bucket) {
      bucket.push(part)
    } else {
      grouped.set(part.messageId, [part])
    }
  }
  return grouped
}

/**
 * 单趟消息视图映射（对齐移动端 mapSessionMessage 优化）：
 * - parts.length <= 1 免排序拷贝；
 * - 每个 part 至多解析一次 normalizePartData，消除原先 11 趟遍历与 5x 重复 JSON.parse。
 */
export function mapAgentMessageForRenderer(
  msg: AgentMessage,
  parts: AgentPart[],
  includeParts: boolean
): RendererAgentMessage {
  const orderedParts = parts.length > 1 ? sortAgentMessageParts(parts) : parts
  const normalTexts: string[] = []
  const reasoningTexts: string[] = []
  let skillRefs: SkillCiteRef[] | undefined
  let fileRefs: FileCiteRef[] | undefined
  let toolInvocations: RendererAgentMessage['toolInvocations']
  let compactionPart: AgentPart | undefined
  let hasMediaOrAttachmentPart = false

  for (let i = 0; i < orderedParts.length; i += 1) {
    const part = orderedParts[i]!
    const partType = part.type

    if (partType === 'text') {
      const data = normalizePartData(part.data)
      if (data.isReasoning) {
        reasoningTexts.push(textFromNormalizedData(data))
      } else {
        normalTexts.push(textFromNormalizedData(data))
      }
      if (!skillRefs && data.skillRefs) {
        const refs = normalizeSkillCiteRefs(
          data.skillRefs as Array<{ command?: string; content?: string }> | undefined
        )
        if (refs.length > 0) skillRefs = refs
      }
      if (!fileRefs && data.fileRefs) {
        const refs = normalizeFileCiteRefs(data.fileRefs as FileCiteRef[] | undefined)
        if (refs.length > 0) fileRefs = refs
      }
      continue
    }

    if (partType === 'tool') {
      const data = normalizePartData(part.data)
      const toolName = String(data.name ?? data.toolName ?? '')
      if (toolName !== 'emoji_send') {
        if (!toolInvocations) toolInvocations = []
        toolInvocations.push({
          state: data.status === 'completed' || data.status === 'failed' ? 'result' : 'call',
          toolCallId: String(data.callId ?? ''),
          toolName,
          args: (data.arguments ?? data.input ?? {}) as Record<string, unknown>,
          result: data.result ?? data.output
        })
      }
      continue
    }

    if (partType === 'compaction') {
      if (!compactionPart) compactionPart = part
      continue
    }

    const lowerPartType = typeof partType === 'string' ? partType.toLowerCase() : ''
    if (lowerPartType === 'attachment' || lowerPartType === 'image') {
      hasMediaOrAttachmentPart = true
    }
  }

  const contentText =
    normalTexts.length === 0
      ? ''
      : normalTexts.length === 1
        ? normalTexts[0]!
        : normalTexts.join('\n')
  const reasoningText =
    reasoningTexts.length === 0
      ? ''
      : reasoningTexts.length === 1
        ? reasoningTexts[0]!
        : reasoningTexts.join('\n')
  const attachments = hasMediaOrAttachmentPart ? mapAttachmentsFromParts(orderedParts) : []
  const compactionRecord = compactionPart ? parseCompactionMarkerData(compactionPart.data) : null
  const streamStatus = readAssistantStreamStatus(orderedParts)

  return {
    ...msg,
    content: contentText,
    reasoning: reasoningText || undefined,
    toolInvocations: toolInvocations && toolInvocations.length > 0 ? toolInvocations : undefined,
    attachments,
    hasCompactionMarker: compactionRecord != null,
    compactionRecord,
    ...(skillRefs ? { skillRefs } : {}),
    ...(fileRefs ? { fileRefs } : {}),
    ...(streamStatus ? { streamStatus } : {}),
    ...(includeParts ? { parts: orderedParts } : {})
  }
}
