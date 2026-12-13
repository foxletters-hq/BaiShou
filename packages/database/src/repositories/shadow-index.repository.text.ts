import {
  buildSafeFts5MatchExpr,
  cleanSegmentedSnippet,
  escapeLikePattern,
  isNumericLikeQuery,
  normalizeSearchQuery,
  segmentCJK,
  splitSearchTerms
} from '../utils/fts5-query.util'

export {
  buildSafeFts5MatchExpr,
  cleanSegmentedSnippet,
  escapeLikePattern,
  isNumericLikeQuery,
  normalizeSearchQuery,
  segmentCJK,
  splitSearchTerms
}

/** 兼容旧调用名的别名：实际覆盖中日韩（CJK）全字符集拆字 */
export const segmentChinese = segmentCJK

/** 将可选标题与正文拼接为 journals_fts 的索引输入，使标题关键词可被 FTS5 直接检索 */
export function buildJournalFtsContent(
  title: string | null | undefined,
  rawContent: string | null | undefined
): string {
  const cleanTitle = title?.trim()
  const body = rawContent ?? ''
  return cleanTitle ? `${cleanTitle}\n${body}` : body
}
