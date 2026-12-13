import i18n from 'i18next'
import {
  assistantRowToEmojiPrefs,
  matchStickerCandidate,
  normalizeEmojiToolConfig,
  resolveAssistantEmojiConfig,
  resolveAttachmentImageSrc,
  type EmojiItem
} from '@baishou/shared'
import type { QueuedStickerDispatch } from '../hooks/agent-stream-sticker.util'

/**
 * 在当前伙伴可用贴纸池中解析流式待渲染贴纸条目
 */
export function resolvePendingEmoji(
  query: string,
  stickers: readonly EmojiItem[] | undefined
): EmojiItem | undefined {
  return matchStickerCandidate(query, stickers)
}

export function buildLiveStickerAttachments(
  queuedStickers: readonly QueuedStickerDispatch[] | undefined,
  emojiConfig: unknown,
  currentAssistant: any
) {
  if (!queuedStickers || queuedStickers.length === 0) return []
  const normalizedToolCfg = normalizeEmojiToolConfig(emojiConfig as any)
  const activeStickerState = resolveAssistantEmojiConfig(
    normalizedToolCfg,
    currentAssistant ? assistantRowToEmojiPrefs(currentAssistant) : undefined
  )
  if (activeStickerState.emojis.length === 0) return []

  const attachments: Array<{
    id: string
    fileName: string
    filePath: string
    isImage: true
    isPdf: false
  }> = []
  for (const queued of queuedStickers) {
    const matched = resolvePendingEmoji(queued.emojiId, activeStickerState.emojis)
    if (!matched) continue
    const normalizedRel = matched.relativePath.replace(/\\/g, '/')
    attachments.push({
      id: matched.id,
      fileName: matched.name || matched.id,
      filePath: resolveAttachmentImageSrc(`local:///${normalizedRel}`),
      isImage: true,
      isPdf: false
    })
  }
  return attachments
}

export function buildContextDialogStateFromInvoke(params: {
  sessionId: string
  bubbleMessage: any
  sourceMsg: any
  result: any
}) {
  const { sessionId, bubbleMessage, sourceMsg, result } = params
  const vm = result?.viewModel
  const flatEntries = (vm?.flatEntries ?? []).map((entry: any, i: number) => {
    if (entry.kind === 'round-header') {
      return { kind: 'round-header' as const, roundIndex: entry.roundIndex }
    }
    if (entry.kind === 'compression-summary') {
      return {
        kind: 'compression-summary' as const,
        summaryText: entry.summaryText ?? result?.compressedContent ?? '',
        reasoningText: entry.reasoningText ?? result?.viewModel?.compressionReasoning ?? ''
      }
    }
    if (entry.kind === 'system-prompt') {
      return {
        kind: 'system-prompt' as const,
        item: {
          id: `ctx-sys-${sourceMsg.id}`,
          sessionId,
          role: 'system',
          content: entry.item?.content ?? result?.systemPrompt,
          label: i18n.t(
            'auto.apps.desktop.src.renderer.src.features.agent.components.AgentMessageList.L142',
            '系统提示词'
          ),
          timestamp: sourceMsg.createdAt || new Date()
        }
      }
    }
    return {
      kind: 'message' as const,
      roundIndex: entry.roundIndex,
      item: {
        id: `ctx-${sourceMsg.id}-${i}`,
        sessionId,
        role: entry.item?.role ?? 'user',
        content: entry.item?.content,
        label: entry.item?.label,
        attachments: entry.item?.attachments,
        timestamp: sourceMsg.createdAt || new Date()
      }
    }
  })

  return {
    isOpen: true,
    sessionId,
    sourceMessageId: sourceMsg.id,
    message: {
      ...bubbleMessage,
      inputTokens: sourceMsg.inputTokens ?? bubbleMessage.inputTokens,
      outputTokens: sourceMsg.outputTokens ?? bubbleMessage.outputTokens,
      cacheReadInputTokens: sourceMsg.cacheReadInputTokens ?? bubbleMessage.cacheReadInputTokens,
      cacheWriteInputTokens: sourceMsg.cacheWriteInputTokens ?? bubbleMessage.cacheWriteInputTokens,
      costMicros: sourceMsg.costMicros ?? bubbleMessage.costMicros
    },
    flatEntries,
    meta: {
      nextRequest: vm?.nextRequest,
      roundUsage: vm?.roundUsage,
      activeRoundIndex: vm?.activeRoundIndex
    },
    systemPrompt: result?.systemPrompt,
    compressedContent: result?.compressedContent
  }
}
