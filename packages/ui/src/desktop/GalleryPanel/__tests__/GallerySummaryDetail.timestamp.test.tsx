import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render } from '@testing-library/react'
import { GallerySummaryDetail } from '../GallerySummaryDetail'

vi.mock('react-i18next', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>()
  return {
    ...actual,
    useTranslation: () => ({
      t: (key: string, fallback?: string) => fallback ?? key
    })
  }
})

vi.mock('../../MarkdownRenderer', () => ({
  MarkdownRenderer: ({ content }: { content: string }) => (
    <div data-testid="markdown-renderer">{content}</div>
  )
}))

vi.mock('../../DiaryEditor', () => ({
  CodeMirrorEditor: () => <div data-testid="codemirror-editor" />
}))

const baseProps = {
  language: 'zh',
  isEditing: false,
  editContent: '',
  isSaving: false,
  canInlineEdit: false,
  onEditContentChange: vi.fn(),
  onStartInlineEdit: vi.fn(),
  onSave: vi.fn(),
  onCancel: vi.fn()
}

describe('GallerySummaryDetail timestamp normalization & empty guard (e87544a)', () => {
  afterEach(() => {
    cleanup()
  })

  it('normalizes legacy 58885-year ms*1000 corrupted summary timestamps to a valid year', () => {
    // 模拟旧库毫秒时间戳被 Drizzle timestamp(秒) 再次 ×1000 读出的 58885 年 ISO 字符串
    const corruptedIso = new Date(1_796_000_000_000 * 1000).toISOString()
    const { container } = render(
      <GallerySummaryDetail
        {...baseProps}
        summary={{
          id: 'sum-1',
          type: 'week',
          startDate: '2026-11-23',
          endDate: '2026-11-29',
          content: 'Weekly summary body',
          generatedAt: corruptedIso
        }}
      />
    )

    const timeNode = container.querySelector('.gallery-detail-time')
    expect(timeNode).toBeTruthy()
    expect(timeNode?.textContent).toContain('2026')
    expect(timeNode?.textContent).not.toContain('58885')
  })

  it('omits the timestamp span completely when timestamp is invalid or empty', () => {
    const { container } = render(
      <GallerySummaryDetail
        {...baseProps}
        summary={{
          id: 'sum-2',
          type: 'month',
          startDate: '2026-11-01',
          endDate: '2026-11-30',
          content: 'Monthly summary body',
          generatedAt: 'not-a-date',
          updatedAt: ''
        }}
      />
    )

    expect(container.querySelector('.gallery-detail-time')).toBeNull()
  })
})
