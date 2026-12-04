import { isDiaryTimestampLine, isLegacyDedicatedTagLine } from './diary-content-tags.util'

const PURE_TIMESTAMP_CAPTURE_RE = /^\s*#{1,6}\s*(\d{1,2}):(\d{2})(?::\d{2})?\s*$/
const HEADING_TIMESTAMP_PREFIX_RE =
  /^\s*#{1,6}\s*(\d{1,2}):(\d{2})(?::\d{2})?(?:\s+[-—–:：]?\s*\S.*)?$/
const YAML_FIRST_NON_EMPTY_LINE_RE = /^\s*(?:#(?!\s)|[^:\r\n]+:(?:\s.*|$))/
const LATIN_WORD_RE = /[A-Za-z0-9]+(?:['’-][A-Za-z0-9]+)*/g
const DATA_URI_BASE64_RE = /data:[a-z0-9.+-]+\/[a-z0-9.+-]+;base64,[A-Za-z0-9+/=]{64,}/gi

/**
 * 线性时间 O(n) 剥离单类 Markdown 图片/链接（零正则回溯、零栈溢出风险，兼容单层括号嵌套）。
 * 当某次 `(` 未在同行闭合时直接跳过至 `]` 之后，确保任意畸形超长文本最坏仍严格 O(n)。
 */
function stripMarkdownBracketTargetLinear(text: string, imagesOnly: boolean): string {
  if (!text.includes('](')) return text
  const len = text.length
  let out = ''
  let cursor = 0
  let i = 0

  while (i < len) {
    const ch = text.charCodeAt(i)
    if (imagesOnly) {
      if (ch !== 0x21 || i + 1 >= len || text.charCodeAt(i + 1) !== 0x5b) {
        i += 1
        continue
      }
    } else if (ch !== 0x5b) {
      i += 1
      continue
    }

    const labelStart = imagesOnly ? i + 2 : i + 1
    const closeBracket = text.indexOf(']', labelStart)
    if (closeBracket === -1) break

    if (closeBracket + 1 >= len || text.charCodeAt(closeBracket + 1) !== 0x28) {
      i += 1
      continue
    }

    let j = closeBracket + 2
    let nestedParen = false
    let closedAt = -1
    while (j < len) {
      const c = text.charCodeAt(j)
      if (c === 0x0a) break
      if (c === 0x28) {
        if (nestedParen) break
        nestedParen = true
      } else if (c === 0x29) {
        if (nestedParen) {
          nestedParen = false
        } else {
          closedAt = j
          break
        }
      }
      j += 1
    }

    if (closedAt === -1) {
      i = closeBracket + 1
      continue
    }

    if (i > cursor) {
      out += text.slice(cursor, i)
    }
    out += imagesOnly ? ' ' : text.slice(labelStart, closeBracket)
    cursor = closedAt + 1
    i = closedAt + 1
  }

  if (cursor === 0) return text
  if (cursor < len) out += text.slice(cursor)
  return out
}

function stripMarkdownImagesAndLinksLinear(text: string): string {
  const withoutImages = stripMarkdownBracketTargetLinear(text, true)
  const withoutLinks = stripMarkdownBracketTargetLinear(withoutImages, false)
  return withoutLinks.includes(';base64,')
    ? withoutLinks.replace(DATA_URI_BASE64_RE, ' ')
    : withoutLinks
}

export interface DiaryCleanProseExtraction {
  withoutFrontmatter: string
  cleanedForText: string
  timeSlots: string[]
  wordCount: number
}

/**
 * 安全剥离日记顶部的 YAML Frontmatter，同时避免将编辑器正文首尾的两条 Markdown `---` 分割线误判为 Frontmatter。
 */
export function stripDiaryYamlFrontmatter(raw: string): string {
  if (!raw) return ''
  const text = raw.charCodeAt(0) === 0xfeff ? raw.slice(1) : raw
  if (!text.startsWith('---')) return text

  let openEnd = -1
  if (text.charCodeAt(3) === 0x0a) {
    openEnd = 4
  } else if (text.charCodeAt(3) === 0x0d && text.charCodeAt(4) === 0x0a) {
    openEnd = 5
  } else {
    return text
  }

  let searchPos = openEnd
  while (searchPos <= text.length) {
    const nlIdx = text.indexOf('\n---', searchPos)
    if (nlIdx === -1) return text

    const metaEnd = nlIdx > openEnd && text.charCodeAt(nlIdx - 1) === 0x0d ? nlIdx - 1 : nlIdx
    let afterDashes = nlIdx + 4
    while (afterDashes < text.length) {
      const c = text.charCodeAt(afterDashes)
      if (c === 0x20 || c === 0x09) {
        afterDashes += 1
      } else {
        break
      }
    }

    const isLineEnd =
      afterDashes >= text.length ||
      text.charCodeAt(afterDashes) === 0x0a ||
      (text.charCodeAt(afterDashes) === 0x0d && text.charCodeAt(afterDashes + 1) === 0x0a)

    if (isLineEnd) {
      const metaBlock = text.slice(openEnd, metaEnd)
      const firstNonEmpty = metaBlock
        .split(/\r?\n/)
        .map((l) => l.trim())
        .find((l) => l.length > 0)
      if (!firstNonEmpty || YAML_FIRST_NON_EMPTY_LINE_RE.test(firstNonEmpty)) {
        if (afterDashes >= text.length) return ''
        return text.charCodeAt(afterDashes) === 0x0d
          ? text.slice(afterDashes + 2)
          : text.slice(afterDashes + 1)
      }
      return text
    }

    searchPos = nlIdx + 4
  }

  return text
}

function countCjkChars(text: string): number {
  let count = 0
  for (let i = 0; i < text.length; i += 1) {
    const c = text.charCodeAt(i)
    if (
      (c >= 0x4e00 && c <= 0x9fff) ||
      (c >= 0x3040 && c <= 0x30ff) ||
      (c >= 0x3400 && c <= 0x4dbf) ||
      (c >= 0xac00 && c <= 0xd7af) ||
      (c >= 0xf900 && c <= 0xfaff)
    ) {
      count += 1
    }
  }
  return count
}

function countLatinWords(text: string): number {
  LATIN_WORD_RE.lastIndex = 0
  let count = 0
  while (LATIN_WORD_RE.exec(text) !== null) {
    count += 1
  }
  return count
}

function pushNormalizedTimeSlot(
  hourRaw: string,
  minuteRaw: string,
  seenSlots: Set<string>,
  timeSlots: string[]
): void {
  const hour = Number(hourRaw)
  const minute = Number(minuteRaw)
  if (!Number.isInteger(hour) || !Number.isInteger(minute)) return
  if (hour < 0 || hour > 23 || minute < 0 || minute > 59) return
  const normalizedSlot = `${hourRaw.padStart(2, '0')}:${minuteRaw}`
  if (!seenSlots.has(normalizedSlot)) {
    seenSlots.add(normalizedSlot)
    timeSlots.push(normalizedSlot)
  }
}

/**
 * 提取日记清洗后的正文纯文本、全天时间段与净字数（方案 A 跨双端卡片、编辑器、历史快照唯一真源）：
 * - 剥离顶部 YAML Frontmatter、纯时间戳标题行（如 `###### 09:20`）、独立标签行（如 `#阅读 #随笔`）；
 * - 剥离代码块围栏标记、图片语法、链接目标 URL、HTML 标签、Markdown 标题 `#` / 引用 `>` / 列表前缀 / 粗斜体反引号标记；
 * - 统计中日韩字符数 + 拉丁英文/数字词数。
 */
export function extractDiaryCleanProseAndSlots(
  rawSource: string | null | undefined
): DiaryCleanProseExtraction {
  if (!rawSource) {
    return {
      withoutFrontmatter: '',
      cleanedForText: '',
      timeSlots: [],
      wordCount: 0
    }
  }

  const withoutFrontmatter = stripDiaryYamlFrontmatter(rawSource)
  const lines = withoutFrontmatter.split(/\r?\n/)

  const timeSlots: string[] = []
  const seenSlots = new Set<string>()
  const proseLines: string[] = []

  for (const line of lines) {
    const trimmed = line.trim()
    if (!trimmed) continue

    const pureTsMatch = trimmed.match(PURE_TIMESTAMP_CAPTURE_RE)
    if (pureTsMatch || isDiaryTimestampLine(trimmed)) {
      if (pureTsMatch) {
        pushNormalizedTimeSlot(pureTsMatch[1]!, pureTsMatch[2]!, seenSlots, timeSlots)
      }
      continue
    }

    if (isLegacyDedicatedTagLine(trimmed)) {
      continue
    }

    const headingTsMatch = trimmed.match(HEADING_TIMESTAMP_PREFIX_RE)
    if (headingTsMatch) {
      pushNormalizedTimeSlot(headingTsMatch[1]!, headingTsMatch[2]!, seenSlots, timeSlots)
    }

    proseLines.push(line)
  }

  const joined = proseLines.join('\n').replace(/^```[^\n]*$/gm, ' ')
  const cleanedForText = stripMarkdownImagesAndLinksLinear(joined)
    .replace(/<\/?[^>]+>/g, ' ')
    .replace(/(?:https?|local):\/\/\S+/gi, ' ')
    .replace(/^\s*#{1,6}\s+/gm, '')
    .replace(/^\s*>\s?/gm, '')
    .replace(/^\s*(?:[-*+]|\d+\.)\s+(?:\[[ xX]\]\s+)?/gm, '')
    .replace(/[*_~`]+/g, '')
    .replace(/\u200B/g, '')

  const wordCount = countCjkChars(cleanedForText) + countLatinWords(cleanedForText)

  return {
    withoutFrontmatter,
    cleanedForText,
    timeSlots,
    wordCount
  }
}

/**
 * 统计日记正文净字数（方案 A SSOT：供双端列表卡片、编辑器顶栏与选区、本地/云端历史版本面板共同复用）。
 */
export function countDiaryNetWords(text: string | null | undefined): number {
  if (!text) return 0
  return extractDiaryCleanProseAndSlots(text).wordCount
}
