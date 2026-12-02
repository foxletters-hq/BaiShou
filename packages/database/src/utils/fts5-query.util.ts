/**
 * SQLite FTS5 安全查询构造器与中日韩（CJK）统一拆字工具。
 *
 * 供 `ShadowIndexRepository`（journals_fts）、`MessageSearchOps`、`MessageRecallOps`、
 * `SessionRepository`（agent_messages_fts）全链路复用，根除：
 * 1. FTS5 保留字（AND / OR / NOT / NEAR）未加引号触发 `SQLITE_ERROR: fts5 syntax error`；
 * 2. 连字符日期（2026-11-28）、版本号（v2.0.0）、下划线标识符（foo_bar）被误清洗拼死导致 0 命中；
 * 3. `unicode61` 漏切日文假名、韩文音节、CJK 扩展 A 字符。
 */

/** 覆盖 CJK 扩展 A、统一表意文字、日文平/片假名、韩文音节 */
export const CJK_CHAR_GLOBAL_RE = /([\u3400-\u4dbf\u4e00-\u9fff\u3040-\u30ff\uac00-\ud7af])/g
const HAS_CJK_CHAR_RE = /[\u3400-\u4dbf\u4e00-\u9fff\u3040-\u30ff\uac00-\ud7af]/
const CJK_NON_HASH_PREFIX_GLOBAL_RE =
  /(?<!#)([\u3400-\u4dbf\u4e00-\u9fff\u3040-\u30ff\uac00-\ud7af])/g
const CLEAN_CJK_TRAILING_SPACE_RE =
  /([\u3400-\u4dbf\u4e00-\u9fff\u3040-\u30ff\uac00-\ud7af])\s+(?![a-zA-Z0-9#\-*>])/g
const CLEAN_CJK_LEADING_SPACE_RE =
  /(?<![a-zA-Z0-9#\-*>])\s+([\u3400-\u4dbf\u4e00-\u9fff\u3040-\u30ff\uac00-\ud7af])/g

const PURE_ASCII_ALNUM_RE = /^[a-zA-Z0-9]+$/
const HAS_ALNUM_OR_LETTER_RE = /[\p{L}\p{N}]/u
const EDGE_NON_ALNUM_RE = /^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu
const INLINE_BASE64_DATA_URI_RE = /data:[a-z0-9.+-]+\/[a-z0-9.+-]+;base64,[A-Za-z0-9+/=]{128,}/gi
/** 单条 FTS 索引分词上限（512K 字符），剥离 Base64 后仍保护极端大文本不因 CJK 拆字 3 倍膨胀触发 OOM */
const MAX_FTS_SEGMENT_INPUT_CHARS = 512_000

/** 对中日韩字符逐字插空以适配 SQLite FTS5 `unicode61` 分词器（保留换行及 `#标签` vs `# 标题` 空格边界） */
export function segmentCJK(text: string | null | undefined): string {
  if (!text) return ''
  let sanitized = text.includes(';base64,') ? text.replace(INLINE_BASE64_DATA_URI_RE, ' ') : text
  if (sanitized.length > MAX_FTS_SEGMENT_INPUT_CHARS) {
    sanitized = sanitized.slice(0, MAX_FTS_SEGMENT_INPUT_CHARS)
  }
  return sanitized
    .replace(/\r\n/g, '\n')
    .split('\n')
    .map((line) =>
      line
        .replace(CJK_NON_HASH_PREFIX_GLOBAL_RE, ' $1 ')
        .replace(/[^\S\n]+/g, ' ')
        .trim()
    )
    .join('\n')
    .trim()
}

/** 还原 FTS5 `snippet()` 中的 CJK 拆字空格，并剥离高亮标签（保留换行） */
export function cleanSegmentedSnippet(snippet: string | null | undefined): string {
  if (!snippet) return ''
  return snippet
    .replace(/<\/?b>/gi, '')
    .replace(/<\/?mark>/gi, '')
    .split('\n')
    .map((line) =>
      line.replace(CLEAN_CJK_TRAILING_SPACE_RE, '$1').replace(CLEAN_CJK_LEADING_SPACE_RE, '$1')
    )
    .join('\n')
}

export function normalizeSearchQuery(query: string): string {
  return query.replace(/"/g, ' ').trim()
}

/** 拆分为去重词元列表，供 FTS5 与 LIKE 兜底复用 */
export function splitSearchTerms(query: string, maxTerms = 16): string[] {
  const cleaned = normalizeSearchQuery(query)
  if (!cleaned) return []
  const rawTerms = cleaned.split(/\s+/).filter(Boolean)
  return [...new Set(rawTerms)].slice(0, maxTerms)
}

export function escapeLikePattern(value: string): string {
  return `%${value.replace(/[%_\\]/g, '\\$&')}%`
}

function escapeFts5DoubleQuotes(value: string): string {
  return value.replace(/"/g, '""')
}

/**
 * 构造安全的 SQLite FTS5 `MATCH` 表达式：
 * - 所有词元强制双引号转义，彻底杜绝 `OR*` / `NOT*` / `AND*` / `NEAR*` 语法崩坏；
 * - 含中日韩字符的词元经 `segmentCJK` 拆字后作为短语 `"天 气"` 匹配；
 * - 含连字符/点号/下划线等的复合词（如 `2026-11-28`、`v2.0.0`、`foo_bar`）走短语匹配 `"2026-11-28"`；
 * - 纯 ASCII 字母数字词走前缀匹配 `"word"*`（支持 `1` 命中 `10:35`、英文词干前缀）。
 */
export function buildSafeFts5MatchExpr(
  query: string,
  operator: 'AND' | 'OR' = 'AND'
): string | null {
  const rawTerms = splitSearchTerms(query)
  if (rawTerms.length === 0) return null

  const tokens: string[] = []
  for (const term of rawTerms) {
    if (HAS_CJK_CHAR_RE.test(term)) {
      const segmented = segmentCJK(term)
      if (segmented) {
        tokens.push(`"${escapeFts5DoubleQuotes(segmented)}"`)
      }
      continue
    }

    if (!HAS_ALNUM_OR_LETTER_RE.test(term)) {
      continue
    }

    const trimmed = term.replace(EDGE_NON_ALNUM_RE, '')
    if (!trimmed) continue

    const escaped = escapeFts5DoubleQuotes(trimmed)
    if (PURE_ASCII_ALNUM_RE.test(trimmed)) {
      tokens.push(`"${escaped}"*`)
    } else {
      tokens.push(`"${escaped}"`)
    }
  }

  if (tokens.length === 0) return null
  return operator === 'OR' ? tokens.join(' OR ') : tokens.join(' ')
}

export function isNumericLikeQuery(query: string): boolean {
  return /[\d.:]/.test(query) || /^[\d\s.:+-]+$/.test(query)
}
