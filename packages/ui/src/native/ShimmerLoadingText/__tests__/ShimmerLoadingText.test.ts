import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it, vi } from 'vitest'
import { darkColors } from '../../../theme/dark'
import { lightColors } from '../../../theme/light'

vi.mock('react-native', () => ({
  StyleSheet: {
    create: <T extends Record<string, unknown>>(s: T) => s,
    absoluteFillObject: { position: 'absolute', left: 0, right: 0, top: 0, bottom: 0 }
  },
  View: 'View'
}))

vi.mock('react-native-reanimated', () => ({
  default: {
    Text: 'AnimatedText',
    View: 'AnimatedView'
  },
  cancelAnimation: vi.fn(),
  Easing: {
    linear: (v: number) => v,
    out: (fn: (v: number) => number) => fn,
    quad: (v: number) => v
  },
  interpolateColor: vi.fn(),
  runOnJS: (fn: (...args: unknown[]) => unknown) => fn,
  useAnimatedStyle: () => ({}),
  useSharedValue: (v: number) => ({ value: v }),
  withRepeat: (v: unknown) => v,
  withTiming: (v: unknown) => v
}))

import { computeShimmerLoadingIntensity, resolveShimmerLoadingPalette } from '../ShimmerLoadingText'

const here = dirname(fileURLToPath(import.meta.url))
const shimmerSource = readFileSync(join(here, '..', 'ShimmerLoadingText.tsx'), 'utf8')
const diaryEditorSrc = readFileSync(
  join(here, '..', '..', 'DiaryEditor', 'DiaryEditor.tsx'),
  'utf8'
)
const nativeCmSrc = readFileSync(
  join(here, '..', '..', 'DiaryEditor', 'NativeDiaryCodeMirrorEditor.tsx'),
  'utf8'
)
const galleryPanelSrc = readFileSync(
  join(here, '..', '..', 'GalleryPanel', 'GalleryPanel.tsx'),
  'utf8'
)
const diaryHistoryModalSrc = readFileSync(
  join(here, '..', '..', 'DiaryEditor', 'DiaryHistoryModal.tsx'),
  'utf8'
)
const diaryHistoryPreviewPaneSrc = readFileSync(
  join(here, '..', '..', 'DiaryEditor', 'DiaryHistoryPreviewPane.tsx'),
  'utf8'
)
const attachmentManagementSrc = readFileSync(
  join(here, '..', '..', 'AttachmentManagementView', 'AttachmentManagementView.tsx'),
  'utf8'
)
const emojiPickerSrc = readFileSync(
  join(here, '..', '..', 'EmojiPicker', 'EmojiPicker.tsx'),
  'utf8'
)

describe('ShimmerLoadingText helpers', () => {
  it('sweeps a smooth highlight beam across characters from start to end', () => {
    const startLead = computeShimmerLoadingIntensity(0, 0)
    const startTail = computeShimmerLoadingIntensity(1, 0)
    expect(startLead).toBeGreaterThan(0.2)
    expect(startTail).toBe(0)

    const midProgress = 0.5
    const midCenter = computeShimmerLoadingIntensity(0.5, midProgress)
    const midEdge = computeShimmerLoadingIntensity(0, midProgress)
    expect(midCenter).toBeCloseTo(1, 5)
    expect(midEdge).toBe(0)

    const lateTail = computeShimmerLoadingIntensity(1, 0.85)
    const lateLead = computeShimmerLoadingIntensity(0, 0.85)
    expect(lateTail).toBeGreaterThan(0.9)
    expect(lateLead).toBe(0)

    for (let p = 0; p <= 1; p += 0.05) {
      for (let pos = 0; pos <= 1; pos += 0.1) {
        const value = computeShimmerLoadingIntensity(pos, p)
        expect(value).toBeGreaterThanOrEqual(0)
        expect(value).toBeLessThanOrEqual(1)
      }
    }
  })

  it('resolves semantic theme palettes for light, dark, and custom chat backgrounds', () => {
    const lightPalette = resolveShimmerLoadingPalette({
      isDark: false,
      colors: lightColors
    })
    expect(lightPalette.baseColor).toBe(lightColors.textSecondary)
    expect(lightPalette.highlightColor).toBe(lightColors.bgSurfaceHighest)
    expect(lightPalette.highlightOpacity).toBeGreaterThan(lightPalette.baseOpacity)

    const darkPalette = resolveShimmerLoadingPalette({
      isDark: true,
      colors: darkColors
    })
    expect(darkPalette.baseColor).toBe(darkColors.textTertiary)
    expect(darkPalette.highlightColor).toBe(darkColors.textPrimary)

    const lightBgPalette = resolveShimmerLoadingPalette({
      isDark: true,
      hasChatBackground: true,
      metaTone: 'light',
      colors: darkColors
    })
    expect(lightBgPalette.baseColor).toBe('#000000')
    expect(lightBgPalette.highlightColor).toBe(darkColors.textOnPrimary)

    const darkBgPalette = resolveShimmerLoadingPalette({
      isDark: false,
      hasChatBackground: true,
      metaTone: 'dark',
      colors: lightColors
    })
    expect(darkBgPalette.baseColor).toBe(lightColors.textOnPrimary)
    expect(darkBgPalette.highlightOpacity).toBe(1)
    expect(darkBgPalette.baseOpacity).toBeLessThan(0.6)
  })

  it('wires ShimmerLoadingText into DiaryEditor and NativeDiaryCodeMirrorEditor loading masks', () => {
    expect(diaryEditorSrc).toContain('ShimmerLoadingText')
    expect(diaryEditorSrc).toContain('diary.loading_diary')
    expect(diaryEditorSrc).toContain('summary.loading_summary')
    expect(diaryEditorSrc).not.toContain("'summary.loading'")
    expect(diaryEditorSrc).toContain('loadingLabel={editorLoadingLabel}')
    expect(nativeCmSrc).toContain('ShimmerLoadingText')
    expect(nativeCmSrc).toContain('testID="diary-webview-theme-mask"')
  })

  it('wires ShimmerLoadingText into blocking native panel/modal loading states', () => {
    expect(galleryPanelSrc).toContain('ShimmerLoadingText')
    expect(galleryPanelSrc).toContain('summary.loading_summary')
    expect(galleryPanelSrc).toContain('<ActivityIndicator size="small"')

    expect(diaryHistoryModalSrc).toContain('ShimmerLoadingText')
    expect(diaryHistoryModalSrc).toContain('diary.loading_history')
    expect(diaryHistoryModalSrc).not.toContain('ActivityIndicator')

    expect(diaryHistoryPreviewPaneSrc).toContain('ShimmerLoadingText')
    expect(diaryHistoryPreviewPaneSrc).toContain('diary.decrypting_snapshot')
    expect(diaryHistoryPreviewPaneSrc).toContain('diary.loading_snapshot')
    expect(diaryHistoryPreviewPaneSrc).not.toContain('ActivityIndicator')

    expect(attachmentManagementSrc).toContain('ShimmerLoadingText')
    expect(attachmentManagementSrc).toContain('settings.loading_attachments')
    expect(attachmentManagementSrc).not.toContain('ActivityIndicator')

    expect(emojiPickerSrc).toContain('ShimmerLoadingText')
    expect(emojiPickerSrc).toContain('common.loading_emojis')
    expect(emojiPickerSrc).not.toContain('ActivityIndicator')
  })

  it('animates pure opacity layers instead of Animated.Text color to avoid per-frame Fabric text state commits', () => {
    expect(shimmerSource).not.toContain('interpolateColor')
    expect(shimmerSource).toContain('ShimmerSingleChar')
    expect(shimmerSource).toContain('ShimmerDualChar')
  })
})
