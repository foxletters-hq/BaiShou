import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { darkColors, lightColors } from '../../../theme'
import {
  NATIVE_SLIDER_HEIGHT,
  NATIVE_SLIDER_THUMB_HALO_SIZE,
  NATIVE_SLIDER_THUMB_SIZE,
  NATIVE_SLIDER_TRACK_HEIGHT,
  SLIDER_TRACK_HORIZONTAL_PADDING,
  getAndroidSliderIntegerScale,
  nativeValueFromPageX,
  resolveNativeSliderVisuals,
  snapSliderValue,
  toNativeSliderProps
} from '../native-slider.utils'

const here = dirname(fileURLToPath(import.meta.url))

describe('native-slider.utils', () => {
  it('should keep the track and thumb thinner than the previous 6 by 20 control', () => {
    expect(NATIVE_SLIDER_TRACK_HEIGHT).toBe(4)
    expect(NATIVE_SLIDER_THUMB_SIZE).toBe(16)
    expect(NATIVE_SLIDER_HEIGHT).toBe(44)
    expect(SLIDER_TRACK_HORIZONTAL_PADDING).toBe(NATIVE_SLIDER_THUMB_SIZE / 2)
    expect(NATIVE_SLIDER_THUMB_HALO_SIZE).toBeGreaterThan(NATIVE_SLIDER_THUMB_SIZE)
  })

  it('should keep the mobile slider sizes written in the UI theme rule', () => {
    const rule = readFileSync(
      join(here, '../../../../../../docs/1-AI-Code/2-UI-Theme-Rule.md'),
      'utf8'
    )
    expect(rule).toContain('### 3.11 移动端滑动条')
    expect(rule).toContain('NativeSlider')
    expect(rule).toContain(`**${NATIVE_SLIDER_TRACK_HEIGHT}**`)
    expect(rule).toContain(`**${NATIVE_SLIDER_THUMB_SIZE}**`)
    expect(rule).toContain(`**${NATIVE_SLIDER_HEIGHT}**`)
    expect(rule).toContain('NATIVE_SLIDER_TRACK_HEIGHT')
    expect(rule).toContain('NATIVE_SLIDER_THUMB_SIZE')
    expect(rule).toContain('NATIVE_SLIDER_HEIGHT')
  })

  it('resolves semantic light/dark tracks and removes uncolored hairline thumb borders', () => {
    const light = resolveNativeSliderVisuals({ colors: lightColors, isDark: false })
    expect(light).toEqual({
      minTrack: lightColors.primary,
      maxTrack: lightColors.bgSurfaceNormal,
      thumbColor: lightColors.primary,
      haloColor: lightColors.primaryTrackMuted,
      thumbBorderWidth: 0,
      thumbBorderColor: undefined
    })

    const dark = resolveNativeSliderVisuals({ colors: darkColors, isDark: true })
    expect(dark).toEqual({
      minTrack: darkColors.primary,
      maxTrack: darkColors.borderMuted,
      thumbColor: darkColors.primary,
      haloColor: darkColors.primaryTrackMuted,
      thumbBorderWidth: 0,
      thumbBorderColor: undefined
    })
  })

  it('adds a semantic light ring only when overlaying a transparent custom color track', () => {
    const hueOverlay = resolveNativeSliderVisuals({
      colors: darkColors,
      isDark: true,
      minimumTrackTintColor: 'transparent',
      maximumTrackTintColor: 'transparent',
      thumbTintColor: darkColors.accentPink
    })
    expect(hueOverlay.thumbColor).toBe(darkColors.accentPink)
    expect(hueOverlay.thumbBorderWidth).toBe(2)
    expect(hueOverlay.thumbBorderColor).toBe(darkColors.textOnPrimary)

    const customStandard = resolveNativeSliderVisuals({
      colors: lightColors,
      isDark: false,
      fillColor: lightColors.accentBlue,
      trackColor: lightColors.borderControl,
      thumbOptions: { thumbColor: lightColors.primaryDark }
    })
    expect(customStandard.minTrack).toBe(lightColors.accentBlue)
    expect(customStandard.maxTrack).toBe(lightColors.borderControl)
    expect(customStandard.thumbColor).toBe(lightColors.primaryDark)
    expect(customStandard.thumbBorderWidth).toBe(0)
    expect(customStandard.thumbBorderColor).toBeUndefined()
  })

  it('guards NativeSlider and slider wrappers against black hairline border regression and hardcoded colors', () => {
    const nativeSliderSrc = readFileSync(join(here, '../NativeSlider.tsx'), 'utf8')
    const settingsSliderRowSrc = readFileSync(
      join(here, '../../settings/SettingsSliderRow.tsx'),
      'utf8'
    )
    const lookbackFieldSrc = readFileSync(
      join(here, '../../DashboardSharedMemoryCard/LookbackMonthsField.tsx'),
      'utf8'
    )
    const rangeSliderCss = readFileSync(join(here, '../../../theme/range-slider.css'), 'utf8')

    // 回归防护：禁止出现未配 borderColor 的 hairlineWidth 边框（RN 会回退纯黑细线）
    expect(nativeSliderSrc).not.toContain('borderWidth: StyleSheet.hairlineWidth')
    expect(nativeSliderSrc).toContain('resolveNativeSliderVisuals')
    expect(nativeSliderSrc).toContain('accessibilityRole="adjustable"')
    expect(nativeSliderSrc).not.toMatch(/#[0-9a-fA-F]{3,8}\b/)

    // 移动端调用处对齐与数字等宽防抖
    expect(settingsSliderRowSrc).toContain("fontVariant: ['tabular-nums']")
    expect(lookbackFieldSrc).toContain('minHeight: NATIVE_SLIDER_HEIGHT')
    expect(lookbackFieldSrc).toContain("fontVariant: ['tabular-nums']")

    // 桌面端 range-slider.css 清理默认边框、保留 3px/14px 规范并包含键盘聚焦反馈（不破坏主题 SSOT）
    expect(rangeSliderCss).toContain('--range-track-height: 3px;')
    expect(rangeSliderCss).toContain('--range-thumb-size: 14px;')
    expect(rangeSliderCss).toContain('border: none;')
    expect(rangeSliderCss).not.toContain("[data-theme='dark']")
    expect(rangeSliderCss).toContain(':focus-visible::-webkit-slider-thumb')
  })

  it('snaps fractional values to step precision', () => {
    expect(snapSliderValue(0.405, 0, 1, 0.01)).toBe(0.41)
  })

  it('maps 0.01 logical step to integer native scale on Android', () => {
    expect(getAndroidSliderIntegerScale(0.01)).toBe(100)
    const props = toNativeSliderProps(0.4, 0, 1, 0.01, 100)
    expect(props).toMatchObject({
      value: 40,
      minimumValue: 0,
      maximumValue: 100,
      step: 1
    })
    expect(props.logicalFromNative(41)).toBe(0.41)
  })

  it('keeps integer steps unchanged', () => {
    const props = toNativeSliderProps(12, 1, 20, 1, 1)
    expect(props).toMatchObject({
      value: 12,
      minimumValue: 1,
      maximumValue: 20,
      step: 1
    })
  })

  it('should map a pageX in the middle of the track to the midpoint', () => {
    const trackPageX = 24
    const trackWidth = 240
    const padding = 10
    const pageX = trackPageX + padding + 0.5 * (trackWidth - padding * 2)
    expect(
      nativeValueFromPageX({
        pageX,
        trackPageX,
        trackWidth,
        horizontalPadding: padding,
        minimumValue: 1,
        maximumValue: 61,
        step: 1
      })
    ).toBe(31)
  })

  it('should keep the dragged value when locationX would read 0 after a vertical off-track move', () => {
    const trackPageX = 24
    const trackWidth = 240
    const padding = 10
    const pageX = trackPageX + padding + 0.7 * (trackWidth - padding * 2)
    const fromPageX = nativeValueFromPageX({
      pageX,
      trackPageX,
      trackWidth,
      horizontalPadding: padding,
      minimumValue: 1,
      maximumValue: 61,
      step: 1
    })
    const fromResetLocationX = nativeValueFromPageX({
      pageX: trackPageX,
      trackPageX,
      trackWidth,
      horizontalPadding: padding,
      minimumValue: 1,
      maximumValue: 61,
      step: 1
    })
    expect(fromPageX).toBe(43)
    expect(fromResetLocationX).toBe(1)
    expect(fromPageX).not.toBe(fromResetLocationX)
  })
})
