import { describe, expect, it } from 'vitest'
import fc from 'fast-check'
import {
  applyAlphaToColor,
  completeStreamingMarkdownSlice,
  computeStreamingRevealStep,
  computeStreamingTailAlpha,
  computeTargetRevealRate,
  snapStreamingRevealIndex,
  splitStreamingMarkdownBlocks,
  stepRevealVelocity
} from '../agent-markdown-stream.util'

function isHighSurrogate(code: number): boolean {
  return code >= 0xd800 && code <= 0xdbff
}

function isLowSurrogate(code: number): boolean {
  return code >= 0xdc00 && code <= 0xdfff
}

function countOpenFences(text: string): boolean {
  let inFence = false
  let fenceChar = '`'
  let fenceLen = 3
  for (const line of text.split('\n')) {
    const trimmed = line.trim()
    const match = trimmed.match(/^(`{3,}|~{3,})/)
    if (!match) continue
    const marker = match[1]!
    if (!inFence) {
      inFence = true
      fenceChar = marker[0]!
      fenceLen = marker.length
    } else if (marker[0] === fenceChar && marker.length >= fenceLen) {
      inFence = false
    }
  }
  return inFence
}

const MARKDOWN_ATOMS = [
  '普通中文句子，',
  'Hello world. ',
  '😀',
  '🚀',
  '🎉',
  '👨‍👩‍👧‍👦',
  '**加粗文本**',
  '~~删除线~~',
  '`inline_code`',
  '### 标题\n',
  '[文档](https://example.com/docs)',
  '![示例图](https://example.com/demo.png)',
  '\n```ts\nconst demo = "alice"\n```\n',
  '\n~~~\nblock\n~~~\n',
  '\n\n',
  '- 列表项\n',
  '> 引用内容\n'
] as const

const markdownDocArb = fc
  .array(fc.constantFrom(...MARKDOWN_ATOMS), { minLength: 0, maxLength: 18 })
  .map((parts) => parts.join(''))

describe('agent-markdown-stream fast-check properties', () => {
  it('snapStreamingRevealIndex stays in bounds, never splits valid UTF-16 surrogate pairs, and converges monotonically', () => {
    fc.assert(
      fc.property(markdownDocArb, fc.integer({ min: -5, max: 300 }), (doc, rawTarget) => {
        const snapped = snapStreamingRevealIndex(doc, rawTarget)
        expect(snapped).toBeGreaterThanOrEqual(0)
        expect(snapped).toBeLessThanOrEqual(doc.length)

        // 绝不把合法 UTF-16 代理对（如 Emoji）一分为二
        if (snapped > 0 && snapped < doc.length) {
          const prevCode = doc.charCodeAt(snapped - 1)
          const currCode = doc.charCodeAt(snapped)
          expect(isHighSurrogate(prevCode) && isLowSurrogate(currCode)).toBe(false)
        }
      }),
      { numRuns: 250 }
    )

    // 迭代推进必须单调递增并在有限步收敛到 doc.length
    fc.assert(
      fc.property(markdownDocArb, fc.boolean(), (doc, isStreaming) => {
        let cursor = 0
        let guard = 0
        while (cursor < doc.length && guard <= doc.length + 5) {
          const step = computeStreamingRevealStep(doc.length - cursor, isStreaming)
          const next = snapStreamingRevealIndex(doc, cursor + step, cursor)
          expect(next).toBeGreaterThan(cursor)
          expect(next).toBeLessThanOrEqual(doc.length)
          if (next > 0 && next < doc.length) {
            expect(
              isHighSurrogate(doc.charCodeAt(next - 1)) && isLowSurrogate(doc.charCodeAt(next))
            ).toBe(false)
          }
          cursor = next
          guard += 1
        }
        expect(cursor).toBe(doc.length)
      }),
      { numRuns: 150 }
    )
  })

  it('completeStreamingMarkdownSlice always closes open code fences on partial slices and is identity when complete', () => {
    fc.assert(
      fc.property(markdownDocArb, fc.nat({ max: 250 }), (doc, rawCut) => {
        const cut = snapStreamingRevealIndex(doc, rawCut)
        const slice = doc.slice(0, cut)

        expect(completeStreamingMarkdownSlice(slice, false)).toBe(slice)

        const completed = completeStreamingMarkdownSlice(slice, true)
        expect(completed.startsWith(slice)).toBe(true)
        // 补全后的流式切片绝不允许存在未闭合的代码围栏
        expect(countOpenFences(completed)).toBe(false)
      }),
      { numRuns: 250 }
    )
  })

  it('splitStreamingMarkdownBlocks never splits inside balanced code fences and preserves all non-blank content', () => {
    fc.assert(
      fc.property(markdownDocArb, (doc) => {
        const blocks = splitStreamingMarkdownBlocks(doc)
        if (doc === '') {
          expect(blocks).toEqual([])
          return
        }
        expect(blocks.length).toBeGreaterThanOrEqual(1)
        // 若原文所有代码围栏都闭合，则拆分后的每个块内代码围栏也都必须闭合
        if (!countOpenFences(doc)) {
          for (const block of blocks) {
            expect(countOpenFences(block)).toBe(false)
          }
        }
        const originalNonBlank = doc
          .split('\n')
          .filter((l) => l.trim() !== '')
          .join('\n')
        const splitNonBlank = blocks
          .join('\n')
          .split('\n')
          .filter((l) => l.trim() !== '')
          .join('\n')
        expect(splitNonBlank).toBe(originalNonBlank)
      }),
      { numRuns: 200 }
    )
  })

  it('keeps reveal rate, velocity, tail alpha, and alpha color formatting finite and bounded', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: -10, max: 5000 }),
        fc.boolean(),
        fc.double({ min: 0, max: 500, noNaN: true }),
        fc.double({ min: 0, max: 2, noNaN: true }),
        (backlog, isStreaming, prevRate, dtSec) => {
          const targetRate = computeTargetRevealRate(backlog, isStreaming)
          expect(Number.isFinite(targetRate)).toBe(true)
          expect(targetRate).toBeGreaterThanOrEqual(0)
          expect(targetRate).toBeLessThanOrEqual(340)

          const nextVel = stepRevealVelocity(prevRate, targetRate, dtSec)
          expect(Number.isFinite(nextVel)).toBe(true)
          expect(nextVel).toBeGreaterThanOrEqual(0)
        }
      ),
      { numRuns: 200 }
    )

    fc.assert(
      fc.property(
        fc.integer({ min: -5, max: 60 }),
        fc.integer({ min: -5, max: 60 }),
        fc.constantFrom('#fff', '#1a2b3c', '#1a2b3c80', 'rgb(10, 20, 30)', 'rgba(10, 20, 30, 0.5)'),
        (offset, maxTail, color) => {
          const alpha = computeStreamingTailAlpha(offset, maxTail)
          expect(alpha).toBeGreaterThanOrEqual(0.08)
          expect(alpha).toBeLessThanOrEqual(1)
          const formatted = applyAlphaToColor(color, alpha)
          expect(typeof formatted).toBe('string')
          expect(formatted.length).toBeGreaterThan(0)
        }
      ),
      { numRuns: 150 }
    )
  })
})
