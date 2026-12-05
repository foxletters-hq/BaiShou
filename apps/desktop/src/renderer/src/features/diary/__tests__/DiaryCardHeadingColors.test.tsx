import React from 'react'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, render } from '@testing-library/react'
import { DialogProvider } from '@baishou/ui/desktop/Dialog/index'
import { publishDiaryHeadingColors } from '@baishou/ui/desktop/DiaryEditor/diary-editor-heading-colors'

vi.mock('@baishou/ui', async () => {
  const [
    { MarkdownRenderer },
    { MoodEmoji },
    { WeatherEmoji },
    { PageSizeSelector },
    { Pagination }
  ] = await Promise.all([
    import('@baishou/ui/desktop/MarkdownRenderer/index'),
    import('@baishou/ui/desktop/MoodIcon/index'),
    import('@baishou/ui/desktop/WeatherIcon/index'),
    import('@baishou/ui/desktop/PageSizeSelector/index'),
    import('@baishou/ui/desktop/Pagination/index')
  ])
  return {
    MarkdownRenderer,
    MoodEmoji,
    WeatherEmoji,
    PageSizeSelector,
    Pagination
  }
})

import { DiaryCard, type DiaryEntry } from '../DiaryCard'
import { DiaryGrid } from '../components/DiaryGrid'

const here = dirname(fileURLToPath(import.meta.url))
const diaryCardCss = readFileSync(join(here, '../DiaryCard.css'), 'utf8')
const mockT = (_key: string, fallback?: string) => fallback ?? _key

const sampleEntry: DiaryEntry = {
  id: 20261113,
  date: new Date(2026, 10, 13),
  content: '###### 05:10\n\nMorning check-in\n\n##### 08:35\n\nCoffee break',
  preview: '###### 05:10\n\nMorning check-in\n\n##### 08:35\n\nCoffee break',
  tags: []
}

beforeEach(() => {
  window.localStorage.clear()
})

afterEach(() => {
  cleanup()
})

describe('Desktop DiaryCard & DiaryGrid heading color sync', () => {
  it('injects --diary-h1-color..--diary-h6-color on .diary-card from headingColors prop and updates immediately', () => {
    const { container, rerender } = render(
      <DialogProvider>
        <DiaryCard
          entry={sampleEntry}
          headingColors={{ h6: '#d97706', h5: '#0d9488' }}
          onClick={vi.fn()}
          onEdit={vi.fn()}
          onDelete={vi.fn()}
          t={mockT}
        />
      </DialogProvider>
    )

    const card = container.querySelector('.diary-card') as HTMLElement | null
    expect(card).not.toBeNull()
    expect(card!.style.getPropertyValue('--diary-h6-color')).toBe('#d97706')
    expect(card!.style.getPropertyValue('--diary-h5-color')).toBe('#0d9488')
    expect(card!.querySelector('.diary-card-content-text h6')?.textContent).toBe('05:10')
    expect(card!.querySelector('.diary-card-content-text h5')?.textContent).toBe('08:35')

    // Updating headingColors re-renders memoized DiaryCard immediately
    rerender(
      <DialogProvider>
        <DiaryCard
          entry={sampleEntry}
          headingColors={{ h6: '#9333ea' }}
          onClick={vi.fn()}
          onEdit={vi.fn()}
          onDelete={vi.fn()}
          t={mockT}
        />
      </DialogProvider>
    )
    expect(card!.style.getPropertyValue('--diary-h6-color')).toBe('#9333ea')
    expect(card!.style.getPropertyValue('--diary-h5-color')).toBe('')

    // Resetting removes custom variables cleanly
    rerender(
      <DialogProvider>
        <DiaryCard
          entry={sampleEntry}
          headingColors={{}}
          onClick={vi.fn()}
          onEdit={vi.fn()}
          onDelete={vi.fn()}
          t={mockT}
        />
      </DialogProvider>
    )
    expect(card!.style.getPropertyValue('--diary-h6-color')).toBe('')
  })

  it('reacts immediately without restart when headingColors are published via settings bridge event', () => {
    const { container } = render(
      <DialogProvider>
        <DiaryCard
          entry={sampleEntry}
          onClick={vi.fn()}
          onEdit={vi.fn()}
          onDelete={vi.fn()}
          t={mockT}
        />
      </DialogProvider>
    )

    const card = container.querySelector('.diary-card') as HTMLElement
    expect(card.style.getPropertyValue('--diary-h6-color')).toBe('')

    act(() => {
      publishDiaryHeadingColors({ h6: '#d97706', h3: '#2563eb' })
    })
    expect(card.style.getPropertyValue('--diary-h6-color')).toBe('#d97706')
    expect(card.style.getPropertyValue('--diary-h3-color')).toBe('#2563eb')

    act(() => {
      publishDiaryHeadingColors({})
    })
    expect(card.style.getPropertyValue('--diary-h6-color')).toBe('')
    expect(card.style.getPropertyValue('--diary-h3-color')).toBe('')
  })

  it('forwards headingColors from DiaryGrid down to DiaryCard', () => {
    const { container } = render(
      <DialogProvider>
        <DiaryGrid
          entries={[sampleEntry]}
          totalCount={1}
          currentPage={1}
          pageSize={20}
          selectedMonth={null}
          loading={false}
          attachmentBasePath=""
          headingColors={{ h6: '#c2410c' }}
          onGoToEditor={vi.fn()}
          onDeleteEntry={vi.fn()}
          onPageChange={vi.fn()}
          onPageSizeChange={vi.fn()}
          onViewAll={vi.fn()}
        />
      </DialogProvider>
    )

    const card = container.querySelector('.diary-card') as HTMLElement | null
    expect(card).not.toBeNull()
    expect(card!.style.getPropertyValue('--diary-h6-color')).toBe('#c2410c')
  })

  it('wires --diary-h1-color..--diary-h6-color in DiaryCard.css with original default fallbacks', () => {
    expect(diaryCardCss).toMatch(
      /\.diary-card-content-text h1\s*\{[^}]*var\(--diary-h1-color,\s*var\(--text-primary\)\)/
    )
    expect(diaryCardCss).toMatch(
      /\.diary-card-content-text h2\s*\{[^}]*var\(--diary-h2-color,\s*var\(--text-primary\)\)/
    )
    expect(diaryCardCss).toMatch(
      /\.diary-card-content-text h3\s*\{[^}]*var\(--diary-h3-color,\s*var\(--text-primary\)\)/
    )
    expect(diaryCardCss).toMatch(
      /\.diary-card-content-text h4\s*\{[^}]*var\(--diary-h4-color,\s*var\(--text-primary\)\)/
    )
    expect(diaryCardCss).toMatch(
      /\.diary-card-content-text h5\s*\{[^}]*var\(--diary-h5-color,\s*var\(--color-primary\)\)/
    )
    expect(diaryCardCss).toMatch(
      /\.diary-card-content-text h6\s*\{[^}]*var\(--diary-h6-color,\s*var\(--color-primary\)\)/
    )
  })
})
