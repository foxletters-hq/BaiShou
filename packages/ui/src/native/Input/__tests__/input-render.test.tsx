import React from 'react'
import { cleanup, render } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

const capturedHeroInputProps: Array<Record<string, unknown>> = []

vi.mock('heroui-native', () => ({
  Input: React.forwardRef((props: Record<string, unknown>, _ref) => {
    capturedHeroInputProps.push(props)
    return <input data-testid="hero-input" />
  }),
  TextField: ({ children }: { children?: React.ReactNode }) => <div>{children}</div>,
  Label: ({ children }: { children?: React.ReactNode }) => <label>{children}</label>,
  Description: ({ children }: { children?: React.ReactNode }) => <span>{children}</span>,
  FieldError: ({ children }: { children?: React.ReactNode }) => <span>{children}</span>,
  cn: (...parts: Array<string | boolean | undefined>) => parts.filter(Boolean).join(' ')
}))

vi.mock('react-native', () => ({
  View: ({ children }: { children?: React.ReactNode }) => <div>{children}</div>,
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

vi.mock('../../theme', () => ({
  useNativeTheme: () => ({
    colors: {
      bgSurface: '#ffffff',
      bgSurfaceHigh: '#f5f5f5',
      borderControl: '#d0d0d0',
      textPrimary: '#111111',
      textSecondary: '#666666',
      textTertiary: '#999999',
      primary: '#5BA8F5',
      error: '#EF4444'
    }
  })
}))

vi.mock('../../KeyboardAwareScrollView/keyboard-aware-scroll.context', () => ({
  useKeyboardAwareScroll: () => null
}))

import { Input } from '../Input'

describe('Native Input Android underline guard', () => {
  afterEach(() => {
    capturedHeroInputProps.length = 0
    cleanup()
  })

  it('defaults underlineColorAndroid to transparent so Android OEM EditText does not draw a dark bottom bar', () => {
    render(<Input bare multiline placeholder="输入消息..." />)
    expect(capturedHeroInputProps).toHaveLength(1)
    expect(capturedHeroInputProps[0]?.underlineColorAndroid).toBe('transparent')
  })

  it('preserves explicit underlineColorAndroid overrides from callers', () => {
    render(<Input underlineColorAndroid="#ff0000" />)
    expect(capturedHeroInputProps).toHaveLength(1)
    expect(capturedHeroInputProps[0]?.underlineColorAndroid).toBe('#ff0000')
  })
})
