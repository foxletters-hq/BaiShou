import React from 'react'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { describe, expect, it, vi } from 'vitest'
import { DiaryStatusBar } from '../components/DiaryStatusBar'
import { DiaryAppBar } from '../components/DiaryAppBar'
import { DiaryGrid } from '../components/DiaryGrid'
import { DiaryTimelineList } from '../components/DiaryTimelineList'
import { DiaryCard, type DiaryEntry } from '../DiaryCard'

vi.mock('@baishou/ui', () => ({
  Input: ({
    inputClassName,
    fieldSize: _fieldSize,
    ...rest
  }: React.InputHTMLAttributes<HTMLInputElement> & {
    inputClassName?: string
    fieldSize?: string
  }) => <input className={inputClassName} {...rest} />,
  YearMonthPicker: ({
    selectedMonth,
    titlePlaceholder
  }: {
    selectedMonth: Date | null
    onChange: (d: Date | null) => void
    titlePlaceholder?: string
  }) => (
    <button type="button">
      {selectedMonth
        ? `${selectedMonth.getFullYear()} ${selectedMonth.getMonth() + 1}月`
        : titlePlaceholder}
    </button>
  ),
  SegmentedControl: ({
    value,
    options,
    onChange,
    'aria-label': ariaLabel
  }: {
    value: string
    options: ReadonlyArray<{ value: string; label: React.ReactNode }>
    onChange: (v: any) => void
    'aria-label'?: string
  }) => (
    <div role="group" aria-label={ariaLabel}>
      {options.map((opt) => (
        <button
          key={opt.value}
          type="button"
          aria-pressed={opt.value === value}
          onClick={() => onChange(opt.value)}
        >
          {opt.label}
        </button>
      ))}
    </div>
  ),
  MarkdownRenderer: ({ content }: { content: string }) => <div>{content}</div>,
  WeatherEmoji: ({ weather }: { weather?: string }) => <span data-weather={weather}>☀</span>,
  MoodEmoji: ({ mood }: { mood?: string }) => <span data-mood={mood}>😊</span>,
  PageSizeSelector: () => <div />,
  Pagination: () => <div />
}))

vi.mock('react-i18next', async (importOriginal) => {
  const actual = await importOriginal<typeof import('react-i18next')>()
  return {
    ...actual,
    useTranslation: () => ({
      t: (
        key: string,
        fallback?: string | Record<string, unknown>,
        opts?: Record<string, unknown>
      ) => {
        if (key === 'common.months') {
          return [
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
        }
        const text = typeof fallback === 'string' ? fallback : key
        const params = (typeof fallback === 'object' ? fallback : opts) ?? {}
        return text.replace(/\{\{(\w+)\}\}/g, (_, k: string) => String(params[k] ?? ''))
      }
    })
  }
})

const sampleEntry: DiaryEntry = {
  id: 101,
  date: new Date(2026, 10, 28),
  content: [
    '##### 09:20',
    '上午梳理了日记页密度优化方案。',
    '##### 14:35',
    '下午完成了卡片与时间轴列表双视图切换 ![截图](./shot1.png) ![截图2](./shot2.png)',
    '##### 22:10',
    '晚上验证通过所有测试。'
  ].join('\n'),
  preview: '##### 09:20\n上午梳理了日记页密度优化方案。\n'.repeat(12),
  tags: ['产品设计', '日记重构', '桌面端', '体验'],
  weather: 'sunny',
  mood: 'happy',
  isFavorite: true,
  hasMedia: true
}

const mockT = (_key: string, fallback?: string) => fallback ?? _key

describe('Diary UX & Dual-View optimizations', () => {
  it('collapses DiaryStatusBar to null when there are no pending or active tasks', () => {
    const { container, rerender } = render(
      <DiaryStatusBar
        showPendingExtract={false}
        pendingExtractCount={0}
        showPendingEmbed={false}
        pendingEmbedCount={0}
        indexing={null}
      />
    )
    expect(container.firstChild).toBeNull()

    rerender(
      <DiaryStatusBar
        showPendingExtract={true}
        pendingExtractCount={3}
        showPendingEmbed={false}
        pendingEmbedCount={0}
        indexing={null}
      />
    )
    expect(screen.getByRole('status')).toBeTruthy()
  })

  it('hides redundant year-month badge in monthly mode, shows it in search mode, and keeps media/word footer unclipped', () => {
    const { container, rerender } = render(
      <DiaryCard
        entry={sampleEntry}
        showYearMonth={false}
        onClick={() => undefined}
        onEdit={() => undefined}
        onDelete={() => undefined}
        t={mockT}
      />
    )

    expect(container.querySelector('.diary-card-yearmonth')).toBeNull()
    expect(container.textContent).toContain('09:20 · 14:35 · 22:10')
    expect(container.querySelector('.diary-card-footer')?.textContent).toContain('2')
    expect(container.querySelector('.diary-card-footer')?.textContent).toContain('字')
    expect(container.querySelector('.diary-card-tag-overflow')?.textContent).toBe('+1')

    rerender(
      <DiaryCard
        entry={sampleEntry}
        showYearMonth={true}
        onClick={() => undefined}
        onEdit={() => undefined}
        onDelete={() => undefined}
        t={mockT}
      />
    )
    expect(container.querySelector('.diary-card-yearmonth')?.textContent).toBe('2026 · 11')
  })

  it('supports quick month step buttons, search clear X, dual-view toggle, and smart today CTA in DiaryAppBar', () => {
    const onMonthChange = vi.fn()
    const onSearchChange = vi.fn()
    const onViewModeChange = vi.fn()
    const onEditToday = vi.fn()
    const onAddNew = vi.fn()

    const { rerender } = render(
      <MemoryRouter>
        <DiaryAppBar
          searchQuery="咖啡"
          onSearchChange={onSearchChange}
          selectedMonth={new Date(2025, 4, 1)}
          onMonthChange={onMonthChange}
          filterWeathers={[]}
          onFilterWeathersChange={() => undefined}
          filterMoods={[]}
          onFilterMoodsChange={() => undefined}
          filterFavorite={false}
          onFilterFavoriteChange={() => undefined}
          totalCount={12}
          viewMode="grid"
          onViewModeChange={onViewModeChange}
          hasTodayEntry={true}
          onEditToday={onEditToday}
          onAddNew={onAddNew}
        />
      </MemoryRouter>
    )

    expect(screen.getByText('找到 12 篇')).toBeTruthy()
    expect(screen.getByText('续写今天')).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: '清空搜索' }))
    expect(onSearchChange).toHaveBeenCalledWith('')

    fireEvent.click(screen.getByRole('button', { name: '上个月' }))
    expect(onMonthChange).toHaveBeenCalledTimes(1)
    expect((onMonthChange.mock.calls[0]![0] as Date).getMonth()).toBe(3)

    fireEvent.click(screen.getByText('列表'))
    expect(onViewModeChange).toHaveBeenCalledWith('list')

    fireEvent.click(screen.getByText('续写今天'))
    expect(onEditToday).toHaveBeenCalledTimes(1)

    rerender(
      <MemoryRouter>
        <DiaryAppBar
          searchQuery=""
          onSearchChange={onSearchChange}
          selectedMonth={new Date(2025, 4, 1)}
          onMonthChange={onMonthChange}
          filterWeathers={[]}
          onFilterWeathersChange={() => undefined}
          filterMoods={[]}
          onFilterMoodsChange={() => undefined}
          filterFavorite={false}
          onFilterFavoriteChange={() => undefined}
          totalCount={18}
          viewMode="list"
          onViewModeChange={onViewModeChange}
          hasTodayEntry={false}
          onEditToday={onEditToday}
          onAddNew={onAddNew}
        />
      </MemoryRouter>
    )

    expect(screen.getByText('本月 18 篇')).toBeTruthy()
    expect(screen.getByText('回到本月')).toBeTruthy()
    expect(screen.getByText('写日记')).toBeTruthy()
  })

  it('renders compact DiaryTimelineList rows and triggers editor navigation', () => {
    const onGoToEditor = vi.fn()
    const onDeleteEntry = vi.fn()

    render(
      <DiaryTimelineList
        entries={[sampleEntry]}
        totalCount={1}
        currentPage={1}
        pageSize={50}
        selectedMonth={new Date(2026, 10, 1)}
        showYearMonth={false}
        loading={false}
        onGoToEditor={onGoToEditor}
        onDeleteEntry={onDeleteEntry}
        onPageChange={() => undefined}
        onPageSizeChange={() => undefined}
        onViewAll={() => undefined}
      />
    )

    expect(screen.getByText('28')).toBeTruthy()
    expect(screen.getByText('09:20 · 14:35 · 22:10')).toBeTruthy()
    expect(screen.getByText(/上午梳理了日记页密度优化方案/)).toBeTruthy()

    fireEvent.click(screen.getByText('28'))
    expect(onGoToEditor).toHaveBeenCalledWith('2026-11-28')

    fireEvent.click(screen.getByRole('button', { name: '删除' }))
    expect(onDeleteEntry).toHaveBeenCalledWith(101)
  })

  it('renders shimmer indexing state in both DiaryGrid and DiaryTimelineList with reduced-motion fallback', () => {
    const { container: gridContainer } = render(
      <DiaryGrid
        entries={[]}
        totalCount={0}
        currentPage={1}
        pageSize={20}
        selectedMonth={null}
        loading={false}
        storageIndexing={true}
        attachmentBasePath=""
        onGoToEditor={() => undefined}
        onDeleteEntry={() => undefined}
        onPageChange={() => undefined}
        onPageSizeChange={() => undefined}
        onViewAll={() => undefined}
      />
    )
    expect(gridContainer.querySelector('.diary-indexing-shimmer')?.textContent).toBe(
      '正在恢复日记索引'
    )
    expect(gridContainer.querySelector('.diary-indexing-spinner')).toBeNull()

    const { container: listContainer } = render(
      <DiaryTimelineList
        entries={[]}
        totalCount={0}
        currentPage={1}
        pageSize={20}
        selectedMonth={null}
        loading={false}
        storageIndexing={true}
        onGoToEditor={() => undefined}
        onDeleteEntry={() => undefined}
        onPageChange={() => undefined}
        onPageSizeChange={() => undefined}
        onViewAll={() => undefined}
      />
    )
    expect(listContainer.querySelector('.diary-indexing-shimmer')?.textContent).toBe(
      '正在恢复日记索引'
    )
    expect(listContainer.querySelector('.diary-indexing-spinner')).toBeNull()

    const diaryCss = readFileSync(
      join(dirname(fileURLToPath(import.meta.url)), '..', 'DiaryPage.css'),
      'utf8'
    )
    expect(diaryCss).toContain('@keyframes diary-indexing-shimmer')
    expect(diaryCss).toContain('prefers-reduced-motion: reduce')
  })
})
