import React from 'react'
import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { DiaryHeadingColorSettings } from '../DiaryHeadingColorSettings'

vi.mock('@baishou/ui', async () => {
  const headingColorsMod =
    await import('../../../../../../../../../packages/ui/src/desktop/DiaryEditor/diary-editor-heading-colors')
  return {
    ...headingColorsMod
  }
})

vi.mock('react-i18next', async (importOriginal) => {
  const actual = await importOriginal<typeof import('react-i18next')>()
  return {
    ...actual,
    useTranslation: () => ({
      t: (
        _key: string,
        fallback?: string | Record<string, unknown>,
        opts?: Record<string, unknown>
      ) => {
        const text = typeof fallback === 'string' ? fallback : _key
        const params = (typeof fallback === 'object' ? fallback : opts) ?? {}
        return text.replace(/\{\{(\w+)\}\}/g, (_, k: string) => String(params[k] ?? ''))
      }
    })
  }
})

describe('DiaryHeadingColorSettings', () => {
  it('renders collapsed by default with 6 preview dots and an expand trigger', () => {
    const { container } = render(
      <DiaryHeadingColorSettings
        headingColors={{ h2: '#2563eb' }}
        onSetHeadingColor={vi.fn()}
        onResetHeadingColor={vi.fn()}
        onResetAllHeadingColors={vi.fn()}
      />
    )

    const toggleBtn = screen.getByRole('button', { name: /小标题文字颜色/ })
    expect(toggleBtn.getAttribute('aria-expanded')).toBe('false')
    expect(screen.getByText('展开配置')).toBeTruthy()
    expect(screen.getAllByText('已自定义 1 级').length).toBeGreaterThanOrEqual(1)

    const dots = container.querySelectorAll('[data-heading-preview-dot]')
    expect(dots).toHaveLength(6)
    const h2Dot = container.querySelector('[data-heading-preview-dot="h2"]') as HTMLElement | null
    expect(h2Dot?.getAttribute('data-customized')).toBe('true')
    expect(h2Dot?.style.backgroundColor).toBe('rgb(37, 99, 235)')

    const panel = container.querySelector('#diary-heading-colors-panel')
    expect(panel?.getAttribute('aria-hidden')).toBe('true')
  })

  it('expands on click, selects presets & custom colors, resets H1–H6 colors, and collapses back', () => {
    const onSetHeadingColor = vi.fn()
    const onResetHeadingColor = vi.fn()
    const onResetAllHeadingColors = vi.fn()

    const { container, rerender } = render(
      <DiaryHeadingColorSettings
        headingColors={undefined}
        onSetHeadingColor={onSetHeadingColor}
        onResetHeadingColor={onResetHeadingColor}
        onResetAllHeadingColors={onResetAllHeadingColors}
      />
    )

    const toggleBtn = screen.getByRole('button', { name: /小标题文字颜色/ })
    fireEvent.click(toggleBtn)

    expect(toggleBtn.getAttribute('aria-expanded')).toBe('true')
    expect(
      container.querySelector('#diary-heading-colors-panel')?.getAttribute('aria-hidden')
    ).toBe('false')
    expect(screen.getByText('收起')).toBeTruthy()
    expect(screen.getByText('H1')).toBeTruthy()
    expect(screen.getByText('H5')).toBeTruthy()
    expect(screen.getByText('H6')).toBeTruthy()
    expect(screen.queryByText('全部恢复默认')).toBeNull()

    fireEvent.click(screen.getByRole('button', { name: 'H2 #2563EB' }))
    expect(onSetHeadingColor).toHaveBeenCalledWith('h2', '#2563eb')

    const customInput = screen.getByLabelText('H5 自定义颜色')
    fireEvent.change(customInput, { target: { value: '#123456' } })
    expect(onSetHeadingColor).toHaveBeenCalledWith('h5', '#123456')

    rerender(
      <DiaryHeadingColorSettings
        headingColors={{ h2: '#2563eb', h5: '#123456' }}
        onSetHeadingColor={onSetHeadingColor}
        onResetHeadingColor={onResetHeadingColor}
        onResetAllHeadingColors={onResetAllHeadingColors}
      />
    )

    expect(screen.getAllByText('已自定义 2 级').length).toBeGreaterThanOrEqual(1)
    expect(screen.getByText('#2563EB')).toBeTruthy()
    expect(screen.getByText('#123456')).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: '恢复 H2 默认颜色' }))
    expect(onResetHeadingColor).toHaveBeenCalledWith('h2')

    fireEvent.click(screen.getByRole('button', { name: '全部恢复默认' }))
    expect(onResetAllHeadingColors).toHaveBeenCalledTimes(1)

    fireEvent.click(toggleBtn)
    expect(toggleBtn.getAttribute('aria-expanded')).toBe('false')
    expect(
      container.querySelector('#diary-heading-colors-panel')?.getAttribute('aria-hidden')
    ).toBe('true')
  })
})
