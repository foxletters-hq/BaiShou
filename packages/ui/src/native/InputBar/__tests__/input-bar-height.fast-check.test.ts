import { performance } from 'node:perf_hooks'
import { describe, expect, it } from 'vitest'
import fc from 'fast-check'
import {
  COMPOSER_LINE_HEIGHT,
  COMPOSER_TEXT_CHAR_WIDTH,
  EXPAND_TOGGLE_CHAR_THRESHOLD,
  INPUT_MIN_HEIGHT,
  clampInputFrameHeight,
  estimateComposerContentHeight,
  resolveMeasuredComposerContentHeight,
  shouldShowComposerExpandToggle
} from '../input-bar-height.util'

/** Naive reference implementation matching the original split('\n') + for..of code-point scan */
function referenceEstimateComposerContentHeight(
  text: string,
  contentWidth: number,
  verticalPadding = 16,
  fontScale = 1
): number {
  const safeScale = Math.max(0.85, Math.min(2, Number.isFinite(fontScale) ? fontScale : 1))
  const effectiveCharWidth = COMPOSER_TEXT_CHAR_WIDTH * safeScale
  const effectiveLineHeight = COMPOSER_LINE_HEIGHT * safeScale
  const charsPerLine = Math.max(
    1,
    Math.floor(Math.max(contentWidth, effectiveCharWidth) / effectiveCharWidth)
  )
  const paragraphs = text.length === 0 ? [''] : text.split('\n')
  let lines = 0
  for (const paragraph of paragraphs) {
    let units = 0
    for (const ch of paragraph) {
      const code = ch.codePointAt(0) ?? 0
      units += code <= 0x007f ? 0.58 : 1
    }
    lines += Math.max(1, Math.ceil(units / charsPerLine))
  }
  return Math.ceil(lines * effectiveLineHeight + verticalPadding)
}

function referenceResolveMeasuredComposerContentHeight(params: {
  text: string
  nativeContentHeight: number
  verticalPadding: number
  fontScale?: number
}): number {
  const { text, nativeContentHeight, verticalPadding, fontScale = 1 } = params
  if (text.length === 0) return INPUT_MIN_HEIGHT
  const safeScale = Math.max(0.85, Math.min(2, Number.isFinite(fontScale) ? fontScale : 1))
  const explicitLines = text.split('\n').length
  const explicitMinHeight = Math.ceil(
    explicitLines * COMPOSER_LINE_HEIGHT * safeScale + verticalPadding
  )
  const safeNative =
    Number.isFinite(nativeContentHeight) && nativeContentHeight > 0 ? nativeContentHeight : 0
  return Math.max(INPUT_MIN_HEIGHT, safeNative, explicitMinHeight)
}

function referenceShouldShowExpandToggle(params: {
  isExpanded: boolean
  text: string
  contentHeight: number
}): boolean {
  const { isExpanded, text, contentHeight } = params
  if (isExpanded) return true
  if (text.includes('\n')) return true
  if (Array.from(text).length > EXPAND_TOGGLE_CHAR_THRESHOLD) return true
  return contentHeight >= INPUT_MIN_HEIGHT + COMPOSER_LINE_HEIGHT - 4
}

const composerTextArb = fc
  .array(
    fc.oneof(
      { weight: 4, arbitrary: fc.constantFrom('a', 'W', '0', ' ', '\t', '\r', '.', '/') },
      { weight: 3, arbitrary: fc.constantFrom('中', '白', '守', '，', '。', 'あ', '한') },
      { weight: 2, arbitrary: fc.constantFrom('😀', '🎉', '🦊', '🚀') },
      { weight: 2, arbitrary: fc.constant('\n') },
      { weight: 1, arbitrary: fc.constantFrom('\uD83D', '\uDE00') }
    ),
    { minLength: 0, maxLength: 160 }
  )
  .map((parts) => parts.join(''))

describe('input-bar-height.util fast-check equivalence against naive reference', () => {
  it('estimateComposerContentHeight matches naive split+codepoint reference 100% across 350 random texts/widths/scales (and maxHeight early-exit is exact after clamp)', () => {
    fc.assert(
      fc.property(
        composerTextArb,
        fc.integer({ min: 10, max: 600 }),
        fc.integer({ min: 0, max: 40 }),
        fc.oneof(
          fc.double({ min: 0.5, max: 2.5, noNaN: true }),
          fc.constant(Number.NaN),
          fc.constant(1)
        ),
        fc.integer({ min: 40, max: 420 }),
        (text, contentWidth, verticalPadding, fontScale, maxHeight) => {
          const refUnbounded = referenceEstimateComposerContentHeight(
            text,
            contentWidth,
            verticalPadding,
            fontScale
          )
          const actualUnbounded = estimateComposerContentHeight(
            text,
            contentWidth,
            verticalPadding,
            fontScale
          )
          expect(actualUnbounded).toBe(refUnbounded)

          const actualBounded = estimateComposerContentHeight(
            text,
            contentWidth,
            verticalPadding,
            fontScale,
            maxHeight
          )
          // When maxHeight is provided for early-exit, clamped frame height MUST be 100% identical to clamping the unbounded estimate!
          expect(clampInputFrameHeight(actualBounded, maxHeight)).toBe(
            clampInputFrameHeight(refUnbounded, maxHeight)
          )
          // And whenever unbounded height <= maxHeight, bounded height must match unbounded height verbatim
          if (refUnbounded <= maxHeight) {
            expect(actualBounded).toBe(refUnbounded)
          }
        }
      ),
      { numRuns: 350, seed: 20261210 }
    )
  })

  it('resolveMeasuredComposerContentHeight and shouldShowComposerExpandToggle match naive split/Array.from references across 350 runs', () => {
    fc.assert(
      fc.property(
        composerTextArb,
        fc.double({ min: -10, max: 600, noNaN: false }),
        fc.integer({ min: 0, max: 32 }),
        fc.double({ min: 0.7, max: 2.2, noNaN: true }),
        fc.boolean(),
        fc.integer({ min: 20, max: 120 }),
        (text, nativeHeight, verticalPadding, fontScale, isExpanded, contentHeight) => {
          expect(
            resolveMeasuredComposerContentHeight({
              text,
              nativeContentHeight: nativeHeight,
              verticalPadding,
              fontScale
            })
          ).toBe(
            referenceResolveMeasuredComposerContentHeight({
              text,
              nativeContentHeight: nativeHeight,
              verticalPadding,
              fontScale
            })
          )

          expect(
            shouldShowComposerExpandToggle({
              isExpanded,
              text,
              contentHeight
            })
          ).toBe(
            referenceShouldShowExpandToggle({
              isExpanded,
              text,
              contentHeight
            })
          )
        }
      ),
      { numRuns: 350, seed: 20261211 }
    )
  })

  it('benchmarks estimateComposerContentHeight on 200KB giant pasted input with maxHeight short-circuit', () => {
    const hugePrompt = '这是一段超长粘贴提示词段落 with ASCII & emoji 🎉\n'.repeat(4_000)
    expect(hugePrompt.length).toBeGreaterThan(140_000)

    const tUncappedStart = performance.now()
    const uncapped = estimateComposerContentHeight(hugePrompt, 300, 16, 1)
    const uncappedMs = performance.now() - tUncappedStart

    const tCappedStart = performance.now()
    const capped = estimateComposerContentHeight(hugePrompt, 300, 16, 1, 360)
    const cappedMs = performance.now() - tCappedStart

    expect(clampInputFrameHeight(capped, 360)).toBe(clampInputFrameHeight(uncapped, 360))
    expect(capped).toBeGreaterThanOrEqual(360)
    expect(cappedMs).toBeLessThan(20)

    console.info(
      JSON.stringify({
        benchmark: 'InputBar-200KB-Height',
        chars: hugePrompt.length,
        uncappedHeight: uncapped,
        uncappedMs: Number(uncappedMs.toFixed(3)),
        cappedHeight: capped,
        cappedMs: Number(cappedMs.toFixed(3))
      })
    )
  })
})
