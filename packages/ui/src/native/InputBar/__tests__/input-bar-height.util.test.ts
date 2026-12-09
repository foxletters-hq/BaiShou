import { describe, expect, it } from 'vitest'
import {
  COMPOSER_LINE_HEIGHT,
  INPUT_EXPANDED_DEFAULT_HEIGHT,
  INPUT_MAX_HEIGHT_EXPANDED_CAP,
  INPUT_MAX_HEIGHT_UNFOCUSED,
  INPUT_MIN_HEIGHT,
  clampInputFrameHeight,
  composerContentWidth,
  estimateComposerContentHeight,
  resolveComposerHeight,
  resolveExpandedInputMaxHeight,
  resolveMeasuredComposerContentHeight,
  shouldShowComposerExpandToggle,
  TOOLBAR_ANIM_MS,
  TOOLBAR_HEIGHT
} from '../input-bar-height.util'

describe('clampInputFrameHeight', () => {
  it('should clamp to 40px single-line capsule minimum when content is shorter than one line', () => {
    expect(INPUT_MIN_HEIGHT).toBe(40)
    expect(clampInputFrameHeight(10, 200)).toBe(INPUT_MIN_HEIGHT)
  })

  it('should clamp unfocused multiline draft preview height cleanly at <= 84px', () => {
    expect(INPUT_MAX_HEIGHT_UNFOCUSED).toBeLessThanOrEqual(84)
    expect(clampInputFrameHeight(240, INPUT_MAX_HEIGHT_UNFOCUSED)).toBe(INPUT_MAX_HEIGHT_UNFOCUSED)
  })

  it('should clamp to maxHeight when content exceeds the cap', () => {
    expect(clampInputFrameHeight(400, 120)).toBe(120)
  })
})

describe('resolveComposerHeight', () => {
  it('should follow content height when collapsed', () => {
    expect(resolveComposerHeight(80, false, 200)).toBe(80)
  })

  it('should lift to default expanded height when expanded and content is short', () => {
    expect(resolveComposerHeight(40, true, 200)).toBe(INPUT_EXPANDED_DEFAULT_HEIGHT)
  })
})

describe('shouldShowComposerExpandToggle', () => {
  it('should keep expand button visible for multiline or long drafts even when unfocused', () => {
    expect(
      shouldShowComposerExpandToggle({
        isFocused: false,
        isExpanded: false,
        text: '第一行\n第二行\n第三行',
        contentHeight: 96
      })
    ).toBe(true)
    expect(
      shouldShowComposerExpandToggle({
        isFocused: false,
        isExpanded: false,
        text: '字'.repeat(37),
        contentHeight: INPUT_MIN_HEIGHT
      })
    ).toBe(true)
  })

  it('should hide expand button for empty or short single-line text regardless of focus', () => {
    expect(
      shouldShowComposerExpandToggle({
        isFocused: true,
        isExpanded: false,
        text: '你好呀',
        contentHeight: INPUT_MIN_HEIGHT
      })
    ).toBe(false)
    expect(
      shouldShowComposerExpandToggle({
        isFocused: false,
        isExpanded: false,
        text: '你好呀',
        contentHeight: INPUT_MIN_HEIGHT
      })
    ).toBe(false)
  })

  it('should show expand button when focused and text has >= 2 lines or > 36 chars', () => {
    expect(
      shouldShowComposerExpandToggle({
        isFocused: true,
        isExpanded: false,
        text: '第一行\n第二行',
        contentHeight: INPUT_MIN_HEIGHT
      })
    ).toBe(true)
    expect(
      shouldShowComposerExpandToggle({
        isFocused: true,
        isExpanded: false,
        text: '字'.repeat(37),
        contentHeight: INPUT_MIN_HEIGHT
      })
    ).toBe(true)
  })

  it('should count surrogate-pair emojis by code points without allocating Array.from', () => {
    expect(
      shouldShowComposerExpandToggle({
        isFocused: true,
        isExpanded: false,
        text: '😀'.repeat(36),
        contentHeight: INPUT_MIN_HEIGHT
      })
    ).toBe(false)
    expect(
      shouldShowComposerExpandToggle({
        isFocused: true,
        isExpanded: false,
        text: '😀'.repeat(37),
        contentHeight: INPUT_MIN_HEIGHT
      })
    ).toBe(true)
  })
})

describe('estimateComposerContentHeight', () => {
  const width = composerContentWidth(390)

  it('should stay on one line when the text is empty', () => {
    expect(estimateComposerContentHeight('', width, 12)).toBe(COMPOSER_LINE_HEIGHT + 12)
  })

  it('should grow with each skill line instead of staying on one line', () => {
    const text = '第一行\n第二行\n第三行\n'
    expect(estimateComposerContentHeight(text, width, 12)).toBe(4 * COMPOSER_LINE_HEIGHT + 12)
  })

  it('should wrap a long line into more than one row', () => {
    const text = '中'.repeat(80)
    expect(estimateComposerContentHeight(text, width, 12)).toBeGreaterThan(
      COMPOSER_LINE_HEIGHT + 12
    )
  })

  it('should account for larger system fontScale when estimating wrapped height', () => {
    const text = '测试自动换行文本'.repeat(4)
    expect(estimateComposerContentHeight(text, width, 16, 1.35)).toBeGreaterThan(
      estimateComposerContentHeight(text, width, 16, 1)
    )
  })

  it('should short-circuit long text estimation once exceeding optional maxHeight cap', () => {
    const huge = '长文段落测试'.repeat(3000)
    const capped = estimateComposerContentHeight(huge, width, 16, 1, 340)
    expect(capped).toBeGreaterThanOrEqual(340)
    expect(capped).toBeLessThan(600)
  })
})

describe('resolveMeasuredComposerContentHeight', () => {
  it('resets to INPUT_MIN_HEIGHT when text is empty even if stale native height arrives', () => {
    expect(
      resolveMeasuredComposerContentHeight({
        text: '',
        nativeContentHeight: 96,
        verticalPadding: 16
      })
    ).toBe(INPUT_MIN_HEIGHT)
  })

  it('trusts native measured height when wrapped text grows taller than estimate', () => {
    expect(
      resolveMeasuredComposerContentHeight({
        text: 'hello supercalifragilistic',
        nativeContentHeight: 62,
        verticalPadding: 16
      })
    ).toBe(62)
  })

  it('enforces explicit newline floor when Android briefly reports single-line height on multiline paste', () => {
    expect(
      resolveMeasuredComposerContentHeight({
        text: '第一行\n第二行\n第三行',
        nativeContentHeight: 36,
        verticalPadding: 16
      })
    ).toBe(3 * COMPOSER_LINE_HEIGHT + 16)
  })
})

describe('resolveExpandedInputMaxHeight', () => {
  it('should cap at the hard top when the window is tall', () => {
    expect(resolveExpandedInputMaxHeight(2000)).toBe(INPUT_MAX_HEIGHT_EXPANDED_CAP)
  })

  it('should use the screen ratio when the window is short', () => {
    expect(resolveExpandedInputMaxHeight(400)).toBe(Math.round(400 * 0.42))
  })
})

describe('toolbar constants', () => {
  it('should have positive natural toolbar height and duration', () => {
    expect(TOOLBAR_HEIGHT).toBeGreaterThan(0)
    expect(TOOLBAR_ANIM_MS).toBeGreaterThan(0)
  })
})
