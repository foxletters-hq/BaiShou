import React from 'react'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

vi.mock('react-native', () => {
  const ReactMod = require('react') as typeof import('react')
  return {
    Platform: {
      OS: 'android',
      select: <T,>(spec: { android?: T; ios?: T; default?: T }) => spec.android ?? spec.default
    },
    StyleSheet: {
      create: <T extends Record<string, unknown>>(styles: T): T => styles
    },
    ScrollView: ({ children }: { children?: React.ReactNode }) =>
      ReactMod.createElement('div', { 'data-testid': 'toolbar-scroll' }, children),
    Text: ({ children }: { children?: React.ReactNode }) =>
      ReactMod.createElement('span', null, children),
    TouchableOpacity: ({
      children,
      onPress,
      style
    }: {
      children?: React.ReactNode
      onPress?: () => void
      style?: unknown
    }) =>
      ReactMod.createElement(
        'button',
        {
          type: 'button',
          onClick: onPress,
          'data-style': JSON.stringify(style)
        },
        children
      )
  }
})

vi.mock('lucide-react-native', () => {
  const Icon = () => null
  return {
    BookOpen: Icon,
    Globe: Icon,
    LayoutGrid: Icon,
    Paperclip: Icon,
    Volume2: Icon,
    Zap: Icon
  }
})

vi.mock('../../icons/LucideIcon', () => ({
  LucideIcon: () => null
}))

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, fallback?: string) => {
      const dict: Record<string, string> = {
        'agent.chat.web_search_on': '联网搜索：开',
        'agent.chat.web_search_off': '联网搜索：关',
        'settings.web_search_mode_off': '关闭搜索',
        'settings.web_search_mode_tool': '外部工具搜索'
      }
      return dict[key] ?? fallback ?? key
    }
  })
}))

import { InputBarToolbar } from '../InputBarToolbar'

const MOCK_COLORS = {
  primary: '#5BA8F5',
  bgSurface: '#FFFFFF',
  colorOutlineVariant: '#E5E7EB',
  textOnPrimary: '#FFFFFF',
  textSecondary: '#6B7280'
}

describe('InputBarToolbar web search chip copy and active visual state', () => {
  afterEach(() => {
    cleanup()
  })

  it('renders unambiguous off copy when searchMode is false and calls toggle handler on click', () => {
    const onToggleSearchMode = vi.fn()
    render(
      <InputBarToolbar
        colors={MOCK_COLORS}
        onUploadAttachment={vi.fn()}
        onShortcutPress={vi.fn()}
        searchMode={false}
        onToggleSearchMode={onToggleSearchMode}
        ttsMode="manual"
      />
    )

    const offBtn = screen.getByRole('button', { name: '联网搜索：关' })
    expect(offBtn).toBeTruthy()
    expect(screen.queryByText('关闭搜索')).toBeNull()
    expect(offBtn.getAttribute('data-style')).toContain(MOCK_COLORS.bgSurface)

    fireEvent.click(offBtn)
    expect(onToggleSearchMode).toHaveBeenCalledTimes(1)
  })

  it('renders unambiguous on copy with primary highlight when searchMode is true', () => {
    render(
      <InputBarToolbar
        colors={MOCK_COLORS}
        onUploadAttachment={vi.fn()}
        onShortcutPress={vi.fn()}
        searchMode={true}
        onToggleSearchMode={vi.fn()}
        ttsMode="manual"
      />
    )

    const onBtn = screen.getByRole('button', { name: '联网搜索：开' })
    expect(onBtn).toBeTruthy()
    expect(screen.queryByText('外部工具搜索')).toBeNull()
    expect(onBtn.getAttribute('data-style')).toContain(MOCK_COLORS.primary)
  })
})
