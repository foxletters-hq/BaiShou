import { describe, expect, it } from 'vitest'
import { resolveSummaryTimeDisplay } from '../summary-timestamp.util'

describe('resolveSummaryTimeDisplay', () => {
  it('shows generated when never manually saved', () => {
    expect(
      resolveSummaryTimeDisplay({
        generatedAt: '2026-01-01T10:00:00.000Z',
        updatedAt: null
      })
    ).toEqual({
      kind: 'generated',
      labelKey: 'summary.generated_at',
      at: '2026-01-01T10:00:00.000Z'
    })
  })

  it('shows saved when updatedAt is later than generatedAt', () => {
    expect(
      resolveSummaryTimeDisplay({
        generatedAt: '2026-01-01T10:00:00.000Z',
        updatedAt: '2026-01-02T12:00:00.000Z'
      })
    ).toEqual({
      kind: 'saved',
      labelKey: 'summary.saved_at',
      at: '2026-01-02T12:00:00.000Z'
    })
  })

  it('keeps generated when updatedAt is not meaningfully later', () => {
    expect(
      resolveSummaryTimeDisplay({
        generatedAt: '2026-01-01T10:00:00.000Z',
        updatedAt: '2026-01-01T10:00:00.500Z'
      })?.kind
    ).toBe('generated')
  })

  it('normalizes legacy sqlite millisecond default multiplied by 1000 (year 58885)', () => {
    const baseMs = Date.parse('2026-12-01T04:12:00.000Z')
    const inflatedGeneratedAt = new Date(baseMs * 1000)
    expect(inflatedGeneratedAt.getUTCFullYear()).toBeGreaterThan(50000)

    expect(
      resolveSummaryTimeDisplay({
        generatedAt: inflatedGeneratedAt,
        updatedAt: null
      })
    ).toEqual({
      kind: 'generated',
      labelKey: 'summary.generated_at',
      at: '2026-12-01T04:12:00.000Z'
    })

    expect(
      resolveSummaryTimeDisplay({
        generatedAt: inflatedGeneratedAt,
        updatedAt: '2026-12-01T04:15:00.000Z'
      })
    ).toEqual({
      kind: 'saved',
      labelKey: 'summary.saved_at',
      at: '2026-12-01T04:15:00.000Z'
    })
  })
})
