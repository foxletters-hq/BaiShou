import { matchStickerCandidate, type EmojiItem } from '@baishou/shared'

export function resolvePendingEmoji(
  query: string,
  stickers: readonly EmojiItem[] | undefined
): EmojiItem | undefined {
  return matchStickerCandidate(query, stickers)
}
