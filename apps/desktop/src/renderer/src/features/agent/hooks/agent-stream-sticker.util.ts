/**
 * 桌面渲染端流式静默贴纸载荷解析辅助函数。
 * 伙伴发送贴纸属于静默视觉反馈，不进入工具调用时间线卡片，而是在正文流结束后渲染于消息尾部。
 */

export const SILENT_STICKER_TOOL_NAME = 'emoji_send'

export interface QueuedStickerDispatch {
  emojiId: string
}

/** 对外兼容类型别名，供 `AgentScreen` 等流式消费方无缝引用 */
export type PendingEmoji = QueuedStickerDispatch

export function isSilentStickerToolName(toolName: unknown): boolean {
  return toolName === SILENT_STICKER_TOOL_NAME
}

/**
 * 从流式工具入参中安全提取贴纸标识，兼容对象载荷与字符串化 JSON。
 */
export function parseSilentStickerPayload(rawArgs: unknown): QueuedStickerDispatch | null {
  if (rawArgs && typeof rawArgs === 'object') {
    const rawId = (rawArgs as { emoji_id?: unknown }).emoji_id
    if (typeof rawId === 'string' && rawId.trim().length > 0) {
      return { emojiId: rawId.trim() }
    }
    return null
  }

  if (typeof rawArgs === 'string') {
    const text = rawArgs.trim()
    if (!text) return null
    if (text.startsWith('{')) {
      try {
        const decoded = JSON.parse(text) as { emoji_id?: unknown }
        if (typeof decoded?.emoji_id === 'string' && decoded.emoji_id.trim().length > 0) {
          return { emojiId: decoded.emoji_id.trim() }
        }
        return null
      } catch {
        return { emojiId: text }
      }
    }
    return { emojiId: text }
  }

  return null
}

/**
 * 清洗主进程热恢复快照中的贴纸列表。
 */
export function sanitizeSnapshotStickerQueue(rawQueue: unknown): QueuedStickerDispatch[] {
  if (!Array.isArray(rawQueue)) return []
  const cleaned: QueuedStickerDispatch[] = []
  for (const item of rawQueue) {
    if (item && typeof item === 'object') {
      const id = (item as { emojiId?: unknown }).emojiId
      if (typeof id === 'string' && id.trim().length > 0) {
        cleaned.push({ emojiId: id.trim() })
      }
    }
  }
  return cleaned
}
