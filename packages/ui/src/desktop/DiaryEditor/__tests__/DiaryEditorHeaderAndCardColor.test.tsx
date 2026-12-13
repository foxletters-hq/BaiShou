import React from 'react'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen } from '@testing-library/react'
import { DiaryEditorHeader } from '../DiaryEditorHeader'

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
const desktopEditorCss = readFileSync(join(here, '../DiaryEditor.css'), 'utf8')
const nativeEditorStyles = readFileSync(
  join(here, '../../../native/DiaryEditor/diary-editor.styles.ts'),
  'utf8'
)
const nativeAppBarTitle = readFileSync(
  join(here, '../../../native/DiaryEditorAppBarTitle/DiaryEditorAppBarTitle.tsx'),
  'utf8'
)

function extractCssBlock(css: string, selector: string): string {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const match = css.match(new RegExp(`${escaped}\\s*\\{([^}]*)\\}`))
  if (!match) throw new Error(`Missing CSS block for ${selector}`)
  return match[1]!
}

afterEach(() => {
  cleanup()
})

describe('DiaryEditorHeader responsive non-overlapping flow', () => {
  it('renders status copy and action controls in separate normal-flow containers inside .de-header', () => {
    const savedAt = new Date(2026, 10, 13, 3, 6, 0)
    const { container } = render(
      <DiaryEditorHeader
        selectedDate={new Date(2026, 10, 13)}
        isSummaryMode={false}
        normalizedWeather="sunny"
        normalizedMood="happy"
        isFavorite={false}
        isTtsPlaying={false}
        hasNonEmptyContent={true}
        bodyCharCount={243}
        selectedCharCount={0}
        isDirty={false}
        isSaving={false}
        savePhase="idle"
        lastSavedAt={savedAt}
        saveShortcutChord="Mod+S"
        onDateChange={vi.fn()}
        onWeatherChange={vi.fn()}
        onMoodChange={vi.fn()}
        onFavoriteChange={vi.fn()}
        onReadAloud={vi.fn()}
        onOpenHistory={vi.fn()}
        onBackClick={vi.fn()}
        onSaveClick={vi.fn()}
      />
    )

    const header = container.querySelector('header.de-header')
    const left = container.querySelector('.de-header-left')
    const meta = container.querySelector('.de-header-meta')
    const right = container.querySelector('.de-header-right')
    const statusGroup = right?.querySelector('.de-header-status-group')
    const actionsGroup = right?.querySelector('.de-header-actions')

    expect(header).not.toBeNull()
    expect(left).not.toBeNull()
    expect(meta).not.toBeNull()
    expect(right).not.toBeNull()
    expect(statusGroup).not.toBeNull()
    expect(actionsGroup).not.toBeNull()

    const wordCount = statusGroup?.querySelector('.de-meta-word-count')
    const saveStatus = statusGroup?.querySelector('.de-save-status')
    expect(wordCount?.textContent).toContain('243')
    expect(saveStatus?.textContent).toContain('03:06')

    // Favorite & read-aloud live strictly inside .de-header-meta, disjoint from .de-header-right status copy
    const favBtn = meta?.querySelector('.de-meta-fav-btn')
    const ttsBtn = meta?.querySelector('.de-meta-tts-btn')
    const historyBtn = actionsGroup?.querySelector('.de-history-btn')
    const saveBtn = actionsGroup?.querySelector('.de-save-btn')
    expect(favBtn).not.toBeNull()
    expect(ttsBtn).not.toBeNull()
    expect(historyBtn).not.toBeNull()
    expect(saveBtn).not.toBeNull()
    expect(right?.contains(favBtn ?? null)).toBe(false)
    expect(right?.contains(ttsBtn ?? null)).toBe(false)
    expect(screen.getByRole('status').textContent).toContain('03:06')
  })

  it('keeps .de-header strictly single-row with @container progressive collapse and zero position:absolute collisions', () => {
    const headerBlock = extractCssBlock(desktopEditorCss, '.de-header')
    const metaBlock = extractCssBlock(desktopEditorCss, '.de-header-meta')
    const rightBlock = extractCssBlock(desktopEditorCss, '.de-header-right')
    const statusGroupBlock = extractCssBlock(desktopEditorCss, '.de-header-status-group')

    expect(headerBlock).toContain('flex-wrap: nowrap')
    expect(headerBlock).toContain('container-type: inline-size')
    expect(metaBlock).toContain('flex-wrap: nowrap')
    expect(rightBlock).toContain('flex-wrap: nowrap')
    expect(rightBlock).toContain('flex: 0 0 auto')
    expect(statusGroupBlock).toContain('flex-wrap: nowrap')
    expect(desktopEditorCss).toContain('@container de-header')

    // Ensure no header selector uses position: absolute overlay that can collide with meta controls
    const headerCssSection = desktopEditorCss.slice(
      desktopEditorCss.indexOf('.de-header {'),
      desktopEditorCss.indexOf('.de-editor-stage {')
    )
    expect(headerCssSection).not.toMatch(/position:\s*absolute/)
  })

  it('hardens mobile DiaryEditorChrome and DiaryEditorAppBarTitle against narrow-screen overlap', () => {
    expect(nativeEditorStyles).toContain("flexWrap: 'nowrap'")
    expect(nativeEditorStyles).toContain('flexShrink: 0')
    expect(nativeEditorStyles).toContain('minWidth: 0')
    expect(nativeAppBarTitle).toContain('flexShrink: 1')
    expect(nativeAppBarTitle).toContain("maxWidth: '100%'")
  })
})
