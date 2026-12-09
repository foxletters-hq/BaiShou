import type { SessionRepository } from '@baishou/database'
import { matchStickerCandidate, stripStickerFileExtension, type EmojiItem } from '@baishou/shared'

type PersistedToolInvocation = {
  callId?: string
  name?: string
  arguments?: unknown
}

export interface PersistedStickerImagePart {
  id: string
  messageId: string
  sessionId: string
  type: 'image'
  data: Record<string, unknown>
}

/** 计算新 assistant 消息应挂载的父级 orderIndex（重发/编辑时优先锚定用户消息） */
export async function resolveAssistantParentOrderIndex(
  sessionRepo: SessionRepository,
  sessionId: string,
  options: { skipUserMessageRecording?: boolean; userMessageId?: string }
): Promise<number> {
  if (options.userMessageId && typeof sessionRepo.getMessageById === 'function') {
    const userMsg = await sessionRepo.getMessageById(options.userMessageId)
    if (userMsg && typeof userMsg.orderIndex === 'number') {
      return userMsg.orderIndex
    }
  }

  const history = await sessionRepo.getMessagesBySession(sessionId, 1)
  return history.length > 0 && history[0] ? history[0].orderIndex : 0
}

/** 按贴纸 ID 或展示名检索匹配的贴纸项 */
export function findEmojiById(query: string, emojis: EmojiItem[]): EmojiItem | undefined {
  return matchStickerCandidate(query, emojis)
}

/** 从工具调用载荷中提取目标贴纸标识 */
export function parseEmojiIdFromArgs(rawArguments: unknown): string | null {
  if (typeof rawArguments === 'string') {
    const trimmed = rawArguments.trim()
    if (!trimmed) return null
    try {
      const decoded = JSON.parse(trimmed) as Record<string, unknown>
      return typeof decoded?.emoji_id === 'string' && decoded.emoji_id.length > 0
        ? decoded.emoji_id
        : null
    } catch {
      return trimmed
    }
  }

  if (rawArguments && typeof rawArguments === 'object') {
    const candidate = (rawArguments as Record<string, unknown>).emoji_id
    return typeof candidate === 'string' && candidate.length > 0 ? candidate : null
  }

  return null
}

function createRandomPartUuid(): string {
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (token) => {
    const rand = (Math.random() * 16) | 0
    const nibble = token === 'x' ? rand : (rand & 0x3) | 0x8
    return nibble.toString(16)
  })
}

/** 将会话轮次内的 `emoji_send` 调用转换为助手消息关联的贴纸图片分片 */
export function buildEmojiImagePartsFromToolCalls(
  toolCalls: readonly PersistedToolInvocation[],
  assistantMsgId: string,
  sessionId: string,
  userConfig?: Record<string, unknown>
): PersistedStickerImagePart[] {
  const stickerConfig = userConfig?.['emojiConfig'] as { emojis?: EmojiItem[] } | undefined
  const catalog = stickerConfig?.emojis
  if (!Array.isArray(catalog) || catalog.length === 0) return []

  const imageParts: PersistedStickerImagePart[] = []
  for (const call of toolCalls) {
    if (call?.name !== 'emoji_send') continue
    const requestedKey = parseEmojiIdFromArgs(call.arguments)
    if (!requestedKey) continue

    const sticker = matchStickerCandidate(requestedKey, catalog)
    if (!sticker) continue

    const normalizedRel = sticker.relativePath.replace(/\\/g, '/')
    const basename = normalizedRel.split('/').pop() || 'sticker'
    const normalizedEmojiId = stripStickerFileExtension(sticker.id) || sticker.id
    imageParts.push({
      id: createRandomPartUuid(),
      messageId: assistantMsgId,
      sessionId,
      type: 'image',
      data: {
        type: 'image',
        filePath: sticker.relativePath,
        url: `local:///${normalizedRel}`,
        isImage: true,
        isCompanionSticker: true,
        emojiId: normalizedEmojiId,
        fileName: basename,
        name: sticker.name || basename
      }
    })
  }

  return imageParts
}
