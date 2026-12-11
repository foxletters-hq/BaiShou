import { act, renderHook } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import type { PromptShortcut } from '@baishou/shared'
import { useInputBarShortcuts } from '../useInputBarShortcuts'

vi.mock('react-i18next', async (importOriginal) => {
  const actual = await importOriginal<typeof import('react-i18next')>()
  return {
    ...actual,
    useTranslation: () => ({
      t: (_key: string, fallback?: string) => fallback ?? _key
    })
  }
})

describe('useInputBarShortcuts keyboard selection override', () => {
  it('delegates Enter selection to custom onApply callback so mobile inserts a skill chip instead of raw prompt text', () => {
    const shortcut: PromptShortcut = {
      id: 'skill-1',
      icon: '',
      name: '每日复盘',
      command: 'review',
      content: '请帮我总结今天的收获与改进点'
    }
    const setText = vi.fn()
    const onApply = vi.fn()

    const { result } = renderHook(
      ({ text }: { text: string }) => useInputBarShortcuts(text, setText, [shortcut]),
      { initialProps: { text: '/' } }
    )

    act(() => {
      result.current.handleTextChangeForShortcuts('', '/')
    })
    expect(result.current.shortcutModeActive).toBe(true)

    let handled = false
    act(() => {
      handled = result.current.tryHandleShortcutKey('Enter', false, onApply)
    })

    expect(handled).toBe(true)
    expect(onApply).toHaveBeenCalledTimes(1)
    expect(onApply).toHaveBeenCalledWith(shortcut)
    expect(setText).not.toHaveBeenCalled()
  })
})
