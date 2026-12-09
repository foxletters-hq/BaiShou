import React from 'react'
import { act, fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import type { PromptShortcut } from '@baishou/shared'
import { InputBar } from '../InputBar'

// 归入 jsdom-isolated，避免 @baishou/shared 的 i18n 资源污染共享 jsdom worker
vi.mock('react-i18next', async (importOriginal) => {
  const actual = await importOriginal<typeof import('react-i18next')>()
  return {
    ...actual,
    useTranslation: () => ({
      t: (_key: string, fallback?: string) => fallback ?? _key
    })
  }
})

const SAMPLE_SHORTCUTS: PromptShortcut[] = [
  {
    id: 'skill-daily-review',
    icon: '',
    name: '每日复盘',
    command: 'daily-review',
    description: '复盘今日收获与待改进点',
    content: '请帮我复盘今天的关键事件与下一步计划'
  }
]

function typeSlashQueryInEditor(editor: HTMLElement, text: string) {
  editor.focus()
  editor.textContent = text
  const textNode = editor.firstChild as Text
  const range = document.createRange()
  range.setStart(textNode, text.length)
  range.collapse(true)
  const sel = window.getSelection()
  sel?.removeAllRanges()
  sel?.addRange(range)
  fireEvent.input(editor)
}

describe('Desktop InputBar Skill slash picker keyboard & click behavior', () => {
  it('selects the highlighted skill on Enter without sending the message, and sends only on a subsequent Enter', async () => {
    const onSend = vi.fn(() => true)
    render(<InputBar isLoading={false} onSend={onSend} shortcuts={SAMPLE_SHORTCUTS} />)

    const editor = screen.getByRole('textbox')
    typeSlashQueryInEditor(editor, '/daily')

    expect(screen.getByRole('listbox')).toBeInTheDocument()
    expect(screen.getByRole('option', { name: /daily-review/i })).toBeInTheDocument()

    // 第一次回车：只选择 Skill，插入 chip 并关闭弹窗，不得发送消息
    fireEvent.keyDown(editor, { key: 'Enter' })

    expect(onSend).not.toHaveBeenCalled()
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument()
    const chip = editor.querySelector('[data-skill-chip]')
    expect(chip).not.toBeNull()
    expect(chip?.getAttribute('data-skill-command')).toBe('daily-review')

    // 第二次回车：弹窗已关闭，此时才真正发送消息并携带该 Skill
    await act(async () => {
      fireEvent.keyDown(editor, { key: 'Enter' })
      await Promise.resolve()
    })

    expect(onSend).toHaveBeenCalledTimes(1)
    expect(onSend.mock.calls[0]?.[3]?.skillRefs).toEqual([
      { command: 'daily-review', content: '请帮我复盘今天的关键事件与下一步计划' }
    ])
  })

  it('inserts the clicked skill chip without immediately sending the message', () => {
    const onSend = vi.fn(() => true)
    render(<InputBar isLoading={false} onSend={onSend} shortcuts={SAMPLE_SHORTCUTS} />)

    const editor = screen.getByRole('textbox')
    typeSlashQueryInEditor(editor, '/daily')

    fireEvent.click(screen.getByRole('option', { name: /daily-review/i }))

    expect(onSend).not.toHaveBeenCalled()
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument()
    expect(editor.querySelector('[data-skill-chip]')?.getAttribute('data-skill-command')).toBe(
      'daily-review'
    )
  })

  it('does not select skill or send while IME composition is active on Enter', () => {
    const onSend = vi.fn(() => true)
    render(<InputBar isLoading={false} onSend={onSend} shortcuts={SAMPLE_SHORTCUTS} />)

    const editor = screen.getByRole('textbox')
    typeSlashQueryInEditor(editor, '/daily')
    expect(screen.getByRole('listbox')).toBeInTheDocument()

    fireEvent.keyDown(editor, { key: 'Enter', keyCode: 229 })

    expect(onSend).not.toHaveBeenCalled()
    expect(screen.getByRole('listbox')).toBeInTheDocument()
    expect(editor.querySelector('[data-skill-chip]')).toBeNull()
  })
})
