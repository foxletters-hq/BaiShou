import React from 'react'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { render, screen } from '@testing-library/react'
import { DashboardStatsCard } from '../DashboardStatsCard'

const here = dirname(fileURLToPath(import.meta.url))

describe('DashboardStatsCard', () => {
  it('renders compact primary diary banner, horizontal 2x2 period strips, and stepped composition bar without vertical empty chasms', () => {
    const { container } = render(
      <DashboardStatsCard
        totalDiaryCount={68}
        totalWeeklyCount={9}
        totalMonthlyCount={6}
        totalQuarterlyCount={2}
        totalYearlyCount={1}
      />
    )

    expect(container.textContent).not.toContain('白守 ·')
    expect(screen.getByText('统计面板')).toBeTruthy()
    expect(screen.getByText('归档 18 篇')).toBeTruthy()
    expect(screen.getByText('68')).toBeTruthy()
    expect(screen.getByText('9')).toBeTruthy()
    expect(screen.getByText('6')).toBeTruthy()
    expect(screen.getByText('2')).toBeTruthy()
    expect(screen.getByText('1')).toBeTruthy()
    expect(screen.getByText('共 86 项')).toBeTruthy()

    expect(container.querySelector('.stats-primary-card')).toBeTruthy()
    expect(container.querySelectorAll('.stats-period-tile')).toHaveLength(4)
    expect(container.querySelectorAll('.stats-composition-segment')).toHaveLength(5)
    expect(container.querySelector('.color-green')).toBeNull()
    expect(container.querySelector('.stats-row.full')).toBeNull()

    const css = readFileSync(join(here, '../DashboardStatsCard.css'), 'utf8')
    const tokensCss = readFileSync(join(here, '../../../theme/css-variables.css'), 'utf8')
    const cardBlock = css.match(/\.dashboard-stats-card\s*\{[^}]*\}/s)?.[0] ?? ''
    expect(cardBlock).toContain('gap: var(--spacing-md-snug)')
    expect(cardBlock).not.toContain('justify-content: space-between')

    const compositionBlock = css.match(/\.stats-composition\s*\{[^}]*\}/s)?.[0] ?? ''
    expect(compositionBlock).toContain('margin-top: auto')

    const periodBlock = css.match(/\.stats-period-tile\s*\{[^}]*\}/s)?.[0] ?? ''
    expect(periodBlock).toContain('align-items: center')
    expect(periodBlock).not.toContain('flex-direction: column')

    const referencedVars = [
      ...new Set([...css.matchAll(/var\((--[a-zA-Z0-9-]+)\)/g)].map((m) => m[1]!))
    ]
    for (const token of referencedVars) {
      expect(tokensCss, `Undefined CSS variable ${token}`).toContain(`${token}:`)
    }
  })

  it('renders gracefully when all counts are zero', () => {
    const { container } = render(
      <DashboardStatsCard
        totalDiaryCount={0}
        totalWeeklyCount={0}
        totalMonthlyCount={0}
        totalQuarterlyCount={0}
        totalYearlyCount={0}
      />
    )

    expect(screen.getByText('归档 0 篇')).toBeTruthy()
    expect(screen.getByText('共 0 项')).toBeTruthy()
    expect(container.querySelectorAll('.stats-composition-segment')).toHaveLength(0)
  })
})
