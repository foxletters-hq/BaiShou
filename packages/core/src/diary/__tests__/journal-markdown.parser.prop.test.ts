import * as fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import type { Diary, UpdateDiaryInput } from '@baishou/shared'
import { getPbtParams } from '../../__tests__/pbt.helper'
import { mergeDiariesOnDateJump } from '../diary-merge.util'
import {
  extractAttachmentMediaPathsFromMarkdown,
  normalizeJournalBody,
  parseJournalMarkdown,
  splitJournalFrontmatter
} from '../journal-markdown.parser'

const dateStrArb = fc
  .tuple(
    fc.integer({ min: 2020, max: 2030 }),
    fc.integer({ min: 1, max: 12 }),
    fc.integer({ min: 1, max: 28 })
  )
  .map(([y, m, d]) => `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`)

const safeMetaValueArb = fc.stringMatching(/^[a-zA-Z0-9\u4e00-\u9fa5_-]{1,12}$/)
const safeTagArb = fc.stringMatching(/^[a-zA-Z0-9\u4e00-\u9fa5_-]{1,10}$/)

// 正文可含水平分割线 ---、多段文本、中文与刻意保留的末尾换行，但不以纯空白开头
const journalBodyArb = fc
  .tuple(
    fc.array(
      fc.constantFrom(
        '今天记录一些想法',
        '---',
        '### 小节标题',
        '普通段落内容 123',
        '- 列表项 A',
        '引用 > 片段'
      ),
      { minLength: 0, maxLength: 6 }
    ),
    fc.constantFrom('', '\n', '\n\n')
  )
  .map(([lines, trailing]) => (lines.length === 0 ? '' : `${lines.join('\n')}${trailing}`))

describe('journal-markdown.parser (property-based)', () => {
  it('round-trips frontmatter metadata and body across BOM, CRLF/LF, tags formats and horizontal rules in body', () => {
    fc.assert(
      fc.property(
        fc.record({
          id: fc.integer({ min: 1, max: 1_000_000 }),
          date: dateStrArb,
          weather: fc.option(safeMetaValueArb, { nil: undefined }),
          location: fc.option(safeMetaValueArb, { nil: undefined }),
          locationDetail: fc.option(safeMetaValueArb, { nil: undefined }),
          isFavorite: fc.boolean(),
          tags: fc.uniqueArray(safeTagArb, { minLength: 0, maxLength: 5 }),
          body: journalBodyArb,
          withBom: fc.boolean(),
          useCrlf: fc.boolean(),
          yamlListTags: fc.boolean()
        }),
        (spec) => {
          const eol = spec.useCrlf ? '\r\n' : '\n'
          const fmLines: string[] = ['---', `id: ${spec.id}`, `date: ${spec.date}`]
          if (spec.weather) fmLines.push(`weather: ${spec.weather}`)
          if (spec.location) fmLines.push(`location: ${spec.location}`)
          if (spec.locationDetail) fmLines.push(`location_detail: ${spec.locationDetail}`)
          fmLines.push(`is_favorite: ${spec.isFavorite ? 'true' : 'false'}`)
          if (spec.tags.length > 0) {
            if (spec.yamlListTags) {
              fmLines.push('tags:')
              for (const tag of spec.tags) {
                fmLines.push(`  - "${tag}"`)
              }
            } else {
              fmLines.push(`tags: [${spec.tags.join(', ')}]`)
            }
          }
          fmLines.push('---')

          const prefix = spec.withBom ? '\uFEFF' : ''
          const raw =
            spec.body.length > 0
              ? `${prefix}${fmLines.join(eol)}${eol}${spec.body}`
              : `${prefix}${fmLines.join(eol)}`

          const parsed = parseJournalMarkdown(raw, '2026-01-01')
          expect(parsed).not.toBeNull()
          expect(parsed!.id).toBe(spec.id)
          expect(parsed!.date).toBe(spec.date)
          expect(parsed!.weather).toBe(spec.weather)
          expect(parsed!.location).toBe(spec.location)
          expect(parsed!.locationDetail).toBe(spec.locationDetail)
          expect(parsed!.isFavorite).toBe(spec.isFavorite)
          expect(parsed!.tags).toEqual(spec.tags)
          expect(parsed!.content).toBe(normalizeJournalBody(spec.body))
          expect(Number.isNaN(parsed!.createdAt.getTime())).toBe(false)
          expect(Number.isNaN(parsed!.updatedAt.getTime())).toBe(false)
        }
      ),
      getPbtParams({ numRuns: 120 })
    )
  })

  it('extracts deduplicated attachment media paths and ignores non-attachment image links', () => {
    const fileStemArb = fc.stringMatching(/^[a-zA-Z0-9_-]{1,12}$/)
    const extArb = fc.constantFrom('png', 'jpg', 'webp')

    fc.assert(
      fc.property(
        fc.uniqueArray(fc.tuple(fileStemArb, extArb), {
          selector: ([stem, ext]) => `${stem}.${ext}`,
          minLength: 0,
          maxLength: 6
        }),
        fc.array(fc.constantFrom('https://example.com/a.png', '/tmp/other.jpg', 'images/pic.png'), {
          minLength: 0,
          maxLength: 3
        }),
        (attachments, nonAttachments) => {
          const expected = attachments.map(([stem, ext]) => `attachment/${stem}.${ext}`)
          const mdLines: string[] = []
          expected.forEach((rel, i) => {
            if (i % 3 === 0) {
              mdLines.push(`![pic](./${rel} =300x)`)
              // 故意重复一次，验证去重
              mdLines.push(`![dup](${rel})`)
            } else if (i % 3 === 1) {
              mdLines.push(`![angle](<${rel}>)`)
            } else {
              mdLines.push(`![plain](${rel})`)
            }
          })
          for (const url of nonAttachments) {
            mdLines.push(`![ext](${url})`)
          }

          const extracted = extractAttachmentMediaPathsFromMarkdown(mdLines.join('\n'))
          expect(extracted).toEqual(expected)
          expect(new Set(extracted).size).toBe(extracted.length)
          expect(extracted.every((p) => p.startsWith('attachment/'))).toBe(true)
        }
      ),
      getPbtParams()
    )
  })

  it('never throws, never produces NaN id or Invalid Date on arbitrary malformed markdown inputs', () => {
    const malformedArb = fc.oneof(
      fc.string({ minLength: 0, maxLength: 200 }),
      fc
        .tuple(
          fc.constantFrom('', '\uFEFF', '  \n'),
          fc.string({ minLength: 0, maxLength: 80 }),
          fc.constantFrom('\n---\n', '\r\n---\r\n', '\n---inline', '\n---', ''),
          fc.string({ minLength: 0, maxLength: 80 })
        )
        .map(([bom, meta, close, body]) => `${bom}---\n${meta}${close}${body}`),
      fc
        .tuple(
          fc.constantFrom('abc', 'Infinity', 'NaN', '12x', ''),
          fc.constantFrom('not-a-date', '2026-99-99', ''),
          fc.constantFrom('{broken', '[]', '"str"'),
          fc.string({ minLength: 0, maxLength: 60 })
        )
        .map(
          ([badId, badDate, badJson, body]) =>
            `---\nid: ${badId}\ndate: ${badDate}\nmediaPaths: ${badJson}\ntag_colors: ${badJson}\ncreatedAt: ${badDate}\n---\n${body}`
        )
    )

    fc.assert(
      fc.property(malformedArb, dateStrArb, (raw, fallbackDate) => {
        expect(() => splitJournalFrontmatter(raw)).not.toThrow()
        const parsed = parseJournalMarkdown(raw, fallbackDate)
        expect(parsed).not.toBeNull()
        expect(Number.isFinite(parsed!.id)).toBe(true)
        expect(Number.isNaN(parsed!.createdAt.getTime())).toBe(false)
        expect(Number.isNaN(parsed!.updatedAt.getTime())).toBe(false)
        expect(Array.isArray(parsed!.tags)).toBe(true)
        expect(Array.isArray(parsed!.mediaPaths)).toBe(true)
      }),
      getPbtParams({ numRuns: 150 })
    )
  })
})

describe('mergeDiariesOnDateJump (property-based)', () => {
  it('preserves both contents, deduplicates union of tags, and falls back metadata to target', () => {
    const textArb = fc.stringMatching(/^[a-zA-Z0-9\u4e00-\u9fa5 ]{0,20}$/)

    fc.assert(
      fc.property(
        textArb,
        textArb,
        fc.array(safeTagArb, { maxLength: 5 }),
        fc.array(safeTagArb, { maxLength: 5 }),
        fc.option(safeMetaValueArb, { nil: undefined }),
        fc.option(safeMetaValueArb, { nil: undefined }),
        fc.option(fc.boolean(), { nil: undefined }),
        fc.boolean(),
        (
          targetText,
          sourceText,
          targetTags,
          sourceTags,
          sourceWeather,
          targetWeather,
          srcFav,
          tgtFav
        ) => {
          const target: Diary = {
            id: 1,
            date: new Date('2026-05-01T00:00:00.000Z'),
            content: targetText,
            tags: targetTags.join(','),
            weather: targetWeather,
            isFavorite: tgtFav,
            mediaPaths: [],
            createdAt: new Date('2026-05-01T00:00:00.000Z'),
            updatedAt: new Date('2026-05-01T00:00:00.000Z')
          } as Diary

          const source: UpdateDiaryInput = {
            content: sourceText,
            tags: sourceTags.join(','),
            weather: sourceWeather,
            isFavorite: srcFav
          }

          mergeDiariesOnDateJump(source, target)

          const expectedOld = targetText.trimEnd()
          const expectedNew = sourceText.trimEnd()
          expect(source.content).toBe(
            expectedOld ? `${expectedOld}\n\n${expectedNew}` : expectedNew
          )

          const resultTags = String(source.tags || '')
            .split(',')
            .filter(Boolean)
          const expectedTagSet = new Set([...targetTags, ...sourceTags])
          expect(new Set(resultTags)).toEqual(expectedTagSet)
          expect(resultTags.length).toBe(expectedTagSet.size)

          expect(source.weather).toBe(sourceWeather ?? targetWeather)
          expect(source.isFavorite).toBe(srcFav ?? tgtFav)
        }
      ),
      getPbtParams()
    )
  })
})
