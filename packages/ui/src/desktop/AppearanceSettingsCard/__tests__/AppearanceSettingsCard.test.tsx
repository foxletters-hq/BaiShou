import React from 'react'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it, vi } from 'vitest'
import { fireEvent, render } from '@testing-library/react'
import { AppearanceSettingsCard } from '../AppearanceSettingsCard'

const here = dirname(fileURLToPath(import.meta.url))

describe('AppearanceSettingsCard theme mode segmented buttons', () => {
  it('centers icon and label with inline-flex instead of baseline-sinking text-bottom alignment', () => {
    const onThemeModeChange = vi.fn()
    const { container } = render(
      <AppearanceSettingsCard
        themeMode="system"
        seedColor="#5BA8F5"
        onThemeModeChange={onThemeModeChange}
        onSeedColorChange={vi.fn()}
        onLanguageChange={vi.fn()}
      />
    )

    const buttons = container.querySelectorAll('button.theme-btn')
    expect(buttons).toHaveLength(3)
    for (const btn of buttons) {
      expect(btn.querySelector('.theme-btn-icon svg')).toBeTruthy()
      expect(btn.querySelector('.theme-btn-label')).toBeTruthy()
    }

    fireEvent.click(buttons[1]!)
    expect(onThemeModeChange).toHaveBeenCalledWith('light')

    const tsx = readFileSync(join(here, '../AppearanceSettingsCard.tsx'), 'utf8')
    const css = readFileSync(join(here, '../AppearanceSettingsCard.css'), 'utf8')
    expect(tsx).not.toContain('text-bottom')
    const btnBlock = css.match(/\.theme-btn\s*\{[^}]*\}/s)?.[0] ?? ''
    expect(btnBlock).toContain('display: inline-flex;')
    expect(btnBlock).toContain('align-items: center;')
    expect(btnBlock).toContain('justify-content: center;')
    expect(btnBlock).toContain('line-height: 1;')
    expect(css).toMatch(/\.theme-btn-icon svg\s*\{[^}]*display:\s*block;/s)
  })

  it('exposes 8 font-size levels (0..7) on the desktop slider and emits level 7', () => {
    const onFontSizeLevelChange = vi.fn()
    const { container } = render(
      <AppearanceSettingsCard
        themeMode="system"
        seedColor="#5BA8F5"
        fontSizeLevel={6}
        onThemeModeChange={vi.fn()}
        onSeedColorChange={vi.fn()}
        onLanguageChange={vi.fn()}
        onFontSizeLevelChange={onFontSizeLevelChange}
      />
    )

    const slider = container.querySelector('input.font-size-range') as HTMLInputElement | null
    expect(slider).toBeTruthy()
    expect(slider?.min).toBe('0')
    expect(slider?.max).toBe('7')
    expect(slider?.value).toBe('6')
    expect(container.querySelectorAll('.font-size-tick')).toHaveLength(8)

    fireEvent.change(slider!, { target: { value: '7' } })
    expect(onFontSizeLevelChange).toHaveBeenCalledWith(7)
  })
})
