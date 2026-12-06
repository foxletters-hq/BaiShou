import { Tiktoken } from 'js-tiktoken/lite'
import cl100kBase from 'js-tiktoken/ranks/cl100k_base'
import type { ChunkResult } from './embedding.types'

/** 两端共用纯 JS cl100k_base Markdown 结构感知递归切片，避免手机无法加载 WASM 分词。 */

export const MAX_CHUNK_TOKENS = 480
export const CHUNK_OVERLAP_TOKENS = 64
export const SHORT_TEXT_FAST_PATH_CHARS = 200
export const EMBEDDING_CHUNKER_ID = `tiktoken-md-${MAX_CHUNK_TOKENS}-${CHUNK_OVERLAP_TOKENS}`

const HEADING_LINE_RE = /^#{1,6}\s+\S/
const FENCE_OPEN_RE = /^ {0,3}(`{3,}|~{3,})/
const TABLE_LINE_RE = /^\|.*\|$/
const TABLE_SEP_RE = /^\|(?:\s*:?-{3,}:?\s*\|)+\s*$/

let encoder: Tiktoken | null = null

function getCl100kEncoder(): Tiktoken {
  if (!encoder) encoder = new Tiktoken(cl100kBase)
  return encoder
}

export function countCl100kTokens(text: string): number {
  if (!text) return 0
  return getCl100kEncoder().encode(text).length
}

interface MarkdownBlock {
  kind: 'heading' | 'code' | 'table' | 'paragraph'
  text: string
}

function parseMarkdownBlocks(text: string): MarkdownBlock[] {
  const lines = text.split('\n')
  const blocks: MarkdownBlock[] = []
  let i = 0

  while (i < lines.length) {
    const line = lines[i]!
    if (!line.trim()) {
      i++
      continue
    }

    const fenceMatch = line.match(FENCE_OPEN_RE)
    if (fenceMatch) {
      const fenceChar = fenceMatch[1]![0]!
      const fenceLen = fenceMatch[1]!.length
      const buf = [line]
      i++
      while (i < lines.length) {
        const cur = lines[i]!
        buf.push(cur)
        i++
        const trimmed = cur.trim()
        if (trimmed.length >= fenceLen && trimmed.split('').every((ch) => ch === fenceChar)) {
          break
        }
      }
      blocks.push({ kind: 'code', text: buf.join('\n') })
      continue
    }

    if (HEADING_LINE_RE.test(line)) {
      blocks.push({ kind: 'heading', text: line.trimEnd() })
      i++
      continue
    }

    if (
      TABLE_LINE_RE.test(line.trim()) &&
      i + 1 < lines.length &&
      TABLE_SEP_RE.test(lines[i + 1]!.trim())
    ) {
      const buf = [line, lines[i + 1]!]
      i += 2
      while (i < lines.length && TABLE_LINE_RE.test(lines[i]!.trim())) {
        buf.push(lines[i]!)
        i++
      }
      blocks.push({ kind: 'table', text: buf.join('\n') })
      continue
    }

    const buf = [line]
    i++
    while (i < lines.length) {
      const next = lines[i]!
      if (
        !next.trim() ||
        FENCE_OPEN_RE.test(next) ||
        HEADING_LINE_RE.test(next) ||
        (TABLE_LINE_RE.test(next.trim()) &&
          i + 1 < lines.length &&
          TABLE_SEP_RE.test(lines[i + 1]!.trim()))
      ) {
        break
      }
      buf.push(next)
      i++
    }
    blocks.push({ kind: 'paragraph', text: buf.join('\n') })
  }

  return blocks
}

/** 按 Unicode 码点安全二分切分超长单段，绝不截断代理对（emoji 等）。 */
function splitBySafeCodePoints(text: string, maxTokens: number): string[] {
  const codePoints = Array.from(text)
  const parts: string[] = []
  let start = 0

  while (start < codePoints.length) {
    let lo = 1
    let hi = codePoints.length - start
    let best = 1

    while (lo <= hi) {
      const mid = Math.floor((lo + hi) / 2)
      const slice = codePoints.slice(start, start + mid).join('')
      if (countCl100kTokens(slice) <= maxTokens) {
        best = mid
        lo = mid + 1
      } else {
        hi = mid - 1
      }
    }

    parts.push(codePoints.slice(start, start + best).join(''))
    start += best
  }

  return parts.filter((p) => p.length > 0)
}

function splitBySeparators(text: string, maxTokens: number, level: number): string[] {
  if (countCl100kTokens(text) <= maxTokens) return [text]

  const splitters: Array<(s: string) => string[]> = [
    (s) => s.split(/\n{2,}/),
    (s) => s.split('\n'),
    // 中文与英文句末标点切分，保留句末标点在当前句末尾
    (s) => s.split(/(?<=[。！？!?；;…])\s*|(?<=\.)\s+/u),
    (s) => s.split(/(?<=[，,、：:])\s*/u),
    (s) => s.split(/(?<=\s+)/u)
  ]

  if (level >= splitters.length) {
    return splitBySafeCodePoints(text, maxTokens)
  }

  const rawUnits = splitters[level]!(text).filter((u) => u.length > 0)
  if (rawUnits.length <= 1) {
    return splitBySeparators(text, maxTokens, level + 1)
  }

  const joiner = level === 0 ? '\n\n' : level === 1 ? '\n' : ''
  const result: string[] = []
  let current = ''

  for (const unit of rawUnits) {
    if (countCl100kTokens(unit) > maxTokens) {
      if (current.trim()) {
        result.push(current)
        current = ''
      }
      result.push(...splitBySeparators(unit, maxTokens, level + 1))
      continue
    }

    const candidate = current ? `${current}${joiner}${unit}` : unit
    if (countCl100kTokens(candidate) <= maxTokens) {
      current = candidate
    } else {
      if (current.trim()) result.push(current)
      current = unit
    }
  }

  if (current.trim()) result.push(current)
  return result
}

function splitOversizedBlock(block: MarkdownBlock, maxTokens: number): string[] {
  if (countCl100kTokens(block.text) <= maxTokens) return [block.text]

  if (block.kind === 'table') {
    const lines = block.text.split('\n')
    if (lines.length >= 3) {
      const header = `${lines[0]!}\n${lines[1]!}`
      const headerTokens = countCl100kTokens(header)
      if (headerTokens < maxTokens - 32) {
        const rows = lines.slice(2)
        const parts: string[] = []
        let current = header
        for (const row of rows) {
          const candidate = `${current}\n${row}`
          if (countCl100kTokens(candidate) <= maxTokens) {
            current = candidate
          } else {
            if (current !== header) parts.push(current)
            const singleWithHeader = `${header}\n${row}`
            if (countCl100kTokens(singleWithHeader) <= maxTokens) {
              current = singleWithHeader
            } else {
              parts.push(...splitBySeparators(row, maxTokens, 2))
              current = header
            }
          }
        }
        if (current !== header) parts.push(current)
        if (parts.length > 0) return parts
      }
    }
  }

  if (block.kind === 'code') {
    const lines = block.text.split('\n')
    const openFence = lines[0] ?? '```'
    const closeFence =
      lines.length > 1 && FENCE_OPEN_RE.test(lines[lines.length - 1]!)
        ? lines[lines.length - 1]!
        : (openFence.match(FENCE_OPEN_RE)?.[1] ?? '```')
    const bodyLines = lines.slice(
      1,
      lines.length > 1 && lines[lines.length - 1] === closeFence ? -1 : undefined
    )
    const wrapperTokens = countCl100kTokens(`${openFence}\n\n${closeFence}`)
    const innerBudget = Math.max(32, maxTokens - wrapperTokens)
    if (bodyLines.length > 0) {
      const innerChunks = splitBySeparators(bodyLines.join('\n'), innerBudget, 1)
      return innerChunks.map((c) => `${openFence}\n${c}\n${closeFence}`)
    }
  }

  return splitBySeparators(block.text, maxTokens, 1)
}

/** 从上一块尾部截取不超过 overlapTokens 的码点安全重叠上下文（优先句子/行边界）。 */
function extractTailOverlap(text: string, overlapTokens: number): string {
  if (overlapTokens <= 0 || !text.trim()) return ''
  const units = text
    .split(/(?<=[。！？!?；;\n])\s*/u)
    .map((s) => s.trim())
    .filter(Boolean)

  if (units.length > 1) {
    let acc = ''
    for (let i = units.length - 1; i >= 0; i--) {
      const candidate = acc ? `${units[i]!}\n${acc}` : units[i]!
      if (countCl100kTokens(candidate) <= overlapTokens) {
        acc = candidate
      } else {
        break
      }
    }
    if (acc) return acc
  }

  const codePoints = Array.from(text.trim())
  let lo = 1
  let hi = codePoints.length
  let best = 0
  while (lo <= hi) {
    const mid = Math.floor((lo + hi) / 2)
    const suffix = codePoints.slice(codePoints.length - mid).join('')
    if (countCl100kTokens(suffix) <= overlapTokens) {
      best = mid
      lo = mid + 1
    } else {
      hi = mid - 1
    }
  }
  return best > 0
    ? codePoints
        .slice(codePoints.length - best)
        .join('')
        .trim()
    : ''
}

export function splitTextIntoChunks(
  text: string,
  maxTokens: number = MAX_CHUNK_TOKENS,
  overlapTokens: number = CHUNK_OVERLAP_TOKENS
): ChunkResult[] {
  if (!text) return [{ index: 0, text: '' }]
  // <200 字符快路径：短日记与记忆无需执行 tiktoken 编码与 Markdown 递归拆解
  if (text.length < SHORT_TEXT_FAST_PATH_CHARS && maxTokens >= MAX_CHUNK_TOKENS) {
    return [{ index: 0, text }]
  }
  if (countCl100kTokens(text) <= maxTokens) {
    return [{ index: 0, text }]
  }

  const blocks = parseMarkdownBlocks(text)
  const units: Array<{ kind: MarkdownBlock['kind']; text: string }> = []
  for (const block of blocks) {
    const pieces = splitOversizedBlock(block, maxTokens)
    for (const piece of pieces) {
      units.push({ kind: block.kind, text: piece })
    }
  }

  if (units.length === 0) return [{ index: 0, text }]

  const rawChunks: string[] = []
  let currentUnits: Array<{ kind: MarkdownBlock['kind']; text: string }> = []

  const joinUnits = (items: Array<{ text: string }>): string =>
    items.map((u) => u.text).join('\n\n')

  for (const unit of units) {
    const candidate = joinUnits([...currentUnits, unit])
    if (currentUnits.length === 0 || countCl100kTokens(candidate) <= maxTokens) {
      currentUnits.push(unit)
      continue
    }

    // 避免把独立标题留在块尾成为孤儿标题：将末尾连续标题随下一个块一起携带
    const trailingHeadings: Array<{ kind: MarkdownBlock['kind']; text: string }> = []
    while (currentUnits.length > 1 && currentUnits[currentUnits.length - 1]!.kind === 'heading') {
      trailingHeadings.unshift(currentUnits.pop()!)
    }

    const finalized = joinUnits(currentUnits)
    rawChunks.push(finalized)

    const overlapBudget = Math.min(overlapTokens, Math.floor(maxTokens / 3))
    const nextLead = [...trailingHeadings, unit]
    const nextLeadText = joinUnits(nextLead)
    const nextLeadTokens = countCl100kTokens(nextLeadText)
    const remainingForOverlap = Math.min(overlapBudget, maxTokens - nextLeadTokens - 2)
    const overlapText =
      remainingForOverlap > 8 && trailingHeadings.length === 0
        ? extractTailOverlap(finalized, remainingForOverlap)
        : ''

    currentUnits = overlapText
      ? [{ kind: 'paragraph', text: overlapText }, ...nextLead]
      : [...nextLead]
  }

  if (currentUnits.length > 0) {
    rawChunks.push(joinUnits(currentUnits))
  }

  return rawChunks.map((chunkText, index) => ({ index, text: chunkText }))
}

export function normalizeEmbeddingVector(vec: number[]): number[] {
  if (!Array.isArray(vec) || vec.length === 0) {
    throw new Error('Invalid embedding vector: vector must be a non-empty array')
  }
  let normSq = 0
  for (let i = 0; i < vec.length; i++) {
    const v = vec[i]!
    if (typeof v !== 'number' || !Number.isFinite(v)) {
      throw new Error(`Invalid embedding vector: non-finite value at index ${i}`)
    }
    normSq += v * v
  }
  const norm = Math.sqrt(normSq)
  if (!Number.isFinite(norm) || norm === 0) {
    throw new Error('Invalid embedding vector: zero-norm vector is not allowed')
  }
  return vec.map((v) => v / norm)
}
