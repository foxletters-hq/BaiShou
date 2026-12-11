import { existsSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { Tiktoken } from 'js-tiktoken/lite'
import cl100kBase from 'js-tiktoken/ranks/cl100k_base'
import { describe, expect, it } from 'vitest'
import {
  CHUNK_OVERLAP_TOKENS,
  countCl100kTokens,
  EMBEDDING_CHUNKER_ID,
  MAX_CHUNK_TOKENS,
  normalizeEmbeddingVector,
  SHORT_TEXT_FAST_PATH_CHARS,
  splitTextIntoChunks
} from '../embedding-chunk'

const chunkDir = join(dirname(fileURLToPath(import.meta.url)), '..')
const desktopSrc = readFileSync(join(chunkDir, 'embedding-chunk.ts'), 'utf8')
const nativePath = join(chunkDir, 'embedding-chunk.native.ts')

function textBetweenTokens(minExclusive: number, maxInclusive: number): string {
  const enc = new Tiktoken(cl100kBase)
  let lo = 1
  let hi = maxInclusive * 4
  while (lo <= hi) {
    const mid = Math.floor((lo + hi) / 2)
    const text = 'word '.repeat(mid)
    const count = enc.encode(text).length
    if (count <= minExclusive) lo = mid + 1
    else if (count > maxInclusive) hi = mid - 1
    else return text
  }
  throw new Error(`cannot build text in (${minExclusive}, ${maxInclusive}] tokens`)
}

describe('embedding-chunk Markdown structure-aware splitter', () => {
  it('should use pure JS js-tiktoken cl100k_base with 480/64 window on desktop and mobile', () => {
    expect(MAX_CHUNK_TOKENS).toBe(480)
    expect(CHUNK_OVERLAP_TOKENS).toBe(64)
    expect(SHORT_TEXT_FAST_PATH_CHARS).toBe(200)
    expect(EMBEDDING_CHUNKER_ID).toBe('tiktoken-md-480-64')
    expect(desktopSrc).toContain("from 'js-tiktoken/lite'")
    expect(desktopSrc).toContain("from 'js-tiktoken/ranks/cl100k_base'")
    expect(desktopSrc).not.toContain("from 'tiktoken'")
    expect(desktopSrc).not.toContain('CHARS_PER_TOKEN')
    expect(existsSync(nativePath)).toBe(false)
  })

  it('should take fast path for short text under 200 chars', () => {
    const text = '今天去公园散步，天气很舒服。'
    expect(text.length).toBeLessThan(SHORT_TEXT_FAST_PATH_CHARS)
    const chunks = splitTextIntoChunks(text)
    expect(chunks).toEqual([{ index: 0, text }])
  })

  it('should keep text within MAX_CHUNK_TOKENS in one chunk', () => {
    const text = textBetweenTokens(260, MAX_CHUNK_TOKENS)
    expect(countCl100kTokens(text)).toBeLessThanOrEqual(MAX_CHUNK_TOKENS)
    const chunks = splitTextIntoChunks(text)
    expect(chunks).toHaveLength(1)
    expect(chunks[0]?.text).toBe(text)
  })

  it('should avoid leaving orphan headings at the end of a chunk', () => {
    const intro = '今天整理了项目结构并复盘了检索链路。'.repeat(28)
    const detail = '新的分块策略会保护标题与上下文。'.repeat(28)
    const md = `# 复盘总览\n\n${intro}\n\n## 详细设计\n\n${detail}`
    const chunks = splitTextIntoChunks(md)
    expect(chunks.length).toBeGreaterThan(1)
    for (const chunk of chunks) {
      const lastLine = chunk.text.trim().split('\n').at(-1) ?? ''
      expect(lastLine).not.toMatch(/^#{1,6}\s+/)
    }
  })

  it('should keep fenced code blocks intact when they fit in one chunk', () => {
    const filler = '普通正文记录内容。'.repeat(40)
    const code = '```ts\nfunction greet(name: string) {\n  return `hello ${name}`\n}\n```'
    const md = `${filler}\n\n${code}\n\n${filler}`
    const chunks = splitTextIntoChunks(md)
    expect(chunks.length).toBeGreaterThan(1)
    expect(chunks.some((c) => c.text.includes(code))).toBe(true)
  })

  it('should preserve markdown table header when splitting an oversized table', () => {
    const header = '| 日期 | 项目 | 备注 |\n| --- | --- | --- |'
    const rows = Array.from(
      { length: 40 },
      (_, idx) =>
        `| 2026-09-${String((idx % 28) + 1).padStart(2, '0')} | 记录条目_${idx} | 详细说明文本内容_${idx} |`
    )
    const table = `${header}\n${rows.join('\n')}`
    const chunks = splitTextIntoChunks(table)
    expect(chunks.length).toBeGreaterThan(1)
    for (const chunk of chunks) {
      expect(chunk.text).toContain('| 日期 | 项目 | 备注 |')
    }
  })

  it('should split long emoji strings without breaking UTF-16 surrogate pairs', () => {
    const emojiWall = '🎉🚀🌿'.repeat(260)
    const chunks = splitTextIntoChunks(emojiWall)
    expect(chunks.length).toBeGreaterThan(1)
    for (const chunk of chunks) {
      // 检查无孤立高低代理码元
      expect(chunk.text).not.toMatch(
        /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/
      )
    }
  })

  it('should reject empty, zero-norm, NaN, and Infinity vectors in normalizeEmbeddingVector', () => {
    expect(() => normalizeEmbeddingVector([])).toThrow()
    expect(() => normalizeEmbeddingVector([0, 0, 0])).toThrow(/zero-norm/i)
    expect(() => normalizeEmbeddingVector([1, Number.NaN, 0])).toThrow(/non-finite/i)
    expect(() => normalizeEmbeddingVector([1, Number.POSITIVE_INFINITY])).toThrow(/non-finite/i)
    expect(() => normalizeEmbeddingVector([1, Number.NEGATIVE_INFINITY])).toThrow(/non-finite/i)
    const unit = normalizeEmbeddingVector([3, 4])
    expect(unit[0]).toBeCloseTo(0.6, 5)
    expect(unit[1]).toBeCloseTo(0.8, 5)
  })
})
