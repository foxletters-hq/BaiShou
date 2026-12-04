import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it, vi } from 'vitest'

vi.mock('react-native', () => ({
  StyleSheet: {
    flatten: (style: unknown): Record<string, unknown> | undefined => {
      if (!style) return undefined
      if (Array.isArray(style)) {
        return Object.assign({}, ...style.filter(Boolean))
      }
      return style as Record<string, unknown>
    }
  }
}))

import { lightColors } from '../../../theme/light'
import { mobileControlTokens, mobileTypography, sharedTokens } from '../../../theme/tokens'
import {
  DEFAULT_TEXTAREA_HEIGHT,
  NO_SHADOW_INPUT_STYLE,
  getHeroInputFieldStyle,
  resolveTextAreaHeightStyle
} from '../input-field.styles'

describe('native Input field styles', () => {
  it('should stretch the default field to full width, clamp single-line height, and vertically center text on Android', () => {
    const style = getHeroInputFieldStyle(lightColors)
    expect(style.width).toBe('100%')
    expect(style.height).toBe(mobileControlTokens.height)
    expect(style.minHeight).toBe(mobileControlTokens.height)
    expect(style.maxHeight).toBe(mobileControlTokens.height)
    expect(style.paddingVertical).toBe(0)
    expect(style.textAlignVertical).toBe('center')
    expect(style.includeFontPadding).toBe(false)
    expect(style.borderRadius).toBe(sharedTokens.radius.md)
    expect(style.fontSize).toBe(mobileTypography.body.fontSize)
  })

  it('should omit full width on compact fields while keeping Android single-line centering', () => {
    const compact = getHeroInputFieldStyle(lightColors, { compact: true })
    expect(compact.width).toBeUndefined()
    expect(compact.height).toBeUndefined()
    expect(compact.minHeight).toBeUndefined()
    expect(compact.maxHeight).toBeUndefined()
    expect(compact.paddingVertical).toBe(0)
    expect(compact.textAlignVertical).toBe('center')
    expect(compact.includeFontPadding).toBe(false)
  })

  it('should not clamp maxHeight on multiline fields and should apply vertical padding', () => {
    const multiline = getHeroInputFieldStyle(lightColors, { multiline: true })
    expect(multiline.height).toBeUndefined()
    expect(multiline.minHeight).toBeUndefined()
    expect(multiline.maxHeight).toBeUndefined()
    expect(multiline.paddingVertical).toBe(sharedTokens.spacing.smPlus)
  })

  it('should resolve textarea height cleanly without HeroUI h-32 colliding with caller minHeight', () => {
    expect(resolveTextAreaHeightStyle(undefined)).toEqual({ height: DEFAULT_TEXTAREA_HEIGHT })
    expect(resolveTextAreaHeightStyle({ minHeight: 160, lineHeight: 20 })).toEqual({ height: 160 })
    expect(resolveTextAreaHeightStyle({ height: 180 })).toBeUndefined()
    expect(resolveTextAreaHeightStyle({ minHeight: 88, maxHeight: 160 })).toBeUndefined()

    const inputSrc = readFileSync(resolve(__dirname, '../Input.tsx'), 'utf8')
    expect(inputSrc).not.toContain('<HeroTextArea')
    expect(inputSrc).toContain('resolveTextAreaHeightStyle(style)')
    expect(inputSrc).toContain("'min-h-10 py-0'")
  })

  it('should explicitly strip HeroUI default input shadow across iOS and Android', () => {
    const style = getHeroInputFieldStyle(lightColors)
    expect(style.elevation).toBe(0)
    expect(style.shadowOpacity).toBe(0)
    expect(style.shadowRadius).toBe(0)
    expect(style.shadowColor).toBe('transparent')
    expect(style.boxShadow).toBe('none')
    expect(NO_SHADOW_INPUT_STYLE.elevation).toBe(0)
    expect(NO_SHADOW_INPUT_STYLE.boxShadow).toBe('none')

    const inputSrc = readFileSync(resolve(__dirname, '../Input.tsx'), 'utf8')
    expect(inputSrc).toContain('shadow-none ios:shadow-none android:shadow-none')
    expect(inputSrc).toContain('...NO_SHADOW_INPUT_STYLE')
  })
})
