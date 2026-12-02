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
