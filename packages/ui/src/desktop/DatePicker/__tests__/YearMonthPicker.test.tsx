import React from 'react'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { render, screen, fireEvent } from '@testing-library/react'
import { YearMonthPicker } from '../YearMonthPicker'

const MONTHS = [
  '1月',
  '2月',
  '3月',
  '4月',
  '5月',
  '6月',
  '7月',
  '8月',
  '9月',
  '10月',
  '11月',
  '12月'
]

vi.mock('react-i18next', async (importOriginal) => {
  const actual = await importOriginal<typeof import('react-i18next')>()
  return {
    ...actual,
    useTranslation: () => ({
      t: (key: string, fallback?: string | Record<string, unknown>) => {
        if (key === 'common.months') return MONTHS
        return typeof fallback === 'string' ? fallback : key
      }
    })
  }
})

describe('Desktop YearMonthPicker current-year alignment (Item #4b)', () => {
  afterEach(() => {
    vi.useRealTimers()
  })

  it('defaults viewYear to current year when selectedMonth is null and emits current year on month click', () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-11-13T08:00:00.000Z'))

    const handleChange = vi.fn()
    render(<YearMonthPicker selectedMonth={null} onChange={handleChange} />)

    fireEvent.click(screen.getByText('全部日期'))

    const currentYearBtn = screen.getByRole('button', { name: '2026' })
    expect(currentYearBtn.getAttribute('data-active')).toBe('true')

    fireEvent.click(screen.getByRole('button', { name: '11月' }))
    expect(handleChange).toHaveBeenCalledTimes(1)
    const picked = handleChange.mock.calls[0]![0] as Date
    expect(picked.getFullYear()).toBe(2026)
    expect(picked.getMonth()).toBe(10)
    expect(picked.getDate()).toBe(1)
  })

  it('resets viewYear back to current year when reopened with selectedMonth === null after browsing an older year', () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-11-13T08:00:00.000Z'))

    const handleChange = vi.fn()
    render(<YearMonthPicker selectedMonth={null} onChange={handleChange} />)

    // First open: browse older year 2021 without selecting a month, then click "查看全部"
    fireEvent.click(screen.getByText('全部日期'))
    const year2021Btn = screen.getByRole('button', { name: '2021' })
    fireEvent.click(year2021Btn)
    expect(year2021Btn.getAttribute('data-active')).toBe('true')

    fireEvent.click(screen.getByRole('button', { name: '查看全部' }))
    expect(handleChange).toHaveBeenLastCalledWith(null)

    // Reopen while selectedMonth is still null ("查看全部"): must align to 2026, NOT stay on 2021!
    fireEvent.click(screen.getByText('全部日期'))
    expect(screen.getByRole('button', { name: '2026' }).getAttribute('data-active')).toBe('true')
    expect(screen.getByRole('button', { name: '2021' }).getAttribute('data-active')).toBe('false')

    fireEvent.click(screen.getByRole('button', { name: '11月' }))
    const picked = handleChange.mock.calls[1]![0] as Date
    expect(picked.getFullYear()).toBe(2026)
    expect(picked.getMonth()).toBe(10)
  })

  it('right-aligns quick action buttons in YearMonthPicker footer', () => {
    const css = readFileSync(resolve(__dirname, '../YearMonthPicker.module.css'), 'utf8')
    const footerBlock = css.match(/\.footer\s*\{[^}]*\}/)?.[0] ?? ''
    expect(footerBlock).toContain('justify-content: flex-end')
  })
})
