import { describe, expect, it, vi } from 'vitest'
import { shadowConnectionManager, ShadowIndexRepository } from '@baishou/database'
import {
  buildSharedContextText,
  computeLookbackCutoffDate,
  computeSharedMemoryCopyPreview
} from '../summary-context'

describe('computeLookbackCutoffDate', () => {
  it('anchors lookback to the reference date, not wall-clock now', () => {
    const periodStart = new Date(2025, 2, 3) // 2025-03-03
    const cutoff = computeLookbackCutoffDate(3, periodStart)
    expect(cutoff.getFullYear()).toBe(2024)
    expect(cutoff.getMonth()).toBe(11) // December
    expect(cutoff.getDate()).toBe(1)
  })

  it('does not overflow into the next month on 31st month-end reference dates', () => {
    const mar31 = new Date(2026, 2, 31) // 2026-03-31 -> 1 month back must be 2026-02-01
    const febCutoff = computeLookbackCutoffDate(1, mar31)
    expect(febCutoff.getFullYear()).toBe(2026)
    expect(febCutoff.getMonth()).toBe(1)
    expect(febCutoff.getDate()).toBe(1)

    const may31 = new Date(2026, 4, 31) // 2026-05-31 -> 1 month back must be 2026-04-01
    const aprCutoff = computeLookbackCutoffDate(1, may31)
    expect(aprCutoff.getFullYear()).toBe(2026)
    expect(aprCutoff.getMonth()).toBe(3)
    expect(aprCutoff.getDate()).toBe(1)
  })
})

describe('computeSharedMemoryCopyPreview', () => {
  it('excludes memories on/after untilExclusive (generation inject window)', () => {
    const periodStart = new Date(2025, 2, 3) // week starting 2025-03-03
    const preview = computeSharedMemoryCopyPreview(
      [
        {
          type: 'weekly',
          startDate: new Date(2025, 1, 24),
          endDate: new Date(2025, 2, 2),
          content: 'before'
        },
        {
          type: 'weekly',
          startDate: periodStart,
          endDate: new Date(2025, 2, 9),
          content: 'same-period'
        },
        {
          type: 'monthly',
          startDate: new Date(2026, 5, 1),
          endDate: new Date(2026, 5, 30),
          content: 'future-leak'
        }
      ],
      [],
      6,
      { referenceDate: periodStart, untilExclusive: periodStart }
    )

    expect(preview.weekly).toBe(1)
    expect(preview.monthly).toBe(0)
    expect(preview.total).toBe(1)
  })

  it('keeps monthly summaries visible when only the latest quarterly summary exists', () => {
    const now = new Date()
    const monthStart = new Date(now.getFullYear(), now.getMonth(), 1)

    const preview = computeSharedMemoryCopyPreview(
      [
        {
          type: 'quarterly',
          startDate: monthStart,
          endDate: now
        },
        {
          type: 'monthly',
          startDate: monthStart,
          endDate: now
        }
      ],
      [],
      6
    )

    expect(preview.quarterly).toBe(1)
    expect(preview.monthly).toBe(1)
    expect(preview.total).toBe(2)
    expect(preview.estimatedChars).toBeGreaterThan(0)
    expect(preview.estimatedTokens).toBeGreaterThan(0)
  })

  it('hides monthly summaries covered by older quarterly summaries', () => {
    const q1Start = new Date(2026, 0, 1)
    const q1End = new Date(2026, 2, 31)
    const q2Start = new Date(2026, 3, 1)
    const q2End = new Date(2026, 5, 30)
    const marchMonthlyStart = new Date(2026, 2, 1)

    const preview = computeSharedMemoryCopyPreview(
      [
        {
          type: 'quarterly',
          startDate: q1Start,
          endDate: q1End
        },
        {
          type: 'quarterly',
          startDate: q2Start,
          endDate: q2End
        },
        {
          type: 'monthly',
          startDate: marchMonthlyStart,
          endDate: q1End
        }
      ],
      [],
      12
    )

    expect(preview.quarterly).toBe(2)
    expect(preview.monthly).toBe(0)
    expect(preview.total).toBe(2)
    expect(preview.estimatedChars).toBeGreaterThan(0)
    expect(preview.estimatedTokens).toBeGreaterThan(0)
  })

  it('includes user copy prefix in size estimate', () => {
    const now = new Date()
    const monthStart = new Date(now.getFullYear(), now.getMonth(), 1)

    const withoutPrefix = computeSharedMemoryCopyPreview(
      [
        {
          type: 'monthly',
          startDate: monthStart,
          endDate: now,
          content: 'hello memory'
        }
      ],
      [],
      6,
      { locale: 'zh' }
    )

    const withPrefix = computeSharedMemoryCopyPreview(
      [
        {
          type: 'monthly',
          startDate: monthStart,
          endDate: now,
          content: 'hello memory'
        }
      ],
      [],
      6,
      { locale: 'zh', userCopyPrefix: 'Hi, AI!' }
    )

    expect(withPrefix.estimatedChars).toBeGreaterThan(withoutPrefix.estimatedChars)
    expect(withPrefix.estimatedTokens).toBeGreaterThan(withoutPrefix.estimatedTokens)
  })
})

describe('buildSharedContextText', () => {
  it('starts with the user prefix and localized subtitle without brand copy', async () => {
    const now = new Date()
    const monthStart = new Date(now.getFullYear(), now.getMonth(), 1)

    const text = await buildSharedContextText(
      [{ type: 'monthly', startDate: monthStart, endDate: now, content: 'hello memory' }],
      6,
      'zh',
      { diaries: [], userCopyPrefix: '这是我们的回忆' }
    )

    expect(text.startsWith('这是我们的回忆\n\n包含最近 6 个月')).toBe(true)
    expect(text).not.toContain('白守')
    expect(text).toContain('## [月总结]')
    expect(text).toContain('hello memory')
  })

  it('preserves diaries in a missing week instead of creating a memory black hole', async () => {
    const refDate = new Date(2026, 2, 20) // 2026-03-20
    const summaries = [
      // Week 11 exists (2026-03-09 ~ 2026-03-15), while Week 10 (2026-03-02 ~ 2026-03-08) is missing
      {
        type: 'weekly',
        startDate: '2026-03-09',
        endDate: '2026-03-15',
        content: 'week-11-summary'
      }
    ]
    const diaries = [
      { date: '2026-03-05', rawContent: 'missing-week-diary' },
      { date: '2026-03-09', rawContent: 'covered-week-start' },
      { date: '2026-03-12', rawContent: 'covered-week-mid' },
      { date: '2026-03-15', rawContent: 'covered-week-end' },
      { date: '2026-03-18', rawContent: 'after-week-diary' }
    ]

    const preview = computeSharedMemoryCopyPreview(summaries, diaries, 3, {
      referenceDate: refDate
    })
    expect(preview.weekly).toBe(1)
    expect(preview.diary).toBe(2)

    const text = await buildSharedContextText(summaries, 3, 'zh', {
      diaries,
      referenceDate: refDate
    })
    expect(text).toContain('missing-week-diary')
    expect(text).toContain('after-week-diary')
    expect(text).not.toContain('covered-week-start')
    expect(text).not.toContain('covered-week-mid')
    expect(text).not.toContain('covered-week-end')
  })

  it('folds quarterly, monthly and weekly summaries covered by non-latest full-year summaries', async () => {
    const refDate = new Date(2026, 5, 15) // 2026-06-15 -> latest completed year is 2025
    const summaries = [
      { type: 'yearly', startDate: '2024-01-01', endDate: '2024-12-31', content: 'year-2024' },
      { type: 'quarterly', startDate: '2024-01-01', endDate: '2024-03-31', content: 'q1-2024' },
      { type: 'monthly', startDate: '2024-02-01', endDate: '2024-02-29', content: 'm2-2024' },
      { type: 'weekly', startDate: '2024-02-05', endDate: '2024-02-11', content: 'w6-2024' },
      { type: 'yearly', startDate: '2025-01-01', endDate: '2025-12-31', content: 'year-2025' },
      { type: 'quarterly', startDate: '2025-10-01', endDate: '2025-12-31', content: 'q4-2025' }
    ]

    const preview = computeSharedMemoryCopyPreview(summaries, [], 30, {
      referenceDate: refDate
    })
    expect(preview.yearly).toBe(2)
    expect(preview.quarterly).toBe(1) // 2024 Q1 folded; 2025 Q4 kept
    expect(preview.monthly).toBe(0)
    expect(preview.weekly).toBe(0)

    const text = await buildSharedContextText(summaries, 30, 'zh', {
      diaries: [],
      referenceDate: refDate
    })
    expect(text).toContain('year-2024')
    expect(text).toContain('year-2025')
    expect(text).toContain('q4-2025')
    expect(text).not.toContain('q1-2024')
    expect(text).not.toContain('m2-2024')
    expect(text).not.toContain('w6-2024')
  })

  it('keeps an already-valid vaultId as-is in buildSharedContextText instead of double-deriving it', async () => {
    const validVaultId = 'vlt_1234567890abcdef'
    const getDbSpy = vi.spyOn(shadowConnectionManager, 'getDb').mockReturnValue({} as never)
    let observedVaultId = ''
    const listSpy = vi
      .spyOn(ShadowIndexRepository.prototype, 'listContentSinceDate')
      .mockImplementation(async function (this: ShadowIndexRepository) {
        observedVaultId = this.vaultId
        return [{ date: '2026-03-10', rawContent: 'vault-id-diary' }]
      })

    try {
      const text = await buildSharedContextText([], 3, 'zh', {
        vaultName: validVaultId,
        referenceDate: new Date(2026, 2, 15)
      })
      expect(observedVaultId).toBe(validVaultId)
      expect(text).toContain('vault-id-diary')
    } finally {
      listSpy.mockRestore()
      getDbSpy.mockRestore()
    }
  })
})
