import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { shouldPreserveThumbnailAlpha } from '../chat-attachment-thumbnail.util'

const here = dirname(fileURLToPath(import.meta.url))
const imageSrc = readFileSync(join(here, '../ChatAttachmentImage.tsx'), 'utf8')
const aiRowSrc = readFileSync(join(here, '../ChatBubbleAiRow.tsx'), 'utf8')
const streamSrc = readFileSync(join(here, '../../StreamingBubble/index.tsx'), 'utf8')
const css = readFileSync(join(here, '../ChatBubble.module.css'), 'utf8')

describe('ChatBubble sticker chrome & alpha preservation', () => {
  it('should load sticker images from the original file instead of the 96px jpeg thumbnail', () => {
    expect(imageSrc).toContain("display === 'sticker'")
    expect(imageSrc).toContain('resolveChatAttachmentSrc')
    expect(imageSrc).toContain('getChatAttachmentFullImage')
    expect(imageSrc.indexOf('resolveChatAttachmentSrc')).toBeLessThan(
      imageSrc.indexOf('getChatAttachmentThumbnail')
    )
    expect(imageSrc).toContain('styles.attStickerImage')
  })

  it('should display stickers with contain fit, transparent background, and larger cap than thumb tile', () => {
    const stickerRule = css.slice(
      css.indexOf('.attStickerImage {'),
      css.indexOf('.attStickerPlaceholder {')
    )
    expect(stickerRule).toContain('object-fit: contain')
    expect(stickerRule).toContain('max-width: min(240px, 100%)')
    expect(stickerRule).toContain('background-color: transparent')
    expect(stickerRule).not.toContain('object-fit: cover')
    expect(css).toContain('.attachmentsWrapAfter')
    expect(css).toContain('.attachmentsWrapStandalone')
    expect(css.slice(css.indexOf('.attImage {'), css.indexOf('.attImagePlaceholder {'))).toContain(
      'background-color: transparent'
    )
  })

  it('should render stickers outside .aiBubbleCard / .bubbleCard and skip empty card on sticker-only replies', () => {
    expect(aiRowSrc).toContain('const hasCardContent =')
    expect(aiRowSrc).toContain('standalone={!hasCardContent}')
    expect(aiRowSrc.lastIndexOf('</div>')).toBeGreaterThan(aiRowSrc.indexOf('display="sticker"'))
    const cardCloseBeforeSticker = aiRowSrc.slice(
      aiRowSrc.indexOf('styles.aiBubbleCard'),
      aiRowSrc.indexOf('display="sticker"')
    )
    expect(cardCloseBeforeSticker).toContain(') : null}')

    expect(streamSrc).toContain('const hasCardContent =')
    expect(streamSrc).toContain('standalone={!hasCardContent}')
    const streamCardBeforeSticker = streamSrc.slice(
      streamSrc.indexOf('styles.bubbleCard'),
      streamSrc.indexOf('display="sticker"')
    )
    expect(streamCardBeforeSticker).toContain(') : null}')
  })

  it('should preserve alpha channel in client thumbnail helper for png, webp, and gif sources', () => {
    expect(shouldPreserveThumbnailAlpha('emojis/cat.png')).toBe(true)
    expect(shouldPreserveThumbnailAlpha('file:///vault/Attachments/emojis/fox.webp')).toBe(true)
    expect(shouldPreserveThumbnailAlpha('data:image/gif;base64,R0lGODlh')).toBe(true)
    expect(shouldPreserveThumbnailAlpha('photos/landscape.jpg')).toBe(false)
  })
})
