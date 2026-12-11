// @vitest-environment jsdom
import React from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen } from '@testing-library/react'
import i18next from 'i18next'
import { I18nextProvider, initReactI18next } from 'react-i18next'
import { MemoryRouter } from 'react-router-dom'
import zhCommon from '../../../../../../../../packages/shared/src/i18n/locales/zh/common.json'
import zhDiary from '../../../../../../../../packages/shared/src/i18n/locales/zh/diary.json'
import enCommon from '../../../../../../../../packages/shared/src/i18n/locales/en/common.json'
import enDiary from '../../../../../../../../packages/shared/src/i18n/locales/en/diary.json'

vi.mock('@baishou/ui', async () => {
  const [{ Input }, { SegmentedControl }, { YearMonthPicker }] = await Promise.all([
    import('@baishou/ui/desktop/Input/Input'),
    import('@baishou/ui/desktop/shared/SegmentedControl'),
    import('@baishou/ui/desktop/DatePicker/index')
  ])
  return {
    Input,
    SegmentedControl,
    YearMonthPicker
  }
})

import { DiaryAppBar, type DiaryAppBarProps } from '../components/DiaryAppBar'

afterEach(() => {
  cleanup()
})

async function createRealTestI18n(lng: 'zh' | 'en') {
  const instance = i18next.createInstance()
  await instance.use(initReactI18next).init({
    lng,
    fallbackLng: 'zh',
    interpolation: { escapeValue: false },
    resources: {
      zh: { translation: { ...zhCommon, ...zhDiary } },
      en: { translation: { ...enCommon, ...enDiary } }
    }
  })
  return instance
}

function buildBaseProps(): DiaryAppBarProps {
  return {
    selectedMonth: null,
    onMonthChange: vi.fn(),
    searchQuery: '',
    onSearchChange: vi.fn(),
    filterWeathers: [],
    onFilterWeathersChange: vi.fn(),
    filterMoods: [],
    onFilterMoodsChange: vi.fn(),
    filterFavorite: false,
    onFilterFavoriteChange: vi.fn(),
    viewMode: 'grid',
    onViewModeChange: vi.fn(),
    totalCount: 42,
    isCountExact: true,
    hasTodayEntry: false,
    onEditToday: vi.fn(),
    onAddNew: vi.fn()
  }
}

describe('DiaryAppBar real i18next entry count interpolation', () => {
  it('interpolates total, monthly, and search counts in Chinese without leaking {{count}} or $count', async () => {
    const i18n = await createRealTestI18n('zh')
    const base = buildBaseProps()

    const { rerender, container } = render(
      <MemoryRouter>
        <I18nextProvider i18n={i18n}>
          <DiaryAppBar {...base} totalCount={42} isCountExact />
        </I18nextProvider>
      </MemoryRouter>
    )
    expect(screen.getByText('共 42 篇')).toBeTruthy()
    expect(container.textContent).not.toContain('{{count}}')
    expect(container.textContent).not.toContain('$count')

    rerender(
      <MemoryRouter>
        <I18nextProvider i18n={i18n}>
          <DiaryAppBar
            {...base}
            selectedMonth={new Date(2026, 10, 1)}
            totalCount={15}
            isCountExact
          />
        </I18nextProvider>
      </MemoryRouter>
    )
    expect(screen.getByText('本月 15 篇')).toBeTruthy()
    expect(container.textContent).not.toContain('{{count}}')

    rerender(
      <MemoryRouter>
        <I18nextProvider i18n={i18n}>
          <DiaryAppBar {...base} searchQuery="咖啡" totalCount={21} isCountExact={false} />
        </I18nextProvider>
      </MemoryRouter>
    )
    expect(screen.getByText('找到 20+ 篇')).toBeTruthy()
    expect(container.textContent).not.toContain('{{count}}')
  })

  it('interpolates total, monthly, and search counts in English without leaking {{count}} or $count', async () => {
    const i18n = await createRealTestI18n('en')
    const base = buildBaseProps()

    const { rerender, container } = render(
      <MemoryRouter>
        <I18nextProvider i18n={i18n}>
          <DiaryAppBar {...base} totalCount={9} isCountExact />
        </I18nextProvider>
      </MemoryRouter>
    )
    expect(container.textContent).toContain('9')
    expect(container.textContent).not.toContain('{{count}}')
    expect(container.textContent).not.toContain('$count')

    rerender(
      <MemoryRouter>
        <I18nextProvider i18n={i18n}>
          <DiaryAppBar
            {...base}
            selectedMonth={new Date(2026, 10, 1)}
            totalCount={6}
            isCountExact
          />
        </I18nextProvider>
      </MemoryRouter>
    )
    expect(container.textContent).toContain('6')
    expect(container.textContent).not.toContain('{{count}}')

    rerender(
      <MemoryRouter>
        <I18nextProvider i18n={i18n}>
          <DiaryAppBar {...base} searchQuery="coffee" totalCount={4} isCountExact />
        </I18nextProvider>
      </MemoryRouter>
    )
    expect(container.textContent).toContain('4')
    expect(container.textContent).not.toContain('{{count}}')
  })
})
