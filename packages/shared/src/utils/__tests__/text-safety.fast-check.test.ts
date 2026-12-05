import { describe, expect, it } from 'vitest'
import fc from 'fast-check'
import {
  hasUnpairedSurrogates,
  sanitizeSurrogatesDeep,
  sanitizeUnpairedSurrogates,
  truncateTextSafe
} from '../text-safety.util'

const HIGH_SURROGATE_MIN = 0xd800
const HIGH_SURROGATE_MAX = 0xdbff
const LOW_SURROGATE_MIN = 0xdc00
const LOW_SURROGATE_MAX = 0xdfff

function isHigh(code: number): boolean {
  return code >= HIGH_SURROGATE_MIN && code <= HIGH_SURROGATE_MAX
}

function isLow(code: number): boolean {
  return code >= LOW_SURROGATE_MIN && code <= LOW_SURROGATE_MAX
}

/** Simple character-by-character reference oracle for lone surrogates */
function referenceSanitizeString(text: string): string {
  const out: string[] = []
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i)
    if (isHigh(c)) {
      if (i + 1 < text.length && isLow(text.charCodeAt(i + 1))) {
        out.push(text.slice(i, i + 2))
        i += 1
      } else {
        out.push('\uFFFD')
      }
    } else if (isLow(c)) {
      out.push('\uFFFD')
    } else {
      out.push(text[i]!)
    }
  }
  return out.join('')
}

/** Arbitrary string mixing ASCII, CJK, valid emoji surrogate pairs, lone high surrogates, and lone low surrogates */
const dirtyStringArb = fc
  .array(
    fc.oneof(
      { weight: 4, arbitrary: fc.constantFrom('a', 'Z', '0', ' ', '\n', '中', '白', '守') },
      { weight: 2, arbitrary: fc.constantFrom('😀', '🎉', '🦊', '🌸', '🚀', '𝄞') },
      {
        weight: 2,
        arbitrary: fc
          .integer({ min: HIGH_SURROGATE_MIN, max: HIGH_SURROGATE_MAX })
          .map((c) => String.fromCharCode(c))
      },
      {
        weight: 2,
        arbitrary: fc
          .integer({ min: LOW_SURROGATE_MIN, max: LOW_SURROGATE_MAX })
          .map((c) => String.fromCharCode(c))
      }
    ),
    { minLength: 0, maxLength: 32 }
  )
  .map((arr) => arr.join(''))

const cleanStringArb = fc
  .array(fc.constantFrom('a', 'b', '1', ' ', '\n', '中', '文', '😀', '🎉', '🦊', '🌸', '𝄞'), {
    minLength: 0,
    maxLength: 24
  })
  .map((arr) => arr.join(''))

describe('text-safety.util fast-check formal properties', () => {
  it('matches naive oracle across 400 random strings containing mixed ASCII/CJK/Emoji/lone surrogates and preserves reference on clean strings', () => {
    fc.assert(
      fc.property(dirtyStringArb, (text) => {
        const expected = referenceSanitizeString(text)
        const actual = sanitizeUnpairedSurrogates(text)
        expect(actual).toBe(expected)
        expect(hasUnpairedSurrogates(actual)).toBe(false)
        expect(hasUnpairedSurrogates(text)).toBe(expected !== text)
        if (expected === text) {
          expect(Object.is(actual, text)).toBe(true)
        }
        // Sanitized output must never contain escaped unpaired surrogates in JSON
        const json = JSON.stringify(actual)
        expect(hasUnpairedSurrogates(JSON.parse(json) as string)).toBe(false)
      }),
      { numRuns: 400, seed: 20261206 }
    )
  })

  it('truncateTextSafe never splits a valid surrogate pair and preserves clean prefix semantics', () => {
    fc.assert(
      fc.property(
        cleanStringArb,
        fc.integer({ min: -2, max: 40 }),
        fc.constantFrom('', '…', '\n…[截断]'),
        (text, maxLength, suffix) => {
          const out = truncateTextSafe(text, maxLength, suffix)
          expect(hasUnpairedSurrogates(out)).toBe(false)
          if (!text) {
            expect(out).toBe(text)
          } else if (maxLength <= 0) {
            expect(out).toBe(suffix)
          } else if (text.length <= maxLength) {
            expect(out).toBe(text)
          } else {
            expect(out.endsWith(suffix)).toBe(true)
            const body = suffix ? out.slice(0, out.length - suffix.length) : out
            expect(body.length).toBeLessThanOrEqual(maxLength)
            expect(text.startsWith(body)).toBe(true)
          }
        }
      ),
      { numRuns: 400, seed: 20261207 }
    )
  })

  it('sanitizeSurrogatesDeep preserves exact COW reference identity on clean trees (including NaN, -0, Date, Uint8Array, null-proto) and surgically clones only dirty paths', () => {
    const cleanLeafArb = fc.oneof(
      cleanStringArb,
      fc.integer(),
      fc.double(), // intentionally includes NaN and -0!
      fc.boolean(),
      fc.constant(null),
      fc.constant(undefined),
      fc.constant(new Date(1_700_000_000_000)),
      fc.constant(new Uint8Array([1, 2, 3]))
    )

    const cleanTreeArb = fc.letrec((tie) => ({
      node: fc.oneof(
        { weight: 3, arbitrary: cleanLeafArb },
        { weight: 1, arbitrary: fc.array(tie('node'), { maxLength: 4 }) },
        {
          weight: 1,
          arbitrary: fc.dictionary(fc.constantFrom('a', 'b', 'text', 'meta'), tie('node'), {
            maxKeys: 4
          })
        }
      )
    })).node

    // Property A: 100% clean tree (even with NaN / Date / Uint8Array) MUST return the EXACT same reference!
    fc.assert(
      fc.property(cleanTreeArb, (tree) => {
        const result = sanitizeSurrogatesDeep(tree)
        expect(Object.is(result, tree)).toBe(true)
      }),
      { numRuns: 300, seed: 20261208 }
    )

    // Property B: Mixed tree with clean sibling branch & dirty sibling branch:
    // clean sibling MUST keep exact object reference, dirty branch MUST be sanitized, null-prototype preserved!
    fc.assert(
      fc.property(
        dirtyStringArb,
        cleanStringArb,
        fc.boolean(),
        (maybeDirty, cleanStr, useNullProto) => {
          const cleanSibling = { nested: [cleanStr, Number.NaN, { ok: '😀' }] }
          const dirtyChild: Record<string, unknown> = useNullProto ? Object.create(null) : {}
          dirtyChild.text = maybeDirty
          dirtyChild.untouched = cleanSibling
          const root = {
            cleanBranch: cleanSibling,
            dirtyBranch: dirtyChild,
            list: [cleanSibling, maybeDirty]
          }

          const out = sanitizeSurrogatesDeep(root)
          const expectedStr = referenceSanitizeString(maybeDirty)
          const wasDirty = expectedStr !== maybeDirty

          expect(out.dirtyBranch.text).toBe(expectedStr)
          expect(out.list[1]).toBe(expectedStr)
          // Clean sibling branch MUST keep exact same reference regardless of dirty sibling!
          expect(out.cleanBranch).toBe(cleanSibling)
          expect(out.dirtyBranch.untouched).toBe(cleanSibling)
          expect(out.list[0]).toBe(cleanSibling)

          if (!wasDirty) {
            expect(out).toBe(root)
            expect(out.dirtyBranch).toBe(dirtyChild)
            expect(out.list).toBe(root.list)
          } else {
            expect(out).not.toBe(root)
            expect(out.dirtyBranch).not.toBe(dirtyChild)
            expect(Object.getPrototypeOf(out.dirtyBranch)).toBe(
              useNullProto ? null : Object.prototype
            )
          }
        }
      ),
      { numRuns: 300, seed: 20261209 }
    )
  })
})
