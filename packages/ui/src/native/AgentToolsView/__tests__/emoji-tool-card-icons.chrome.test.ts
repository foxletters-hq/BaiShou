import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { computeStickerGridTileWidth } from '../sticker-grid-width.util'

const here = dirname(fileURLToPath(import.meta.url))

describe('EmojiToolCard icon and full-width 3-column grid chrome', () => {
  it('should not import vector icon fonts', () => {
    const src = readFileSync(join(here, '../EmojiToolCard.tsx'), 'utf8')
    expect(src).not.toContain('@expo/vector-icons')
    expect(src).not.toContain('MaterialIcons')
    expect(src).toContain("from 'lucide-react-native'")
  })

  it('fills full modal width across 3 columns without right-side padding shrink', () => {
    const src = readFileSync(join(here, '../EmojiToolCard.tsx'), 'utf8')
    expect(src).not.toContain('paddingRight:')
    expect(src).toContain('computeStickerGridTileWidth')
    expect(computeStickerGridTileWidth(350, 10)).toBe(110)
    expect(computeStickerGridTileWidth(0, 10)).toBeUndefined()
  })
})
