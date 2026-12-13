import {
  mapAttachmentsFromParts,
  normalizePartData,
  resolveAttachmentAbsolutePath,
  unwrapMessageMetadataForDisplay
} from '@baishou/shared'
import type { AgentMessagePart } from '@baishou/store'
import { parseCompactionMarkerData, type CompactionMarkerData } from '@baishou/ai'
import {
  normalizeUnknownFileCiteRefs,
  normalizeUnknownSkillCiteRefs
} from './map-session-cite.util'
import { resolveMobileAttachmentFilePath } from './mobile-attachment-ui.util'

function textFromNormalizedPartData(normalized: Record<string, unknown>): string {
  const display =
    typeof normalized.displayText === 'string' && normalized.displayText.trim()
      ? normalized.displayText
      : null
  if (display) return unwrapMessageMetadataForDisplay(display)
  if (typeof normalized.text === 'string') {
    return unwrapMessageMetadataForDisplay(normalized.text)
  }
  if (typeof normalized.content === 'string') {
    return unwrapMessageMetadataForDisplay(normalized.content)
  }
  return ''
}

/** local://（桌面）或裸路径 → React Native Image 可用的 file:// */
function toMobileAttachmentFilePath(
  filePath?: string,
  storageRoot?: string,
  attachmentsBasePath?: string
): string {
  if (storageRoot) {
    return resolveMobileAttachmentFilePath(filePath, storageRoot, attachmentsBasePath)
  }
  if (!filePath) return ''
  if (
    filePath.startsWith('file://') ||
    filePath.startsWith('content://') ||
    filePath.startsWith('data:')
  ) {
    return filePath
  }
  const abs = resolveAttachmentAbsolutePath(filePath)
  if (!abs) return filePath
  return abs.startsWith('/') ? `file://${abs}` : `file:///${abs}`
}

function stripBinaryFromPart(part: {
  type: string
  id?: string
  data?: Record<string, unknown> | string
}) {
  const partType = String(part.type ?? '').toLowerCase()
  if (
    (partType !== 'attachment' && partType !== 'image') ||
    typeof part.data !== 'object' ||
    !part.data
  ) {
    return part
  }
  const att = part.data as Record<string, unknown>
  if (!('data' in att)) return part
  const { data: _bin, ...rest } = att
  return { ...part, data: rest }
}

/** 将 DB 消息（含 parts）映射为 Agent UI 消息（对齐 desktop agent-message.ipc） */
export function mapSessionMessageFromDb(
  msg: {
    id: string
    role: string
    orderIndex?: number
    createdAt?: string | Date
    parts?: Array<{ type: string; id?: string; data?: Record<string, unknown> | string }>
    inputTokens?: number
    outputTokens?: number
    cacheReadInputTokens?: number
    cacheWriteInputTokens?: number
    costMicros?: number
  },
  options?: { storageRoot?: string; attachmentsBasePath?: string }
) {
  const parts = msg.parts || []
  const normalTexts: string[] = []
  const reasoningTexts: string[] = []
  const toolInvocations: Array<{
    state: 'result' | 'call'
    toolCallId: string
    toolName: string
    args: Record<string, unknown>
    result: unknown
  }> = []
  let compactionPart: (typeof parts)[number] | undefined
  let citesResolved = false
  let skillRefs: ReturnType<typeof normalizeUnknownSkillCiteRefs> | undefined
  let fileRefs: ReturnType<typeof normalizeUnknownFileCiteRefs> | undefined
  let hasAttachmentPart = false
  const strippedParts = parts.length > 0 ? new Array<(typeof parts)[number]>(parts.length) : null

  for (let i = 0; i < parts.length; i += 1) {
    const part = parts[i]!
    const partType = part.type
    if (strippedParts) {
      strippedParts[i] = stripBinaryFromPart(part)
    }

    if (partType === 'text') {
      const normalized = normalizePartData(part.data)
      if (!citesResolved) {
        const nextSkills = normalizeUnknownSkillCiteRefs(normalized.skillRefs)
        const nextFiles = normalizeUnknownFileCiteRefs(normalized.fileRefs)
        if (nextSkills.length || nextFiles.length) {
          citesResolved = true
          skillRefs = nextSkills.length ? nextSkills : undefined
          fileRefs = nextFiles.length ? nextFiles : undefined
        }
      }
      const text = textFromNormalizedPartData(normalized)
      if (normalized.isReasoning) {
        reasoningTexts.push(text)
      } else {
        normalTexts.push(text)
      }
      continue
    }

    if (partType === 'tool') {
      const data = normalizePartData(part.data)
      const toolName = String(data.name ?? data.toolName ?? '')
      if (toolName !== 'emoji_send') {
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

    if (partType === 'compaction' && !compactionPart) {
      compactionPart = part
      continue
    }

    const lowerType = String(partType ?? '').toLowerCase()
    if (lowerType === 'attachment' || lowerType === 'image' || lowerType === 'file') {
      hasAttachmentPart = true
    }
  }

  const content = normalTexts.join('\n')
  const reasoning = reasoningTexts.length > 0 ? reasoningTexts.join('\n') || undefined : undefined

  const attachments = hasAttachmentPart
    ? mapAttachmentsFromParts(parts)?.map((att) => ({
        ...att,
        filePath: toMobileAttachmentFilePath(
          att.filePath,
          options?.storageRoot,
          options?.attachmentsBasePath
        )
      }))
    : undefined

  const compactionRecord: CompactionMarkerData | null = compactionPart
    ? parseCompactionMarkerData(compactionPart.data)
    : null

  return {
    id: msg.id,
    role: msg.role as 'user' | 'assistant' | 'system',
    content,
    reasoning,
    timestamp: new Date(msg.createdAt ?? Date.now()),
    orderIndex: msg.orderIndex,
    toolInvocations: toolInvocations.length > 0 ? toolInvocations : undefined,
    attachments,
    inputTokens: msg.inputTokens,
    outputTokens: msg.outputTokens,
    cacheReadInputTokens: msg.cacheReadInputTokens,
    cacheWriteInputTokens: msg.cacheWriteInputTokens,
    costMicros: msg.costMicros,
    compactionRecord,
    parts: strippedParts ? (strippedParts as AgentMessagePart[]) : undefined,
    ...(skillRefs ? { skillRefs } : {}),
    ...(fileRefs ? { fileRefs } : {})
  }
}
