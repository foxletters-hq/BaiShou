import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { readLocaleMergedJsonString, TEST_LOCALE_CODES } from '@baishou/shared/testing'

const dir = dirname(fileURLToPath(import.meta.url))
const settingsDir = join(dir, '..')
const i18nDir = join(dir, '../../../../../../../../packages/shared/src/i18n')

function readSettings(fileName: string): string {
  return readFileSync(join(settingsDir, fileName), 'utf8')
}

describe('desktop latte settings chrome', () => {
  it('should show Latte portrait, name, and origin before persona settings', () => {
    const pane = readSettings('components/LatteSettingsPane.tsx')
    const intro = readSettings('components/LatteProfileIntro.tsx')
    const css = readSettings('components/LatteProfileIntro.module.css')

    expect(pane).toContain('<LatteProfileIntro')
    expect(pane.indexOf('<LatteProfileIntro')).toBeLessThan(
      pane.indexOf('latte_persona_prompt_title')
    )
    expect(intro).toContain('@baishou/shared/assets/images/latte-banner-main.jpg')
    expect(intro).toContain('styles.bannerFrame')
    expect(intro).toContain('styles.banner')
    expect(intro).toContain('styles.docsAction')
    expect(intro).toContain('latte_display_name')
    expect(intro).toContain('latte_origin_quote')
    expect(intro).toContain('latte_origin_body')
    expect(intro).toContain('latte_docs_link')
    expect(intro).toContain('getHelpDocsLatteUrl')
    expect(intro).toContain('openExternal')
    expect(css).toContain('var(--bg-surface)')
    expect(css).toContain('var(--border-card)')
    expect(css).toContain('var(--radius-md)')
    expect(css).toContain('aspect-ratio: 16 / 9;')
    expect(css).toMatch(
      /\.card\s*\{[^}]*width:\s*100%;[^}]*min-width:\s*0;[^}]*max-width:\s*100%;[^}]*overflow:\s*hidden;/s
    )
    expect(css).toMatch(
      /\.bannerFrame\s*\{[^}]*width:\s*100%;[^}]*max-width:\s*100%;[^}]*aspect-ratio:\s*16\s*\/\s*9;[^}]*overflow:\s*hidden;/s
    )
    expect(css).not.toContain('520px')
    expect(css).toMatch(
      /\.banner\s*\{[^}]*display:\s*block;[^}]*width:\s*100%;[^}]*height:\s*100%;[^}]*max-width:\s*100%;[^}]*object-fit:\s*cover;/s
    )
    expect(css).toMatch(/\.docsAction\s*\{[^}]*justify-content:\s*flex-end;/s)
    expect(css).not.toContain('#fff')
    expect(css).not.toContain('#000')
    expect(pane).toContain("from '@baishou/ui'")
    expect(pane).toContain('latte_persona_prompt_title')
    expect(pane).toContain('latte_custom_prompt_title')
  })

  it('should keep new latte profile i18n keys in all four locale files', () => {
    const keys = [
      'latte_display_name',
      'latte_display_subtitle',
      'latte_portrait_alt',
      'latte_origin_quote',
      'latte_origin_body',
      'latte_docs_link',
      'latte_character_settings_title'
    ]
    for (const locale of TEST_LOCALE_CODES) {
      const json = readLocaleMergedJsonString(i18nDir, locale)
      for (const key of keys) {
        expect(json, `${locale} missing ${key}`).toContain(`"${key}"`)
      }
    }
  })
})
