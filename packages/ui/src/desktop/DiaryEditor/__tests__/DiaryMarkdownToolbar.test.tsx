import React from 'react'
import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { DiaryMarkdownToolbar, type DiaryMarkdownToolbarProps } from '../DiaryMarkdownToolbar'

vi.mock('react-i18next', async (importOriginal) => {
  const actual = await importOriginal<typeof import('react-i18next')>()
  return {
    ...actual,
    useTranslation: () => ({
      t: (
        _key: string,
        fallback?: string | Record<string, unknown>,
        opts?: Record<string, unknown>
      ) => {
        const text = typeof fallback === 'string' ? fallback : _key
        const params = (typeof fallback === 'object' ? fallback : opts) ?? {}
        return text.replace(/\{\{(\w+)\}\}/g, (_, k: string) => String(params[k] ?? ''))
      }
    })
  }
})

function createBaseProps(
  overrides: Partial<DiaryMarkdownToolbarProps> = {}
): DiaryMarkdownToolbarProps {
  return {
    onInsertText: vi.fn(),
    onToggleLinePrefix: vi.fn(),
    onInsertCodeBlock: vi.fn(),
    onInsertTimestamp: vi.fn(),
    onInsertLink: vi.fn(),
    onInsertTable: vi.fn(),
    onInsertHorizontalRule: vi.fn(),
    onUndo: vi.fn(),
    onRedo: vi.fn(),
    onToggleMark: vi.fn(),
    onPickImages: vi.fn(),
    pickingImages: false,
    ...overrides
  }
}

describe('DiaryMarkdownToolbar', () => {
  it('places 插入图片 right after 插入时间戳 and before 插入标签 without any trailing divider', () => {
    const { container } = render(<DiaryMarkdownToolbar {...createBaseProps()} />)
    const toolbar = container.querySelector('[data-diary-markdown-toolbar]') as HTMLElement
    expect(toolbar).not.toBeNull()

    const timestampBtn = screen.getByRole('button', { name: '插入时间戳' })
    const scrollContainer = timestampBtn.parentElement as HTMLElement
    expect(scrollContainer).not.toBeNull()

    const sequence = Array.from(scrollContainer.children).map((el) => {
      if (el.tagName === 'BUTTON') {
        return el.getAttribute('aria-label')
      }
      if (el.tagName === 'SPAN' && el.getAttribute('aria-hidden') === 'true') {
        return '|'
      }
      return el.tagName
    })

    expect(sequence).toEqual([
      '插入时间戳',
      '插入图片',
      '插入标签',
      '|',
      '撤销',
      '重做',
      '|',
      '一级标题',
      '二级标题',
      '三级标题',
      '|',
      '加粗',
      '斜体',
      '删除线',
      '行内代码',
      '插入链接',
      '|',
      '无序列表',
      '有序列表',
      '待办列表',
      '引用',
      '代码块',
      '插入表格',
      '插入分割线'
    ])
  })

  it('triggers onPickImages when enabled and disables image button while picking or unavailable', () => {
    const onPickImages = vi.fn()
    const { rerender } = render(<DiaryMarkdownToolbar {...createBaseProps({ onPickImages })} />)

    const imageBtn = screen.getByRole('button', { name: '插入图片' }) as HTMLButtonElement
    expect(imageBtn.disabled).toBe(false)
    fireEvent.click(imageBtn)
    expect(onPickImages).toHaveBeenCalledTimes(1)

    rerender(<DiaryMarkdownToolbar {...createBaseProps({ onPickImages, pickingImages: true })} />)
    expect((screen.getByRole('button', { name: '插入图片' }) as HTMLButtonElement).disabled).toBe(
      true
    )

    rerender(<DiaryMarkdownToolbar {...createBaseProps({ onPickImages: undefined })} />)
    expect((screen.getByRole('button', { name: '插入图片' }) as HTMLButtonElement).disabled).toBe(
      true
    )
  })
})
