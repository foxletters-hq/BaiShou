import { prepareDiaryCardPreviewMarkdown, type DiaryTagColorRegistry } from '@baishou/shared'
import { extractDiaryCardMeta, type DiaryCardMetaSummary } from '../../shared/diary-card-meta.util'
import {
  areDiaryHeadingColorsEqual,
  type DiaryHeadingColorsMap
} from '../../shared/diary-heading-colors.util'

export const DIARY_CARD_TRUNCATE_CHAR_THRESHOLD = 50

export interface CachedDiaryCardDerived {
  previewMarkdown: string
  meta: DiaryCardMetaSummary
  isLikelyTruncated: boolean
}

const MAX_DIARY_CARD_DERIVED_CACHE = 250
const diaryCardDerivedCache = new Map<string, CachedDiaryCardDerived>()

function computeLikelyTruncated(snippet: string): boolean {
  if (!snippet) return false
  if (snippet.length > DIARY_CARD_TRUNCATE_CHAR_THRESHOLD) return true
  const firstNewline = snippet.indexOf('\n')
  if (firstNewline === -1) return false
  return snippet.indexOf('\n', firstNewline + 1) !== -1
}

function buildDerivedCacheKey(params: {
  id?: number
  contentSnippet: string
  fullContent?: string
  hasMedia?: boolean
  mediaPaths?: readonly string[]
}): string {
  const { id, contentSnippet, fullContent, hasMedia, mediaPaths } = params
  const fullSig = fullContent
    ? `${fullContent.length}:${fullContent.slice(0, 64)}:${fullContent.slice(-48)}`
    : ''
  const mediaSig = mediaPaths?.length ? mediaPaths.join(',') : ''
  return `${id ?? 0}|${hasMedia ? 1 : 0}|${mediaSig}|${contentSnippet}|${fullSig}`
}

/**
 * 缓存日记卡片的 Markdown 预览清洗、字数/媒体正则统计与截断启发式判定，避免列表快速滚动重复执行多轮同步正则扫描。
 */
export function getCachedDiaryCardDerived(params: {
  id?: number
  contentSnippet: string
  fullContent?: string
  hasMedia?: boolean
  mediaPaths?: readonly string[]
}): CachedDiaryCardDerived {
  const key = buildDerivedCacheKey(params)
  const hit = diaryCardDerivedCache.get(key)
  if (hit) {
    // LRU 刷新
    diaryCardDerivedCache.delete(key)
    diaryCardDerivedCache.set(key, hit)
    return hit
  }

  const { contentSnippet, fullContent, hasMedia, mediaPaths } = params
  const previewMarkdown = contentSnippet
    ? prepareDiaryCardPreviewMarkdown(
        contentSnippet.length > 1200 ? contentSnippet.slice(0, 1200) : contentSnippet
      )
    : ''
  const meta = extractDiaryCardMeta({
    content: fullContent,
    preview: contentSnippet,
    hasMedia,
    mediaPaths
  })
  const isLikelyTruncated = computeLikelyTruncated(contentSnippet)

  const computed: CachedDiaryCardDerived = {
    previewMarkdown,
    meta,
    isLikelyTruncated
  }

  if (diaryCardDerivedCache.size >= MAX_DIARY_CARD_DERIVED_CACHE) {
    const oldest = diaryCardDerivedCache.keys().next().value
    if (oldest !== undefined) diaryCardDerivedCache.delete(oldest)
  }
  diaryCardDerivedCache.set(key, computed)
  return computed
}

function sameShallowStrings(a?: readonly string[], b?: readonly string[]): boolean {
  if (a === b) return true
  const lenA = a?.length ?? 0
  const lenB = b?.length ?? 0
  if (lenA !== lenB) return false
  for (let i = 0; i < lenA; i++) {
    if (a![i] !== b![i]) return false
  }
  return true
}

export interface DiaryCardComparableProps {
  id: number
  title?: string
  contentSnippet: string
  fullContent?: string
  tags: string[]
  createdAt: Date
  weather?: string
  mood?: string
  isFavorite?: boolean
  hasMedia?: boolean
  mediaPaths?: readonly string[]
  showYearMonth?: boolean
  matchSimilarity?: number
  tagColorRegistry?: DiaryTagColorRegistry
  headingColors?: DiaryHeadingColorsMap
  resolveImageUri?: (src: string) => string | null | undefined
  loadImageUri?: (src: string) => Promise<string | null>
  onShareImage?: (uri: string) => Promise<void> | void
  onClick?: () => void
  onEdit?: () => void
  onDelete?: () => void
}

export function areDiaryCardPropsEqual(
  prev: DiaryCardComparableProps,
  next: DiaryCardComparableProps
): boolean {
  return (
    prev.id === next.id &&
    prev.title === next.title &&
    prev.contentSnippet === next.contentSnippet &&
    prev.fullContent === next.fullContent &&
    prev.createdAt.getTime() === next.createdAt.getTime() &&
    prev.weather === next.weather &&
    prev.mood === next.mood &&
    prev.isFavorite === next.isFavorite &&
    prev.hasMedia === next.hasMedia &&
    (prev.showYearMonth ?? true) === (next.showYearMonth ?? true) &&
    prev.matchSimilarity === next.matchSimilarity &&
    prev.tagColorRegistry === next.tagColorRegistry &&
    areDiaryHeadingColorsEqual(prev.headingColors, next.headingColors) &&
    prev.resolveImageUri === next.resolveImageUri &&
    prev.loadImageUri === next.loadImageUri &&
    prev.onShareImage === next.onShareImage &&
    prev.onClick === next.onClick &&
    prev.onEdit === next.onEdit &&
    prev.onDelete === next.onDelete &&
    sameShallowStrings(prev.tags, next.tags) &&
    sameShallowStrings(prev.mediaPaths, next.mediaPaths)
  )
}
