import React from 'react'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { fireEvent, render } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'

vi.mock('react-native', () => ({
  View: ({
    children,
    pointerEvents,
    style,
    ...rest
  }: Omit<React.HTMLAttributes<HTMLDivElement>, 'style'> & {
    pointerEvents?: string
    style?: unknown
  }) => {
    const flatStyle = Array.isArray(style)
      ? Object.assign({}, ...style.flat(Infinity).filter(Boolean))
      : (style as React.CSSProperties | undefined)
    return (
      <div data-pointer-events={pointerEvents} style={flatStyle} {...rest}>
        {children}
      </div>
    )
  },
  Image: ({
    source,
    accessibilityLabel
  }: {
    source?: { uri?: string }
    accessibilityLabel?: string
  }) => <img src={source?.uri} alt={accessibilityLabel ?? ''} />,
  Pressable: ({
    children,
    onPress,
    accessibilityRole
  }: {
    children?: React.ReactNode
    onPress?: () => void
    accessibilityRole?: string
  }) => (
    <button
      type="button"
      data-role={accessibilityRole}
      onClick={(event) => {
        event.stopPropagation()
        onPress?.()
      }}
    >
      {children}
    </button>
  ),
  ActivityIndicator: () => <span data-testid="loading-indicator" />,
  Text: ({ children }: { children?: React.ReactNode }) => <span>{children}</span>,
  StyleSheet: {
    create: <T extends Record<string, unknown>>(styles: T): T => styles,
    flatten: (style: unknown) =>
      Array.isArray(style)
        ? Object.assign({}, ...style.flat(Infinity).filter(Boolean))
        : (style ?? {})
  }
}))

vi.mock('lucide-react-native', () => ({
  ImageOff: () => <span data-testid="image-off" />
}))

vi.mock('../../theme', () => ({
  useNativeTheme: () => ({
    colors: {
      primary: '#5ba8f5',
      bgSurfaceHighest: '#f1f5f9',
      borderSubtle: '#e2e8f0',
      textTertiary: '#94a3b8'
    }
  })
}))

import { NativeMarkdownImage } from '../../MarkdownRenderer/NativeMarkdownImage'

const here = dirname(fileURLToPath(import.meta.url))
const diaryCardSrc = readFileSync(join(here, '../DiaryCard.tsx'), 'utf8')
const nativeMarkdownSrc = readFileSync(
  join(here, '../../MarkdownRenderer/MarkdownRenderer.tsx'),
  'utf8'
)
const legacyMarkdownSrc = readFileSync(
  join(here, '../../MarkdownRenderer/LegacyMarkdownRenderer.tsx'),
  'utf8'
)

describe('Native DiaryCard & MarkdownRenderer image preview passthrough', () => {
  it('disables image lightbox capture on Native DiaryCard while keeping inline image loading', () => {
    expect(diaryCardSrc).toContain('enableImagePreview={false}')
    expect(diaryCardSrc).toContain('loadImageUri={loadImageUri}')
    expect(diaryCardSrc).not.toContain('NativeImagePreviewModal')
    expect(diaryCardSrc).not.toContain('onImagePress=')
  })

  it('lays out paragraphs with images as non-overlapping vertical blocks without flex:1 collision', () => {
    expect(legacyMarkdownSrc).toContain('paragraphHasImageDescendant')
    expect(legacyMarkdownSrc).toContain("flexDirection: 'column'")
    expect(legacyMarkdownSrc).toContain('flex: 0')
    expect(legacyMarkdownSrc).not.toContain('_styles.image,')
  })

  it('disables image press handler when enableImagePreview is false while keeping builtin preview enabled by default', () => {
    expect(nativeMarkdownSrc).toContain('enableImagePreview = true')
    expect(nativeMarkdownSrc).toContain('const effectiveImagePress = enableImagePreview')
    expect(nativeMarkdownSrc).toContain('<NativeImagePreviewModal')
    expect(legacyMarkdownSrc).toContain('onPress={currentEnablePreview ? currentPress : undefined}')
  })

  it('lets clicks bubble to outer card without Pressable interception when onPress is omitted', () => {
    const onCardPress = vi.fn()
    const { getByAltText, queryByRole } = render(
      <div onClick={onCardPress}>
        <NativeMarkdownImage
          rawSrc="https://example.com/latte.png"
          syncUri="https://example.com/latte.png"
          alt="拉提"
        />
      </div>
    )

    expect(queryByRole('button')).toBeNull()
    const img = getByAltText('拉提')
    expect(img.parentElement?.getAttribute('data-pointer-events')).toBe('none')

    fireEvent.click(img)
    expect(onCardPress).toHaveBeenCalledTimes(1)
  })

  it('invokes image preview callback when onPress is provided in detail views', () => {
    const onImagePress = vi.fn()
    const { getByRole } = render(
      <NativeMarkdownImage
        rawSrc="attachment/latte.png"
        syncUri="https://example.com/latte.png"
        alt="拉提"
        onPress={onImagePress}
      />
    )

    fireEvent.click(getByRole('button'))
    expect(onImagePress).toHaveBeenCalledWith(
      'attachment/latte.png',
      'https://example.com/latte.png'
    )
  })
})
