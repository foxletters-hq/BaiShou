import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { PRESET_THEME_COLORS } from '../../../theme/preset-theme-colors'
import { sharedTokens } from '../../../theme/tokens'

const here = dirname(fileURLToPath(import.meta.url))
const cardSrc = readFileSync(join(here, '../AppearanceSettingsCard.tsx'), 'utf8')
const stylesSrc = readFileSync(join(here, '../appearance-settings.styles.ts'), 'utf8')
const customDotSrc = readFileSync(join(here, '../CustomThemeColorDot.tsx'), 'utf8')
const modalSrc = readFileSync(join(here, '../AppearanceSettingsColorModal.tsx'), 'utf8')
const sliderSrc = readFileSync(join(here, '../GradientColorSlider.tsx'), 'utf8')

describe('Native AppearanceSettingsCard v2.0 parity & narrow-screen alignment', () => {
  it('renders MonitorSmartphone / Sun / Moon icons with geometric vertical baseline centering', () => {
    expect(cardSrc).toContain('MonitorSmartphone')
    expect(cardSrc).toContain('Sun')
    expect(cardSrc).toContain('Moon')
    expect(cardSrc).toContain("mode: 'system'")
    expect(cardSrc).toContain("mode: 'light'")
    expect(cardSrc).toContain("mode: 'dark'")
    expect(cardSrc).toContain('styles.themeGroup')
    expect(cardSrc).toContain('styles.themeBtnIcon')
    expect(cardSrc).toContain('styles.themeBtnLabel')

    expect(stylesSrc).toMatch(/themeBtn:[\s\S]*flexDirection:\s*'row'/)
    expect(stylesSrc).toMatch(/themeBtn:[\s\S]*alignItems:\s*'center'/)
    expect(stylesSrc).toMatch(/themeBtn:[\s\S]*justifyContent:\s*'center'/)
    expect(stylesSrc).toMatch(/themeBtnIcon:[\s\S]*alignItems:\s*'center'/)
    expect(stylesSrc).toMatch(/themeBtnIcon:[\s\S]*justifyContent:\s*'center'/)
    expect(stylesSrc).toMatch(/themeBtnLabel:[\s\S]*includeFontPadding:\s*false/)
    expect(stylesSrc).toMatch(/themeBtnLabel:[\s\S]*textAlignVertical:\s*'center'/)
  })

  it('sizes the 7 ThemeColor dots (6 presets + custom) to fit a single row on 360dp narrow screens', () => {
    expect(stylesSrc).toContain('export const THEME_COLOR_DOT_SIZE = 32')
    expect(customDotSrc).toContain('THEME_COLOR_DOT_SIZE')
    expect(stylesSrc).toMatch(/colorOption:[\s\S]*borderRadius:\s*sharedTokens\.radius\.full/)
    expect(customDotSrc).toContain('borderRadius: sharedTokens.radius.full')

    const dotSize = 32
    const totalDots = PRESET_THEME_COLORS.length + 1
    const gap = sharedTokens.spacing.smPlus
    const rowWidth = totalDots * dotSize + (totalDots - 1) * gap
    // 360dp phone - 32dp outer hub padding - 32dp card padding = 296dp inner width
    expect(totalDots).toBe(7)
    expect(rowWidth).toBeLessThanOrEqual(296)
  })

  it('complies with modal radius token, semantic theme colors, and zero debug console logs', () => {
    expect(stylesSrc).toMatch(/modalBox:[\s\S]*borderRadius:\s*sharedTokens\.radius\.modal/)
    expect(stylesSrc).not.toContain('sharedTokens.radius.xl')
    expect(stylesSrc).not.toMatch(/rgba?\(/i)

    expect(customDotSrc).not.toMatch(/rgba?\(/i)
    expect(customDotSrc).toContain('colors.borderStrong')
    expect(customDotSrc).toContain('colors.textPrimary')

    expect(modalSrc).toContain('borderColor: colors.borderSubtle')
    expect(sliderSrc).not.toMatch(/#[0-9a-fA-F]{3,8}|rgba?\(/i)
    expect(sliderSrc).toContain('colors.textOnPrimary')
    expect(sliderSrc).toContain('colors.borderStrong')

    expect(cardSrc).not.toContain('console.log')
    expect(cardSrc).toContain('${currentThemeLabel} · ${currentLangLabel}')
  })
})
