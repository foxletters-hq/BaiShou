import { describe, it, expect, vi } from 'vitest'
import { deriveLegacyVaultId } from '@baishou/shared'
import { runDiaryEditViaDb, runDiaryReadViaDb, runDiaryWriteViaDb } from '../diary-crud-db.util'
import { runDiaryListViaDb } from '../diary-list-db.util'
import type { ToolContext } from '../agent.tool'

function createContext(overrides: Partial<ToolContext> = {}): ToolContext {
  return {
    sessionId: 's1',
    vaultId: deriveLegacyVaultId('Personal'),
    vaultName: 'Personal',
    ...overrides
  }
}

function mockDiarySearcher(
  overrides: Partial<ToolContext['diarySearcher']> = {}
): NonNullable<ToolContext['diarySearcher']> {
  return {
    searchFTS: vi.fn().mockResolvedValue([]),
    ...overrides
  }
}

describe('diary crud db util', () => {
  it('diary_write 直接传递助手写出的完整正文', async () => {
    const writeEntry = vi.fn().mockResolvedValue({ ok: true as const })
    const context = createContext({
      diarySearcher: mockDiarySearcher({ writeEntry })
    })
    const content = '##### 10:30\n\n#工作\n\n完成了方案'

    await runDiaryWriteViaDb({ date: '2024-03-01', content }, context)

    expect(writeEntry).toHaveBeenCalledWith('2024-03-01', content)
  })

  it('returns diary content from diary_read', async () => {
    const context = createContext({
      diarySearcher: mockDiarySearcher({
        readByDates: vi
          .fn()
          .mockResolvedValue([{ date: '2024-03-01', content: '# Diary\n\nHello' }])
      })
    })

    const result = await runDiaryReadViaDb({ dates: ['2024-03-01'] }, context)

    expect(result).toContain('## 2024-03-01')
    expect(result).toContain('Hello')
  })

  it('allows diary_edit without a prior diary_read', async () => {
    const editEntry = vi.fn().mockResolvedValue({ ok: true as const })
    const context = createContext({
      diarySearcher: mockDiarySearcher({ editEntry })
    })

    const result = await runDiaryEditViaDb({ date: '2024-03-01', content: '追加内容' }, context)

    expect(result).toContain('Successfully appended')
    expect(editEntry).toHaveBeenCalledWith({
      date: '2024-03-01',
      content: '追加内容',
      mode: 'append'
    })
  })

  it('supports diary_edit overwrite without a prior diary_read', async () => {
    const editEntry = vi.fn().mockResolvedValue({ ok: true as const })
    const context = createContext({
      diarySearcher: mockDiarySearcher({ editEntry })
    })

    const result = await runDiaryEditViaDb(
      { date: '2024-03-01', content: '全新内容', mode: 'overwrite' },
      context
    )

    expect(result).toContain('Successfully replaced')
    expect(editEntry).toHaveBeenCalledWith(
      expect.objectContaining({ mode: 'overwrite', content: '全新内容' })
    )
  })

  it('passes optional title in diary_write and diary_edit, and includes title in diary_read/diary_list', async () => {
    const writeEntry = vi.fn().mockResolvedValue({ ok: true as const })
    const editEntry = vi.fn().mockResolvedValue({ ok: true as const })
    const context = createContext({
      diarySearcher: mockDiarySearcher({
        writeEntry,
        editEntry,
        readByDates: vi
          .fn()
          .mockResolvedValue([{ date: '2024-03-01', title: '春雨散步', content: '雨停了' }]),
        listInDateRange: vi.fn().mockResolvedValue([
          { date: '2024-03-01', title: '春雨散步', preview: '雨停了' },
          { date: '2024-03-02', preview: '无标题日记' }
        ])
      })
    })

    await runDiaryWriteViaDb({ date: '2024-03-01', title: '春雨散步', content: '雨停了' }, context)
    expect(writeEntry).toHaveBeenCalledWith('2024-03-01', '雨停了', { title: '春雨散步' })

    await runDiaryEditViaDb(
      { date: '2024-03-01', title: '雨后散步', content: '又出太阳了' },
      context
    )
    expect(editEntry).toHaveBeenCalledWith({
      date: '2024-03-01',
      content: '又出太阳了',
      mode: 'append',
      title: '雨后散步'
    })

    const readOut = await runDiaryReadViaDb({ dates: ['2024-03-01'] }, context)
    expect(readOut).toContain('## 2024-03-01 — 春雨散步')

    const listOut = await runDiaryListViaDb(
      { start_date: '2024-03-01', end_date: '2024-03-02' },
      context
    )
    expect(listOut).toContain('- **2024-03-01** [春雨散步]: 雨停了')
    expect(listOut).toContain('- **2024-03-02**: 无标题日记')
  })
})
