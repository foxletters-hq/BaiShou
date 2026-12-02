import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import {
  buildDiaryHeadingColorCssVars,
  normalizeDiaryHeadingColor,
  normalizeDiaryHeadingColors
} from '../diary-editor-heading-colors'

const dir = dirname(fileURLToPath(import.meta.url))
const diaryEditorCss = readFileSync(join(dir, '../DiaryEditor.css'), 'utf8')
const baseTheme = readFileSync(
  join(dir, '../../../shared/diary-codemirror/theme/editor-theme-base.ts'),
  'utf8'
)
const markdownTheme = readFileSync(
  join(dir, '../../../shared/diary-codemirror/theme/editor-theme-markdown.ts'),
  'utf8'
)

describe('diary-editor-heading-colors & visual regressions', () => {
  it('normalizes 3-digit and 6-digit hex colors and builds CSS variables only for configured levels', () => {
    expect(normalizeDiaryHeadingColor('#ABC')).toBe('#aabbcc')
    expect(normalizeDiaryHeadingColor('#2563EB')).toBe('#2563eb')
    expect(normalizeDiaryHeadingColor('')).toBeNull()
    expect(normalizeDiaryHeadingColor('rgb(0,0,0)')).toBeNull()

    const map = normalizeDiaryHeadingColors({
      h1: '#E11D48',
      h5: '#0d9488',
      h6: 'invalid'
    })
    expect(map).toEqual({ h1: '#e11d48', h5: '#0d9488' })

    const cssVars = buildDiaryHeadingColorCssVars(map) as Record<string, string>
    expect(cssVars).toEqual({
      '--diary-h1-color': '#e11d48',
      '--diary-h5-color': '#0d9488'
    })
    expect(buildDiaryHeadingColorCssVars(undefined)).toEqual({})
  })

  it('wires --diary-h1-color through --diary-h6-color in CodeMirror base theme with clean theme fallbacks', () => {
    for (let i = 1; i <= 6; i += 1) {
      expect(baseTheme).toContain(`--diary-h${i}-color`)
    }
    expect(baseTheme).toContain(
      "color: 'var(--diary-h5-color, var(--de-accent, var(--color-primary)))'"
    )
  })

  it('styles diary favorite hearts with dual-theme soft pastel pink semantic tokens across desktop and mobile without hardcoded hex in components', () => {
    const cssVars = readFileSync(join(dir, '../../../theme/css-variables.css'), 'utf8')
    const lightTheme = readFileSync(join(dir, '../../../theme/light.ts'), 'utf8')
    const darkTheme = readFileSync(join(dir, '../../../theme/dark.ts'), 'utf8')
    const diaryCardCss = readFileSync(
      join(dir, '../../../../../../apps/desktop/src/renderer/src/features/diary/DiaryCard.css'),
      'utf8'
    )
    const diaryAppBarCss = readFileSync(
      join(dir, '../../../../../../apps/desktop/src/renderer/src/features/diary/DiaryAppBar.css'),
      'utf8'
    )
    const diaryMetaCardCss = readFileSync(
      join(dir, '../../DiaryMetaCard/DiaryMetaCard.module.css'),
      'utf8'
    )
    const mobileFilterModal = readFileSync(
      join(
        dir,
        '../../../../../../apps/mobile/src/screens/DiaryScreen/components/DiaryFilterModal.tsx'
      ),
      'utf8'
    )

    expect(diaryEditorCss).toContain('.de-meta-icon-btn.de-meta-fav-btn:hover:not(:disabled)')
    expect(diaryEditorCss).toContain(
      '.de-meta-icon-btn.de-meta-fav-btn.active:hover:not(:disabled)'
    )
    expect(diaryEditorCss).toContain('--de-fav-fg: var(--color-favorite);')
    expect(diaryEditorCss).toContain('--de-fav-fg-strong: var(--color-favorite-hover);')
    expect(diaryEditorCss).toContain('var(--color-favorite-container)')
    expect(diaryEditorCss).toContain('var(--color-favorite-border)')
    expect(diaryEditorCss).not.toContain('#f43f5e')

    expect(cssVars).toContain('--color-favorite: #f28ba8;')
    expect(cssVars).toContain('--color-favorite: #f7a6be;')
    expect(lightTheme).toContain("favorite: '#F28BA8'")
    expect(darkTheme).toContain("favorite: '#F7A6BE'")

    expect(diaryCardCss).toMatch(
      /\.diary-card-fav-star\s*\{[^}]*color:\s*var\(--color-favorite\);/s
    )
    expect(diaryAppBarCss).toContain('var(--color-favorite)')
    expect(diaryMetaCardCss).toMatch(/\.favStar\s*\{[^}]*color:\s*var\(--color-favorite\);/s)
    expect(mobileFilterModal).toContain('colors.favorite')
    expect(mobileFilterModal).toContain('colors.favoriteContainer')
    expect(mobileFilterModal).not.toContain('colors.warning')
  })

  it('styles .cm-diary-tag-token with crisp 6px radius and hairline border instead of rainbow candy blobs', () => {
    expect(markdownTheme).toMatch(/'\.cm-diary-tag-token'\s*:\s*\{[^}]*borderRadius:\s*'6px'/s)
    expect(markdownTheme).toMatch(/'\.cm-diary-tag-token'\s*:\s*\{[^}]*border:\s*'1px solid/s)
  })
})
