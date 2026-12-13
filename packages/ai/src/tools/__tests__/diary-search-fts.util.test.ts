import { describe, expect, it, vi } from 'vitest'
import type { ToolContext, ToolDiarySearcher } from '../agent.tool.types'
import { runDiarySearchViaFts } from '../diary-search-fts.util'

function createToolContext(diarySearcher: ToolDiarySearcher): ToolContext {
  return {
    sessionId: 'sess-1',
    vaultId: 'vlt_test',
    vaultName: 'TestVault',
    diarySearcher
  }
}

describe('runDiarySearchViaFts', () => {
  it('executes a single pushed-down OR + relevance FTS query with date bounds', async () => {
    const searchFTS = vi.fn().mockResolvedValue([
      {
        date: '2026-11-12',
        contentSnippet: '今天去了西湖骑行，顺便买了咖啡豆',
        tags: '骑行,咖啡',
        rankScore: -4.2
      },
      {
        date: '2026-11-05',
        contentSnippet: '手冲咖啡记录',
        tags: '咖啡',
        rankScore: -1.8
      }
    ])

    const output = await runDiarySearchViaFts(
      {
        query: '西湖 咖啡',
        start_date: '2026-11-01',
        end_date: '2026-11-30',
        limit: 10
      },
      createToolContext({ searchFTS })
    )

    expect(searchFTS).toHaveBeenCalledTimes(1)
    expect(searchFTS).toHaveBeenCalledWith('西湖 咖啡', 10, {
      startDate: '2026-11-01',
      endDate: '2026-11-30',
      operator: 'OR',
      sortBy: 'relevance'
    })
    expect(output).toContain('Found 2 diary entries')
    expect(output.indexOf('## 2026-11-12')).toBeLessThan(output.indexOf('## 2026-11-05'))
  })

  it('still applies defensive post-filtering when a legacy searcher ignores date options', async () => {
    const searchFTS = vi.fn().mockResolvedValue([
      { date: '2026-10-20T00:00:00.000Z', contentSnippet: '十月日记', tags: '', rankScore: -5 },
      { date: '2026-11-10T00:00:00.000Z', contentSnippet: '十一月日记', tags: '', rankScore: -2 }
    ])

    const output = await runDiarySearchViaFts(
      {
        query: '日记',
        start_date: '2026-11-01',
        end_date: '2026-11-30',
        limit: 5
      },
      createToolContext({ searchFTS })
    )

    expect(output).toContain('Found 1 diary entries')
    expect(output).toContain('## 2026-11-10')
    expect(output).not.toContain('## 2026-10-20')
  })
})
