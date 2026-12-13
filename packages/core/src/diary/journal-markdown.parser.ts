import {
  parseDateStr,
  normalizeDiaryTagColorRegistry,
  normalizeDiaryTitle,
  resolveMoodId,
  resolveDiaryTagsFromSources
} from '@baishou/shared'
import type { ParsedJournal } from '../shadow-index/shadow-index-sync.types'

const STRIP_QUOTES_RE = /^["']|["']$/g
const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/
const YAML_TAGS_EMPTY_HEADER_RE = /^tags:\s*$/
const YAML_TAGS_EMPTY_BRACKET_RE = /^tags:\s*\[\s*\]\s*$/
const YAML_LIST_ITEM_RE = /^\s*-\s*(.+?)\s*$/
const INLINE_TAGS_BRACKET_RE = /^\[(.*)\]$/s
const MD_IMAGE_RE = /!\[[^\]]*\]\(\s*(?:<([^>\n]+)>|([^)\s]+))(?:\s+[^)]*)?\s*\)/g

function safeParseDateTime(value: string | undefined, fallback: Date): Date {
  if (!value) return fallback
  const d = new Date(value.replace(STRIP_QUOTES_RE, ''))
  return isNaN(d.getTime()) ? fallback : d
}

function stripQuotes(value: string): string {
  if (value.length >= 2) {
    const first = value.charCodeAt(0)
    const last = value.charCodeAt(value.length - 1)
    if (first === 0x22 && last === 0x22) {
      try {
        const parsed = JSON.parse(value)
        if (typeof parsed === 'string') return parsed.trim()
      } catch {
        // 非标准 JSON 转义时降级剥离首尾双引号
      }
      return value.slice(1, -1).trim()
    }
    if (first === 0x27 && last === 0x27) {
      return value.slice(1, -1).replace(/''/g, "'").trim()
    }
  }
  return value.replace(STRIP_QUOTES_RE, '').trim()
}

function isNullishYaml(val: string): boolean {
  if (!val) return true
  const v = val.trim().toLowerCase()
  return v === 'null' || v === '~' || v === ''
}

/** 剥离 UTF-8 BOM */
function stripBom(raw: string): string {
  return raw.charCodeAt(0) === 0xfeff ? raw.slice(1) : raw
}

/** 正文：仅去掉首部空白，保留末尾换行（用户刻意留的空行） */
export function normalizeJournalBody(body: string): string {
  return stripBom(body).trimStart()
}

/**
 * 将 Markdown 文件拆分为 frontmatter 元数据块与正文。
 * 兼容旧版移动端写入的多种边界格式（无正文、闭合 --- 后无换行等）。
 * 使用线性 indexOf 定位闭合分隔符，避免对长正文执行非贪婪全串正则扫描。
 */
export function splitJournalFrontmatter(raw: string): { metaBlock: string; body: string } | null {
  const text = stripBom(raw).trimStart()
  if (!text.startsWith('---')) return null

  let openEnd = -1
  if (text.charCodeAt(3) === 0x0a) {
    openEnd = 4
  } else if (text.charCodeAt(3) === 0x0d && text.charCodeAt(4) === 0x0a) {
    openEnd = 5
  } else {
    return null
  }

  const len = text.length
  let searchPos = openEnd
  let inlineCandidate: { metaEnd: number; bodyStart: number } | null = null

  while (searchPos < len) {
    const nlIdx = text.indexOf('\n---', searchPos)
    if (nlIdx === -1) break

    const metaEnd = nlIdx > openEnd && text.charCodeAt(nlIdx - 1) === 0x0d ? nlIdx - 1 : nlIdx
    let afterDashes = nlIdx + 4
    while (afterDashes < len) {
      const c = text.charCodeAt(afterDashes)
      if (c === 0x20 || c === 0x09) {
        afterDashes += 1
      } else {
        break
      }
    }

    // 标准：闭合 --- 独占一行，后接换行或文件末尾（仅剩余空白）
    if (afterDashes >= len) {
      return { metaBlock: text.slice(openEnd, metaEnd), body: '' }
    }
    const nextChar = text.charCodeAt(afterDashes)
    if (nextChar === 0x0a) {
      return {
        metaBlock: text.slice(openEnd, metaEnd),
        body: normalizeJournalBody(text.slice(afterDashes + 1))
      }
    }
    if (nextChar === 0x0d && text.charCodeAt(afterDashes + 1) === 0x0a) {
      return {
        metaBlock: text.slice(openEnd, metaEnd),
        body: normalizeJournalBody(text.slice(afterDashes + 2))
      }
    }
    if (text.slice(afterDashes).trim().length === 0) {
      return { metaBlock: text.slice(openEnd, metaEnd), body: '' }
    }

    // 旧版兼容：闭合 --- 后紧跟正文（无换行），记录首次候选但继续优先查找标准行闭合
    if (!inlineCandidate) {
      inlineCandidate = { metaEnd, bodyStart: afterDashes }
    }
    searchPos = nlIdx + 4
  }

  if (inlineCandidate) {
    return {
      metaBlock: text.slice(openEnd, inlineCandidate.metaEnd),
      body: normalizeJournalBody(text.slice(inlineCandidate.bodyStart))
    }
  }

  return null
}

function parseInlineTags(tagVal: string): string[] {
  const bracket = INLINE_TAGS_BRACKET_RE.exec(tagVal)
  const inner = bracket ? bracket[1]! : tagVal
  return inner.split(',').map(stripQuotes).filter(Boolean)
}

/** 单遍行扫描同时解析 frontmatter 键值与 YAML 列表 tags，避免二次 split('\n') */
function parseFrontmatterBlock(metaBlock: string): {
  meta: Record<string, string>
  tags: string[]
} {
  const meta: Record<string, string> = {}
  const listTags: string[] = []
  let inTagsList = false
  let explicitEmptyTagsList = false

  for (const line of metaBlock.split('\n')) {
    if (inTagsList) {
      const item = YAML_LIST_ITEM_RE.exec(line)
      if (item) {
        listTags.push(stripQuotes(item[1]!))
        continue
      }
      const trimmed = line.trim()
      if (trimmed && !line.startsWith(' ') && !line.startsWith('\t')) {
        inTagsList = false
      } else {
        continue
      }
    }

    const colonIdx = line.indexOf(':')
    if (colonIdx === -1) continue
    const key = line.substring(0, colonIdx).trim()
    if (!key) continue
    const val = line.substring(colonIdx + 1).trim()
    if (key === 'tags') {
      if (!val) {
        if (!explicitEmptyTagsList && YAML_TAGS_EMPTY_HEADER_RE.test(line.trim())) {
          inTagsList = true
        }
        continue
      }
      if (YAML_TAGS_EMPTY_BRACKET_RE.test(line.trim())) {
        explicitEmptyTagsList = true
      }
    }
    if (isNullishYaml(val)) continue
    meta[key] = stripQuotes(val)
  }

  let tags: string[]
  if (listTags.length > 0) {
    tags = listTags
  } else if (explicitEmptyTagsList) {
    tags = []
  } else {
    const tagVal = meta['tags']
    tags = tagVal ? parseInlineTags(tagVal) : []
  }

  return { meta, tags }
}

function parseTagColors(meta: Record<string, string>): Record<string, number> {
  const raw = meta['tag_colors'] || meta['tagColors']
  if (!raw) return {}
  return normalizeDiaryTagColorRegistry(raw)
}

/**
 * 从日记 Markdown 正文中提取内联 `attachment/...` 图片路径（去重、剥离 `=300x` 等尺寸修饰）。
 */
export function extractAttachmentMediaPathsFromMarkdown(content: string): string[] {
  if (!content || !content.includes('attachment/')) return []
  const seen = new Set<string>()
  MD_IMAGE_RE.lastIndex = 0
  let match: RegExpExecArray | null
  while ((match = MD_IMAGE_RE.exec(content)) !== null) {
    let rawTarget = (match[1] ?? match[2] ?? '').trim()
    if (rawTarget.startsWith('./')) {
      rawTarget = rawTarget.slice(2)
    }
    if (rawTarget.startsWith('attachment/')) {
      seen.add(rawTarget)
    }
  }
  return [...seen]
}

/**
 * 解析 Markdown 文件内容（含 Frontmatter）
 *
 * 支持：
 * - 标准 `tags: [日记, 生活]` 与 YAML 列表 `tags:\n  - "日记"`
 * - 旧版移动端完整元数据（createdAt / updatedAt / mediaPaths 等）
 * - UTF-8 BOM、闭合 --- 后无正文或无换行
 */
export function parseJournalMarkdown(raw: string, fallbackDate: string): ParsedJournal | null {
  const split = splitJournalFrontmatter(raw)
  const content = split ? split.body : normalizeJournalBody(stripBom(raw))

  const parsedFrontmatter = split ? parseFrontmatterBlock(split.metaBlock) : null
  const meta = parsedFrontmatter ? parsedFrontmatter.meta : {}
  const frontmatterTags = parsedFrontmatter ? parsedFrontmatter.tags : []
  const tags = resolveDiaryTagsFromSources(frontmatterTags, content.includes('#') ? content : '')
  const tagColors = split ? parseTagColors(meta) : {}

  const dateStr = meta['date']
  const hasValidFrontmatterDate = Boolean(dateStr && ISO_DATE_RE.test(dateStr))
  const parsedDate = hasValidFrontmatterDate ? dateStr! : fallbackDate

  let mediaPaths: string[] = []
  const rawMediaPaths = meta['mediaPaths'] || meta['media_paths']
  if (rawMediaPaths) {
    try {
      const parsed = JSON.parse(rawMediaPaths)
      mediaPaths = Array.isArray(parsed) ? parsed.filter(Boolean).map(String) : []
    } catch {
      /* ignore */
    }
  }
  const inlineMediaPaths = extractAttachmentMediaPathsFromMarkdown(content)
  if (inlineMediaPaths.length > 0) {
    mediaPaths =
      mediaPaths.length > 0 ? [...new Set([...mediaPaths, ...inlineMediaPaths])] : inlineMediaPaths
  }

  const rawFallbackDate =
    hasValidFrontmatterDate || ISO_DATE_RE.test(parsedDate) ? parseDateStr(parsedDate) : new Date()
  const fallbackDateTime = Number.isNaN(rawFallbackDate.getTime()) ? new Date() : rawFallbackDate
  const createdAt = safeParseDateTime(meta['created_at'] || meta['createdAt'], fallbackDateTime)
  const rawId = meta['id'] ? Number(meta['id']) : 0
  return {
    id: Number.isFinite(rawId) ? rawId : 0,
    date: parsedDate,
    title: normalizeDiaryTitle(meta['title']),
    content,
    tags,
    tagColors,
    createdAt,
    updatedAt: safeParseDateTime(meta['updated_at'] || meta['updatedAt'], createdAt),
    weather: meta['weather'] || undefined,
    mood: resolveMoodId(meta['mood']) ?? undefined,
    location: meta['location'] || undefined,
    locationDetail: meta['location_detail'] || meta['locationDetail'] || undefined,
    isFavorite: meta['is_favorite'] === 'true' || meta['isFavorite'] === 'true',
    mediaPaths
  }
}
