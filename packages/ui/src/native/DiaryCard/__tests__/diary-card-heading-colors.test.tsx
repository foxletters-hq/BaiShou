import React from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render } from '@testing-library/react'

const capturedMarkdownStyles: Array<Record<string, Record<string, unknown>>> = []

vi.mock('react-native', () => ({
  View: ({ children }: { children?: React.ReactNode }) => <div>{children}</div>,
  Text: ({ children }: { children?: React.ReactNode }) => <span>{children}</span>,
  Modal: ({ children }: { children?: React.ReactNode }) => <div>{children}</div>,
  Pressable: ({ children }: { children?: React.ReactNode }) => (
    <button type="button">{children}</button>
  ),
  TouchableOpacity: ({ children }: { children?: React.ReactNode }) => (
    <button type="button">{children}</button>
  ),
  Image: () => <img alt="" />,
  ActivityIndicator: () => <span />,
  Linking: { openURL: vi.fn() },
  PanResponder: { create: () => ({ panHandlers: {} }) },
  Platform: { OS: 'ios', select: <T,>(opts: { ios?: T; default?: T }) => opts.ios ?? opts.default },
  Share: { share: vi.fn() },
  StyleSheet: {
    create: <T extends Record<string, unknown>>(styles: T): T => styles
  }
}))

vi.mock('react-native-gesture-handler', () => ({
  TouchableOpacity: ({ children }: { children?: React.ReactNode }) => (
    <button type="button">{children}</button>
  )
}))

vi.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, right: 0, bottom: 0, left: 0 })
}))

vi.mock('react-native-svg', () => ({
  __esModule: true,
  default: ({ children }: { children?: React.ReactNode }) => <div>{children}</div>,
  Defs: ({ children }: { children?: React.ReactNode }) => <div>{children}</div>,
  LinearGradient: ({ children }: { children?: React.ReactNode }) => <div>{children}</div>,
  Rect: () => <div />,
  Stop: () => <div />
}))

vi.mock('react-i18next', async (importOriginal) => {
  const actual = await importOriginal<typeof import('react-i18next')>()
  return {
    ...actual,
    useTranslation: () => ({
      t: (_key: string, fallback?: string) => fallback ?? _key
    })
  }
})

vi.mock('react-native-markdown-display', () => {
  const FakeMarkdown = ({
    children,
    style
  }: {
    children?: string
    style?: Record<string, Record<string, unknown>>
  }) => {
    if (style) {
      capturedMarkdownStyles.push(style)
    }
    return <div data-testid="rn-markdown-mock">{children}</div>
  }
  return {
    default: FakeMarkdown,
    MarkdownIt: () => ({})
  }
})

vi.mock('lucide-react-native', () => ({
  Check: () => <span />,
  Copy: () => <span />,
  Download: () => <span />,
  Heart: () => <span />,
  Image: () => <span />,
  ImageOff: () => <span />,
  Paperclip: () => <span />,
  RotateCcw: () => <span />,
  RotateCw: () => <span />,
  Share2: () => <span />,
  X: () => <span />,
  ZoomIn: () => <span />,
  ZoomOut: () => <span />
}))

const mockThemeColors = {
  primary: '#5ba8f5',
  primaryMuted: '#dbeafe',
  primaryHover: '#3b82f6',
  primaryPressed: '#2563eb',
  textPrimary: '#1e293b',
  textSecondary: '#64748b',
  textTertiary: '#94a3b8',
  textOnPrimary: '#ffffff',
  bgApp: '#ffffff',
  bgSurface: '#ffffff',
  bgSurfaceElevated: '#f8fafc',
  bgSurfaceHigh: '#f1f5f9',
  borderSubtle: '#e2e8f0',
  borderControl: '#cbd5e1',
  error: '#ef4444'
}

vi.mock('../../theme', () => ({
  useNativeTheme: () => ({
    colors: mockThemeColors
  })
}))

import { DiaryCard } from '../DiaryCard'
import { MarkdownRenderer } from '../../MarkdownRenderer/MarkdownRenderer'
import { areDiaryCardPropsEqual } from '../diary-card-cache.util'
import {
  areDiaryHeadingColorsEqual,
  formatDiaryHeadingColorsKey
} from '../../../shared/diary-heading-colors.util'

afterEach(() => {
  capturedMarkdownStyles.length = 0
  cleanup()
})

describe('Native DiaryCard & MarkdownRenderer heading colors', () => {
  it('maps custom headingColors (h1–h6) onto Markdown styles and falls back to theme defaults when unset', () => {
    const { rerender } = render(
      <MarkdownRenderer
        content={'###### 05:10\n\n### Afternoon note'}
        variant="preview"
        enableImagePreview={false}
        headingColors={{ h6: '#d97706', h3: '#0f766e' }}
      />
    )

    expect(capturedMarkdownStyles).toHaveLength(1)
    expect(capturedMarkdownStyles[0]!.heading6.color).toBe('#d97706')
    expect(capturedMarkdownStyles[0]!.heading3.color).toBe('#0f766e')
    expect(capturedMarkdownStyles[0]!.heading1.color).toBe(mockThemeColors.textPrimary)
    expect(capturedMarkdownStyles[0]!.heading5.color).toBe(mockThemeColors.textPrimary)

    // Updating headingColors immediately updates styles without restart
    rerender(
      <MarkdownRenderer
        content={'###### 05:10\n\n### Afternoon note'}
        variant="preview"
        enableImagePreview={false}
        headingColors={{ h6: '#9333ea' }}
      />
    )
    expect(capturedMarkdownStyles[1]!.heading6.color).toBe('#9333ea')
    expect(capturedMarkdownStyles[1]!.heading3.color).toBe(mockThemeColors.textPrimary)

    // Clearing headingColors restores default preview heading6 (colors.primary) and default variant (colors.textSecondary)
    rerender(
      <MarkdownRenderer
        content={'###### 05:10'}
        variant="preview"
        enableImagePreview={false}
        headingColors={{}}
      />
    )
    expect(capturedMarkdownStyles[2]!.heading6.color).toBe(mockThemeColors.primary)

    rerender(
      <MarkdownRenderer content={'###### 05:10'} variant="default" enableImagePreview={false} />
    )
    expect(capturedMarkdownStyles[3]!.heading6.color).toBe(mockThemeColors.textSecondary)
  })

  it('re-renders memoized DiaryCard when headingColors changes and stays equal when values match', () => {
    const noop = () => {}
    const baseProps = {
      id: 1,
      contentSnippet: '###### 05:10\nhello',
      tags: ['life'],
      createdAt: new Date(2026, 10, 13, 5, 10, 0),
      onClick: noop,
      onEdit: noop,
      onDelete: noop
    }

    expect(
      areDiaryCardPropsEqual(
        { ...baseProps, headingColors: { h6: '#d97706' } },
        { ...baseProps, headingColors: { h6: '#d97706' } }
      )
    ).toBe(true)

    expect(
      areDiaryCardPropsEqual(
        { ...baseProps, headingColors: undefined },
        { ...baseProps, headingColors: { h6: '#d97706' } }
      )
    ).toBe(false)

    expect(
      areDiaryCardPropsEqual(
        { ...baseProps, headingColors: { h6: '#d97706' } },
        { ...baseProps, headingColors: {} }
      )
    ).toBe(false)

    expect(areDiaryHeadingColorsEqual(undefined, {})).toBe(true)
    expect(formatDiaryHeadingColorsKey({ h6: '#d97706' })).not.toBe(
      formatDiaryHeadingColorsKey({ h6: '#2563eb' })
    )
  })

  it('forwards headingColors from native DiaryCard into preview MarkdownRenderer immediately on change', () => {
    const { rerender } = render(
      <DiaryCard
        id={42}
        contentSnippet={'###### 05:10\n\nMorning check-in'}
        tags={[]}
        createdAt={new Date(2026, 10, 13, 5, 10, 0)}
        headingColors={{ h6: '#d97706' }}
      />
    )
    expect(capturedMarkdownStyles).toHaveLength(1)
    expect(capturedMarkdownStyles[0]!.heading6.color).toBe('#d97706')

    rerender(
      <DiaryCard
        id={42}
        contentSnippet={'###### 05:10\n\nMorning check-in'}
        tags={[]}
        createdAt={new Date(2026, 10, 13, 5, 10, 0)}
        headingColors={{ h6: '#0d9488' }}
      />
    )
    expect(capturedMarkdownStyles).toHaveLength(2)
    expect(capturedMarkdownStyles[1]!.heading6.color).toBe('#0d9488')
  })
})
