import React from 'react'
import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { DiaryShortcutsModal } from '../DiaryShortcutsModal'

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

describe('DiaryShortcutsModal', () => {
  it('renders segmented category tabs, defaults to 常用操作 (4), and switches categories cleanly', () => {
    const onClose = vi.fn()
    render(<DiaryShortcutsModal isOpen onClose={onClose} />)

    expect(screen.getByText('编辑器快捷键')).toBeTruthy()
    expect(screen.getByRole('button', { name: '常用操作 (4)' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Markdown 格式 (8)' })).toBeTruthy()
    expect(screen.getByRole('button', { name: '排版与交互 (3)' })).toBeTruthy()

    // Default tab: 常用操作 (4)
    expect(screen.getByText('原地保存')).toBeTruthy()
    expect(screen.getByText('撤销')).toBeTruthy()
    expect(screen.getByText('重做')).toBeTruthy()
    expect(screen.getByText('查找 / 替换')).toBeTruthy()
    expect(screen.queryByText('加粗')).toBeNull()

    // Switch to Markdown 格式 (8)
    fireEvent.click(screen.getByRole('button', { name: 'Markdown 格式 (8)' }))
    expect(screen.getByText('插入当前时间戳 (##### HH:mm)')).toBeTruthy()
    expect(screen.getByText('加粗')).toBeTruthy()
    expect(screen.getByText('插入表格')).toBeTruthy()
    expect(screen.queryByText('原地保存')).toBeNull()

    // Switch to 排版与交互 (3)
    fireEvent.click(screen.getByRole('button', { name: '排版与交互 (3)' }))
    expect(screen.getByText('列表 / 引用自动续行（空行再按退出）')).toBeTruthy()
    expect(screen.getByText('增加 / 减少缩进')).toBeTruthy()
    expect(screen.getByText('打开文内链接')).toBeTruthy()
  })

  it('closes and navigates to #/settings/diary-editor when clicking 前往自定义快捷键', () => {
    const onClose = vi.fn()
    window.location.hash = '#/diary'

    render(<DiaryShortcutsModal isOpen onClose={onClose} />)

    fireEvent.click(screen.getByRole('button', { name: '前往自定义快捷键' }))
    expect(onClose).toHaveBeenCalledTimes(1)
    expect(window.location.hash).toBe('#/settings/diary-editor')
  })
})
