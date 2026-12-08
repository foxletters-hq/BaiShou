import { isEmojiVaultRelativePath } from '@baishou/shared'

export const COMPANION_STICKER_TOOL_NAME = 'emoji_send'

/**
 * 历史伙伴贴纸在回传给模型时会被还原为轻量 `emoji_send` tool-call/tool-result 文本对，
 * 不走多模态视觉输入；配合 extractMessageText 已统计的贴纸名片段，额外仅需 ~32 tokens 开销。
 */
export const COMPANION_STICKER_REPLAY_OVERHEAD_TOKENS = 32

const MAX_TOOL_CALL_ID_LENGTH = 40
const EMOJI_TOOL_CALL_ID_PREFIX = 'call_emoji_'
const UUID_V4_LIKE_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export interface CompanionStickerReplayMeta {
  emojiId: string
  label: string
}

function readNonEmptyString(value: unknown): string | null {
  if (typeof value !== 'string') return null
  const trimmed = value.trim()
  return trimmed.length > 0 ? trimmed : null
}

function isEmojiPathCandidate(rawPath: unknown): boolean {
  const trimmed = readNonEmptyString(rawPath)
  if (!trimmed) return false
  if (isEmojiVaultRelativePath(trimmed)) return true
  const normalized = trimmed.replace(/\\/g, '/')
  return /^(?:local:\/\/+\/?)?Attachments\/emojis\//i.test(normalized)
}

function extractPathBasename(rawPath: unknown): string | null {
  const trimmed = readNonEmptyString(rawPath)
  if (!trimmed) return null
  const normalized = trimmed.replace(/\\/g, '/').replace(/^local:\/\/+\/?/i, '')
  const segments = normalized.split('/').filter(Boolean)
  return segments.length > 0 ? (segments[segments.length - 1] ?? null) : null
}

/**
 * 判断一条 assistant `image` 分片的 data 是否代表伙伴表情包贴纸。
 * 同时兼容新落盘的 `isCompanionSticker: true` 元数据与存量历史 `local:///emojis/...` / `emojis/...` 路径。
 */
export function isCompanionStickerImageData(data: unknown): boolean {
  if (!data || typeof data !== 'object' || Array.isArray(data)) return false
  const record = data as Record<string, unknown>
  if (record.isCompanionSticker === true) return true
  return isEmojiPathCandidate(record.url) || isEmojiPathCandidate(record.filePath)
}

/**
 * 提取还原 `emoji_send` 历史调用所需的贴纸标识与展示名。
 * 新落盘数据优先复用 `emojiId`，存量历史数据回退取 `name || fileName`。
 */
export function extractCompanionStickerReplayMeta(
  data: unknown
): CompanionStickerReplayMeta | null {
  if (!isCompanionStickerImageData(data)) return null
  const record = data as Record<string, unknown>
  const explicitEmojiId = readNonEmptyString(record.emojiId)
  const displayName = readNonEmptyString(record.name)
  const fileName = readNonEmptyString(record.fileName)
  const pathBasename =
    extractPathBasename(record.filePath) || extractPathBasename(record.url) || 'sticker'

  const emojiId = explicitEmojiId || displayName || fileName || pathBasename
  const label = displayName || explicitEmojiId || fileName || pathBasename
  return { emojiId, label }
}

/**
 * 为还原的伙伴贴纸 `emoji_send` 构造确定性、跨协议合法（长度 <= 40 且仅含 `[a-zA-Z0-9_-]`）的 toolCallId。
 */
export function buildCompanionStickerToolCallId(
  partId: unknown,
  msgId: unknown,
  partIndex: number,
  usedIds: ReadonlySet<string>
): string {
  const rawPartId = readNonEmptyString(partId)
  const rawMsgId = readNonEmptyString(msgId) ?? 'msg'
  const rawSeed = rawPartId ?? `${rawMsgId}_${partIndex}`
  const compact = UUID_V4_LIKE_RE.test(rawSeed)
    ? rawSeed.replace(/-/g, '')
    : rawSeed.replace(/[^a-zA-Z0-9_-]/g, '_')

  const maxBodyLen = MAX_TOOL_CALL_ID_LENGTH - EMOJI_TOOL_CALL_ID_PREFIX.length
  const baseBody = (compact || `p_${partIndex}`).slice(0, maxBodyLen)
  let candidate = `${EMOJI_TOOL_CALL_ID_PREFIX}${baseBody}`
  if (!usedIds.has(candidate)) return candidate

  const suffix = `_${partIndex}`
  const trimmedBody = baseBody.slice(0, Math.max(1, maxBodyLen - suffix.length))
  candidate = `${EMOJI_TOOL_CALL_ID_PREFIX}${trimmedBody}${suffix}`
  let counter = 1
  while (usedIds.has(candidate)) {
    const retrySuffix = `_${partIndex}_${counter++}`
    const retryBody = baseBody.slice(0, Math.max(1, maxBodyLen - retrySuffix.length))
    candidate = `${EMOJI_TOOL_CALL_ID_PREFIX}${retryBody}${retrySuffix}`
  }
  return candidate
}
