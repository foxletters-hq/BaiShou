import React from 'react'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { AttachmentManagementView } from '../AttachmentManagementView'
import type {
  DiaryAttachmentFileItem,
  EmojiAttachmentListItem,
  SessionAttachmentGroup
} from '../attachment-management.types'

vi.mock('react-i18next', async (importOriginal) => {
  const actual = await importOriginal<typeof import('react-i18next')>()
  return {
    ...actual,
    useTranslation: () => ({
      t: (_key: string, defaultValue?: string) => defaultValue ?? _key
    })
  }
})

vi.mock('../../Dialog', () => ({
  useDialog: () => ({
    confirm: vi.fn().mockResolvedValue(true),
    prompt: vi.fn().mockResolvedValue('确定')
  })
}))

vi.mock('../../Toast/useToast', () => ({
  useToast: () => ({
    showSuccess: vi.fn(),
    showError: vi.fn()
  })
}))

const makeDiaryItems = (count: number): DiaryAttachmentFileItem[] =>
  Array.from({ length: count }, (_, idx) => ({
    name: `photo-${idx + 1}.png`,
    path: `/vault/attachment/2026-0${(idx % 2) + 1}/photo-${idx + 1}.png`,
    yearMonth: idx % 2 === 0 ? '2026-01' : '2025-11',
    sizeMB: 0.4,
    isOrphan: idx % 3 === 0
  }))

const makeSessionGroups = (count: number): SessionAttachmentGroup[] =>
  Array.from({ length: count }, (_, idx) => ({
    sessionId: `session-${idx + 1}`,
    sessionTitle: `会话 ${idx + 1}`,
    isOrphan: false,
    totalSizeMB: 0.5,
    files: [
      {
        name: `img-${idx + 1}.png`,
        path: `/vault/Attachments/session-${idx + 1}/img-${idx + 1}.png`,
        sizeMB: 0.5
      }
    ]
  }))

const makeEmojiItems = (count: number): EmojiAttachmentListItem[] =>
  Array.from({ length: count }, (_, idx) => ({
    name: `emoji-${idx + 1}.png`,
    path: `/vault/emojis/emoji-${idx + 1}.png`,
    relativePath: `emojis/emoji-${idx + 1}.png`,
    sizeMB: 0.1,
    groupNames: ['默认'],
    isMissing: false
  }))

describe('Desktop AttachmentManagementView filters and top/bottom pagination', () => {
  it('opens year/month/orphan filter menus with aria-selected checkmarks and closes on Escape', async () => {
    render(<AttachmentManagementView attachments={[]} diaryAttachments={makeDiaryItems(4)} />)

    const yearTrigger = screen.getByRole('button', { name: '全部年份' })
    expect(yearTrigger.getAttribute('aria-expanded')).toBe('false')

    fireEvent.click(yearTrigger)
    expect(yearTrigger.getAttribute('aria-expanded')).toBe('true')
    const allYearsOpt = screen.getByRole('option', { name: '全部年份' })
    expect(allYearsOpt.getAttribute('aria-selected')).toBe('true')
    expect(allYearsOpt.querySelector('svg')).toBeTruthy()
    const year2026 = screen.getByRole('option', { name: '2026年' })
    expect(year2026.getAttribute('aria-selected')).toBe('false')

    fireEvent.click(year2026)
    expect(screen.getByRole('button', { name: '2026年' }).getAttribute('aria-expanded')).toBe(
      'false'
    )
    await waitFor(() => expect(screen.queryByRole('listbox')).toBeNull())

    const orphanTrigger = screen.getByRole('button', { name: '全部筛选' })
    fireEvent.click(orphanTrigger)
    expect(orphanTrigger.getAttribute('aria-expanded')).toBe('true')
    expect(screen.getByRole('listbox')).toBeTruthy()

    fireEvent.keyDown(document, { key: 'Escape' })
    expect(orphanTrigger.getAttribute('aria-expanded')).toBe('false')
    await waitFor(() => expect(screen.queryByRole('listbox')).toBeNull())
  })

  it('always renders both top and bottom pagination bars with page buttons even on a single page across all 3 panes', async () => {
    render(
      <AttachmentManagementView
        attachments={makeSessionGroups(3)}
        diaryAttachments={makeDiaryItems(4)}
        emojiAttachments={makeEmojiItems(2)}
      />
    )

    // Diary pane (4 items, 1 page): both top and bottom pagination render page "1" and disabled prev/next arrows
    expect(screen.getAllByRole('button', { name: '1' })).toHaveLength(2)
    const diaryPrevBtns = screen.getAllByRole('button', { name: /上一页|Previous page/i })
    const diaryNextBtns = screen.getAllByRole('button', { name: /下一页|Next page/i })
    expect(diaryPrevBtns).toHaveLength(2)
    expect(diaryNextBtns).toHaveLength(2)
    expect((diaryPrevBtns[0] as HTMLButtonElement).disabled).toBe(true)
    expect((diaryNextBtns[0] as HTMLButtonElement).disabled).toBe(true)

    // Switch to AI Session pane (3 groups, 1 page)
    fireEvent.click(screen.getByText('AI 会话附件'))
    await waitFor(() => {
      expect(screen.getByText('会话 1')).toBeTruthy()
    })
    expect(screen.getAllByRole('button', { name: '1' })).toHaveLength(2)

    // Switch to Emoji pane (2 items, 1 page)
    fireEvent.click(screen.getByText('表情包附件'))
    await waitFor(() => {
      expect(screen.getByText('emoji-1.png')).toBeTruthy()
    })
    expect(screen.getAllByRole('button', { name: '1' })).toHaveLength(2)
  })
})
