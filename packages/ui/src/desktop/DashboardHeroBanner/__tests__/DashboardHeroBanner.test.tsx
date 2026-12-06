import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import React from 'react'
import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { DashboardHeroBanner } from '../DashboardHeroBanner'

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

const dir = dirname(fileURLToPath(import.meta.url))
const heroCss = readFileSync(join(dir, '../DashboardHeroBanner.css'), 'utf8')
const heroTsx = readFileSync(join(dir, '../DashboardHeroBanner.tsx'), 'utf8')

describe('Desktop DashboardHeroBanner modern card header', () => {
  it('uses paper card container while keeping no legacy left blue accent stripe or 白守 prefix', () => {
    expect(heroTsx).not.toContain('common.app_title')
    expect(heroTsx).not.toContain('dashboard-hero-accent')
    expect(heroCss).not.toContain('.dashboard-hero-accent')
    expect(heroCss).toContain('background: var(--bg-surface);')
    expect(heroCss).toContain('border: 1px solid var(--border-control);')
    expect(heroCss).toContain('border-radius: var(--radius-lg);')

    const onOpenGallery = vi.fn()
    render(<DashboardHeroBanner diaryCount={42} summaryCount={7} onOpenGallery={onOpenGallery} />)

    expect(screen.getByRole('heading', { name: '回忆' })).toBeTruthy()
    expect(screen.queryByText(/白守/)).toBeNull()
    expect(screen.getByText('共同回忆')).toBeTruthy()
    expect(screen.getByText('日记 42')).toBeTruthy()

    const archiveBtn = screen.getByRole('button', { name: '归档 7' })
    fireEvent.click(archiveBtn)
    expect(onOpenGallery).toHaveBeenCalledTimes(1)
  })
})
