import { describe, expect, it, vi } from 'vitest'
import { hydrateTruncatedDiaryEntries } from '../utils/diary-card-meta.util'
import { mergeHydratedDiaryEntries } from '../utils/diary-page-session.util'
import type { DiaryEntry } from '../DiaryCard'

describe('Diary search preview hydration fallback', () => {
  it('hydrates and backfills preview when legacy FTS snippet strips to empty after tag removal', async () => {
    const collapsedLegacySnippet = '#阅读摘录#雨夜书房读书笔记-适合按天气与心情筛选测试'
    const baseEntries: DiaryEntry[] = [
      {
        id: 42,
        date: new Date('2026-11-29T00:00:00'),
        content: '',
        tags: ['阅读摘录'],
        preview: collapsedLegacySnippet,
        hasMedia: false
      }
    ]

    const findByDate = vi.fn(async () => ({
      content: '#阅读摘录\n# 雨夜书房读书笔记\n- 适合按天气与心情筛选测试',
      mediaPaths: []
    }))

    const hydratedMap = await hydrateTruncatedDiaryEntries(baseEntries, 'vault-scope-1', findByDate)
    expect(findByDate).toHaveBeenCalledWith('2026-11-29')
    expect(hydratedMap[42]?.content).toContain('雨夜书房读书笔记')

    const merged = mergeHydratedDiaryEntries(baseEntries, hydratedMap)
    expect(merged[0]?.content).toContain('雨夜书房读书笔记')
    expect(merged[0]?.preview).toContain('# 雨夜书房读书笔记')
  })
})
