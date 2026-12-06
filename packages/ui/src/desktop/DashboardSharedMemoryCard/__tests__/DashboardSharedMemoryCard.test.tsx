import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import React from 'react'
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { SharedMemoryCopyPreview } from '@baishou/shared'
import { DialogProvider } from '../../Dialog'
import { DashboardSharedMemoryCard } from '../DashboardSharedMemoryCard'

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

const here = dirname(fileURLToPath(import.meta.url))

function renderCard(props: React.ComponentProps<typeof DashboardSharedMemoryCard>) {
  return render(
    <DialogProvider>
      <DashboardSharedMemoryCard {...props} />
    </DialogProvider>
  )
}

const SAMPLE_PREVIEW: SharedMemoryCopyPreview = {
  lookbackMonths: 6,
  diary: 12,
  weekly: 4,
  monthly: 3,
  quarterly: 2,
  yearly: 1,
  total: 22,
  estimatedChars: 8256,
  estimatedTokens: 2800
}

describe('DashboardSharedMemoryCard compact preview bar & details modal', () => {
  afterEach(() => {
    cleanup()
  })

  it('renders compact clickable summary bar inline and opens breakdown modal on click', () => {
    const { container } = renderCard({
      lookbackMonths: 6,
      onMonthsChanged: vi.fn(),
      onCopyContext: vi.fn(),
      copyPreview: SAMPLE_PREVIEW,
      copyPreviewLoading: false
    })

    const bar = container.querySelector('button.sm-previewBar')
    expect(bar).toBeTruthy()
    expect(bar?.getAttribute('aria-haspopup')).toBe('dialog')
    expect(within(bar as HTMLElement).getByText('复制将包含')).toBeTruthy()
    expect(within(bar as HTMLElement).getByText('共 22 项')).toBeTruthy()
    expect(within(bar as HTMLElement).getByText('约 8,256 字 · 约 2.8k tokens')).toBeTruthy()
    expect(within(bar as HTMLElement).getByText('查看明细')).toBeTruthy()

    // Breakdown tags stay hidden inside the modal until clicked
    expect(container.querySelectorAll('.sm-previewChip')).toHaveLength(0)
    expect(screen.queryByRole('button', { name: '关闭' })).toBeNull()

    fireEvent.click(bar!)

    const closeBtn = screen.getByRole('button', { name: '关闭' })
    const modal = closeBtn.closest('[role], div')?.parentElement?.parentElement as HTMLElement
    expect(modal).toBeTruthy()
    expect(screen.getByText('过去 6 个月')).toBeTruthy()
    expect(screen.getByText('日记')).toBeTruthy()
    expect(screen.getByText('12篇')).toBeTruthy()
    expect(screen.getByText('年总结')).toBeTruthy()
    expect(screen.getByText('1篇')).toBeTruthy()
    expect(screen.getByText('季度总结')).toBeTruthy()
    expect(screen.getByText('2篇')).toBeTruthy()
    expect(screen.getByText('月总结')).toBeTruthy()
    expect(screen.getByText('3篇')).toBeTruthy()
    expect(screen.getByText('周总结')).toBeTruthy()
    expect(screen.getByText('4篇')).toBeTruthy()

    fireEvent.click(closeBtn)
    expect(screen.queryByText('过去 6 个月')).toBeNull()

    // Re-open and verify Escape key dismissal
    fireEvent.click(bar!)
    expect(screen.getByText('过去 6 个月')).toBeTruthy()
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(screen.queryByText('过去 6 个月')).toBeNull()
  })

  it('omits zero-count categories inside the details modal', () => {
    const { container } = renderCard({
      lookbackMonths: 3,
      onMonthsChanged: vi.fn(),
      onCopyContext: vi.fn(),
      copyPreview: {
        lookbackMonths: 3,
        diary: 5,
        weekly: 2,
        monthly: 0,
        quarterly: 0,
        yearly: 0,
        total: 7,
        estimatedChars: 1200,
        estimatedTokens: 450
      }
    })

    fireEvent.click(container.querySelector('button.sm-previewBar')!)
    expect(screen.getByText('5篇')).toBeTruthy()
    expect(screen.getByText('2篇')).toBeTruthy()
    expect(screen.queryByText('月总结')).toBeNull()
    expect(screen.queryByText('季度总结')).toBeNull()
    expect(screen.queryByText('年总结')).toBeNull()
  })

  it('renders static bar without opening modal for loading and empty states', () => {
    const { container, rerender } = render(
      <DialogProvider>
        <DashboardSharedMemoryCard
          lookbackMonths={6}
          onMonthsChanged={vi.fn()}
          onCopyContext={vi.fn()}
          copyPreview={null}
          copyPreviewLoading
        />
      </DialogProvider>
    )

    expect(container.querySelector('button.sm-previewBar')).toBeNull()
    const loadingBar = container.querySelector('div.sm-previewBar.sm-previewBarStatic')
    expect(loadingBar).toBeTruthy()
    expect(screen.getByText('正在统计可复制内容…')).toBeTruthy()
    fireEvent.click(loadingBar!)
    expect(screen.queryByRole('button', { name: '关闭' })).toBeNull()

    rerender(
      <DialogProvider>
        <DashboardSharedMemoryCard
          lookbackMonths={6}
          onMonthsChanged={vi.fn()}
          onCopyContext={vi.fn()}
          copyPreview={{
            lookbackMonths: 6,
            diary: 0,
            weekly: 0,
            monthly: 0,
            quarterly: 0,
            yearly: 0,
            total: 0,
            estimatedChars: 0,
            estimatedTokens: 0
          }}
          copyPreviewLoading={false}
        />
      </DialogProvider>
    )

    expect(container.querySelector('button.sm-previewBar')).toBeNull()
    const emptyBar = container.querySelector('div.sm-previewBar.sm-previewBarStatic')
    expect(emptyBar).toBeTruthy()
    expect(screen.getByText('当前回溯范围内暂无可复制内容')).toBeTruthy()
    fireEvent.click(emptyBar!)
    expect(screen.queryByRole('button', { name: '关闭' })).toBeNull()
  })

  it('aligns vertical card layout tokens and verifies all CSS variables exist in css-variables.css', () => {
    const css = readFileSync(join(here, '../DashboardSharedMemoryCard.css'), 'utf8')
    const tsx = readFileSync(join(here, '../DashboardSharedMemoryCard.tsx'), 'utf8')
    const tokensCss = readFileSync(join(here, '../../../theme/css-variables.css'), 'utf8')

    const cardBlock = css.match(/\.dashboard-shared-memory-card\s*\{[^}]*\}/s)?.[0] ?? ''
    expect(cardBlock).toContain('gap: var(--spacing-md-snug)')

    const controlsBlock = css.match(/\.sm-controls\s*\{[^}]*\}/s)?.[0] ?? ''
    expect(controlsBlock).not.toContain('margin-bottom: var(--spacing-lg)')

    const btnBlock = css.match(/\.sm-btn\s*\{[^}]*\}/s)?.[0] ?? ''
    expect(btnBlock).toContain('margin-top: auto')

    const previewBarBlock = css.match(/\.sm-previewBar\s*\{[^}]*\}/s)?.[0] ?? ''
    expect(previewBarBlock).toContain('min-height: 52px')

    const referencedVars = [
      ...new Set([...css.matchAll(/var\((--[a-zA-Z0-9-]+)\)/g)].map((m) => m[1]!))
    ]
    for (const token of referencedVars) {
      expect(tokensCss, `Undefined CSS variable ${token}`).toContain(`${token}:`)
    }

    expect(tsx.split(/\r?\n/).length).toBeLessThan(500)
    expect(css.split(/\r?\n/).length).toBeLessThan(500)
  })
})
