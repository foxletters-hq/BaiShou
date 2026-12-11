import { extractDiaryCleanProseAndSlots, prepareDiaryCardPreviewMarkdown } from '@baishou/shared'

export type DiaryViewMode = 'grid' | 'list'

export const DIARY_VIEW_MODE_STORAGE_KEY = 'baishou.diary.viewMode'

const IMAGE_EXT_RE = /\.(?:png|jpe?g|gif|webp|svg|bmp|avif|heic|heif|ico)(?:[?#].*)?$/i
const FENCED_CODE_RE = /```[\s\S]*?```/g
const MD_IMAGE_RE = /!\[[^\]]*\]\(([^)\n]+)\)/g
const HTML_IMG_RE = /<img\b[^>]*>/gi
const MD_LINK_GLOBAL_RE = /(!?)\[([^\]]*)\]\(([^)\n]+)\)/g

export interface DiaryEntryMetaInput {
  content?: string | null
  preview?: string | null
  hasMedia?: boolean
  mediaPaths?: readonly string[] | null
}

export interface DiaryEntryMetaSummary {
  timeSlots: string[]
  visibleTimeSlots: string[]
  extraTimeSlotCount: number
  wordCount: number
  formattedWordCount: string
  imageCount: number
  attachmentCount: number
  totalMediaCount: number
  plainTextSummary: string
}

export interface HydratedDiaryContent {
  content: string
  mediaPaths: string[]
}

const MAX_HYDRATED_CACHE_SIZE = 400
const hydratedContentCache = new Map<string, HydratedDiaryContent>()
const MAX_META_CACHE_SIZE = 500
const metaSummaryCache = new Map<string, DiaryEntryMetaSummary>()

function hashStringFnv1a(str: string): string {
  let h = 0x811c9dc5
  for (let i = 0; i < str.length; i += 1) {
    h ^= str.charCodeAt(i)
    h = Math.imul(h, 0x01000193)
  }
  return (h >>> 0).toString(36)
}

function buildMetaSummaryCacheKey(
  rawSource: string,
  maxVisibleSlots: number,
  hasMedia: boolean,
  mediaPaths: readonly string[] | null | undefined
): string {
  const srcToken =
    rawSource.length <= 160
      ? rawSource
      : `${rawSource.length}:${hashStringFnv1a(rawSource)}:${rawSource.slice(0, 32)}:${rawSource.slice(-32)}`
  const mediaToken = mediaPaths && mediaPaths.length > 0 ? mediaPaths.join('|') : ''
  return `${maxVisibleSlots}::${hasMedia ? 1 : 0}::${mediaToken}::${srcToken}`
}

export function readSavedDiaryViewMode(): DiaryViewMode {
  try {
    if (typeof localStorage === 'undefined') return 'grid'
    return localStorage.getItem(DIARY_VIEW_MODE_STORAGE_KEY) === 'list' ? 'list' : 'grid'
  } catch {
    return 'grid'
  }
}

export function persistDiaryViewMode(mode: DiaryViewMode): void {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(DIARY_VIEW_MODE_STORAGE_KEY, mode)
    }
  } catch {
    /* ignore storage quota / sandbox errors */
  }
}

export function formatDiaryLocalDateKey(date: Date): string {
  const y = date.getFullYear()
  const m = String(date.getMonth() + 1).padStart(2, '0')
  const d = String(date.getDate()).padStart(2, '0')
  return `${y}-${m}-${d}`
}

export function isSameLocalDay(a: Date, b: Date): boolean {
  return (
    a.getFullYear() === b.getFullYear() &&
    a.getMonth() === b.getMonth() &&
    a.getDate() === b.getDate()
  )
}

export function isSameYearMonth(selectedMonth: Date | null, refDate: Date = new Date()): boolean {
  if (!selectedMonth) return false
  return (
    selectedMonth.getFullYear() === refDate.getFullYear() &&
    selectedMonth.getMonth() === refDate.getMonth()
  )
}

export function shiftYearMonth(
  selectedMonth: Date | null,
  deltaMonths: number,
  fallbackNow: Date = new Date()
): Date {
  const anchor = selectedMonth ?? new Date(fallbackNow.getFullYear(), fallbackNow.getMonth(), 1)
  return new Date(anchor.getFullYear(), anchor.getMonth() + deltaMonths, 1)
}

function isExternalWebUrl(url: string): boolean {
  const trimmed = url.trim()
  return /^(?:https?:|mailto:|tel:|#)/i.test(trimmed)
}

function countMediaFromTextAndPaths(
  bodyWithoutCode: string,
  mediaPaths: readonly string[] | null | undefined,
  hasMediaFlag: boolean
): { imageCount: number; attachmentCount: number } {
  let inlineImages = 0
  for (const _ of bodyWithoutCode.matchAll(MD_IMAGE_RE)) {
    inlineImages += 1
  }
  const htmlImgs = bodyWithoutCode.match(HTML_IMG_RE)
  if (htmlImgs) {
    inlineImages += htmlImgs.length
  }

  let inlineAttachments = 0
  for (const match of bodyWithoutCode.matchAll(MD_LINK_GLOBAL_RE)) {
    const bang = match[1]
    const rawTarget = (match[3] ?? '').trim()
    if (bang === '!' || !rawTarget || isExternalWebUrl(rawTarget)) continue
    if (IMAGE_EXT_RE.test(rawTarget)) {
      inlineImages += 1
    } else {
      inlineAttachments += 1
    }
  }

  let pathImages = 0
  let pathAttachments = 0
  if (Array.isArray(mediaPaths)) {
    for (const rawPath of mediaPaths) {
      const p = String(rawPath ?? '').trim()
      if (!p) continue
      if (IMAGE_EXT_RE.test(p)) pathImages += 1
      else pathAttachments += 1
    }
  }

  const imageCount = Math.max(inlineImages, pathImages)
  let attachmentCount = Math.max(inlineAttachments, pathAttachments)
  if (hasMediaFlag && imageCount === 0 && attachmentCount === 0) {
    attachmentCount = 1
  }

  return { imageCount, attachmentCount }
}

/**
 * 提取日记卡片与紧凑时间轴共用的速览元信息：
 * 1. 全天时间段摘要（如 09:20 · 14:35 · 22:10）
 * 2. 净字数统计（剥离 Frontmatter、图片/链接 URL、时间戳标题与专用标签行）
 * 3. 图片与附件数量统计（永不被正文容器裁切）
 * 4. 紧凑列表用的单行纯文本摘要
 */
export function extractDiaryEntryMeta(
  input: DiaryEntryMetaInput,
  maxVisibleSlots = 3
): DiaryEntryMetaSummary {
  const rawSource =
    input.content && input.content.trim().length > 0 ? input.content : (input.preview ?? '')
  const safeLimit = Math.max(1, maxVisibleSlots)
  const cacheKey = buildMetaSummaryCacheKey(
    rawSource,
    safeLimit,
    Boolean(input.hasMedia),
    input.mediaPaths
  )
  const cached = metaSummaryCache.get(cacheKey)
  if (cached) {
    metaSummaryCache.delete(cacheKey)
    metaSummaryCache.set(cacheKey, cached)
    return cached
  }
  const { withoutFrontmatter, cleanedForText, timeSlots, wordCount } =
    extractDiaryCleanProseAndSlots(rawSource)

  const bodyWithoutCode = withoutFrontmatter.replace(FENCED_CODE_RE, '')
  const { imageCount, attachmentCount } = countMediaFromTextAndPaths(
    bodyWithoutCode,
    input.mediaPaths,
    Boolean(input.hasMedia)
  )

  const plainTextSummary = cleanedForText
    .replace(/#([^\s#]+)/g, '$1')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 180)

  const visibleTimeSlots = timeSlots.slice(0, safeLimit)
  const extraTimeSlotCount = Math.max(0, timeSlots.length - visibleTimeSlots.length)

  const summary: DiaryEntryMetaSummary = {
    timeSlots,
    visibleTimeSlots,
    extraTimeSlotCount,
    wordCount,
    formattedWordCount: wordCount.toLocaleString('en-US'),
    imageCount,
    attachmentCount,
    totalMediaCount: imageCount + attachmentCount,
    plainTextSummary
  }
  if (metaSummaryCache.size >= MAX_META_CACHE_SIZE) {
    const oldestKey = metaSummaryCache.keys().next().value
    if (oldestKey !== undefined) metaSummaryCache.delete(oldestKey)
  }
  metaSummaryCache.set(cacheKey, summary)
  return summary
}

export function buildHydratedCacheKey(
  scopeKey: string,
  entry: { id: number; preview: string; hasMedia?: boolean }
): string {
  return `${scopeKey}::${entry.id}::${entry.preview.length}::${entry.hasMedia ? 1 : 0}`
}

export function getCachedHydratedDiaryContent(cacheKey: string): HydratedDiaryContent | undefined {
  return hydratedContentCache.get(cacheKey)
}

export function setCachedHydratedDiaryContent(cacheKey: string, value: HydratedDiaryContent): void {
  if (hydratedContentCache.size >= MAX_HYDRATED_CACHE_SIZE) {
    const oldestKey = hydratedContentCache.keys().next().value
    if (oldestKey !== undefined) {
      hydratedContentCache.delete(oldestKey)
    }
  }
  hydratedContentCache.set(cacheKey, value)
}

export async function hydrateTruncatedDiaryEntries(
  entries: ReadonlyArray<{
    id: number
    date: Date
    content?: string
    preview: string
    hasMedia?: boolean
  }>,
  scopeKey: string,
  findByDate?: (
    dateStr: string
  ) => Promise<{ content?: string; mediaPaths?: string[] } | null | undefined>
): Promise<Record<number, HydratedDiaryContent>> {
  if (typeof findByDate !== 'function' || entries.length === 0) return {}

  const resolved: Record<number, HydratedDiaryContent> = {}
  const pending: Array<{ id: number; dateStr: string; cacheKey: string }> = []

  for (const entry of entries) {
    if (entry.content && entry.content.trim().length > 0) continue
    const renderedPreview = prepareDiaryCardPreviewMarkdown(entry.preview)
    if (entry.preview.length < 400 && !entry.hasMedia && renderedPreview.length > 0) continue

    const cacheKey = buildHydratedCacheKey(scopeKey, entry)
    const cached = getCachedHydratedDiaryContent(cacheKey)
    if (cached) {
      resolved[entry.id] = cached
    } else {
      pending.push({
        id: entry.id,
        dateStr: formatDiaryLocalDateKey(entry.date),
        cacheKey
      })
    }
  }

  const CONCURRENCY = 4
  for (let i = 0; i < pending.length; i += CONCURRENCY) {
    const chunk = pending.slice(i, i + CONCURRENCY)
    await Promise.all(
      chunk.map(async (item) => {
        try {
          const full = await findByDate(item.dateStr)
          if (full && typeof full.content === 'string') {
            const record: HydratedDiaryContent = {
              content: full.content,
              mediaPaths: Array.isArray(full.mediaPaths) ? full.mediaPaths : []
            }
            setCachedHydratedDiaryContent(item.cacheKey, record)
            resolved[item.id] = record
          }
        } catch {
          /* ignore background hydration errors */
        }
      })
    )
  }

  return resolved
}
