/** 每页（隐藏分页）包含的对话轮数（对齐桌面端 6 轮） */
export const CHAT_ROUNDS_PER_PAGE = 6

/** 单次从数据库拉取的消息上限（需足够覆盖若干轮，含工具调用） */
export const CHAT_MESSAGE_FETCH_LIMIT = 60

/**
 * 当窗口首轮缺失父级 `user` 消息或单页消息不足目标轮数时，自动向数据库继续补拉的最大页数。
 */
export const CHAT_LEADING_ROUND_MAX_ENRICH_PAGES = 3

export type ChatLikeMessage = {
  id: string
  role: string
  orderIndex?: number
}

/** 按用户消息切分对话轮次（一轮 = 从用户消息到下一轮用户消息之前） */
export function groupMessagesIntoRounds<T extends ChatLikeMessage>(messages: readonly T[]): T[][] {
  const rounds: T[][] = []
  let bucket: T[] = []

  const flush = () => {
    if (bucket.length === 0) return
    rounds.push(bucket)
    bucket = []
  }

  for (const msg of messages) {
    if (msg.role === 'user' && bucket.length > 0) {
      flush()
    }
    bucket.push(msg)
  }
  flush()

  return rounds
}

/**
 * 检查当前已拉取消息的最早一轮是否缺少父级 `user` 消息
 *（即因按条数拉取截断在半轮中间，首条 `assistant` 出现在首条 `user` 之前）。
 */
export function leadingRoundNeedsParent<T extends ChatLikeMessage>(
  messages: readonly T[]
): boolean {
  const firstAssistantIndex = messages.findIndex((msg) => msg.role === 'assistant')
  if (firstAssistantIndex === -1) return false
  const firstUserIndex = messages.findIndex((msg) => msg.role === 'user')
  return firstUserIndex === -1 || firstAssistantIndex < firstUserIndex
}

export function prependOlderRoundMessages<T extends { id: string }>(
  current: readonly T[],
  olderPage: readonly T[]
): T[] {
  if (olderPage.length === 0) return [...current]
  const existingIds = new Set(current.map((item) => item.id))
  const uniqueOlder = olderPage.filter((item) => !existingIds.has(item.id))
  return [...uniqueOlder, ...current]
}

export function cacheNeedsMoreForRoundWindow<T extends ChatLikeMessage>(
  cache: readonly T[],
  targetVisibleRounds: number,
  fetchHasMore: boolean
): boolean {
  if (!fetchHasMore) return false
  const rounds = groupMessagesIntoRounds(cache)
  if (rounds.length < targetVisibleRounds) return true
  const start = Math.max(0, rounds.length - targetVisibleRounds)
  if (start === 0 && leadingRoundNeedsParent(cache)) return true
  return false
}

export async function enrichCacheForRoundWindow<T extends ChatLikeMessage>(params: {
  cache: T[]
  loadedFromEnd: number
  fetchHasMore: boolean
  targetVisibleRounds: number
  fetchPage: (limit: number, offset: number) => Promise<T[] | null>
  isCurrent?: () => boolean
  pageLimit?: number
  maxPages?: number
}): Promise<{
  cache: T[]
  loadedFromEnd: number
  fetchHasMore: boolean
}> {
  const pageLimit = params.pageLimit ?? CHAT_MESSAGE_FETCH_LIMIT
  const maxPages = params.maxPages ?? CHAT_LEADING_ROUND_MAX_ENRICH_PAGES
  let cache = params.cache
  let loadedFromEnd = params.loadedFromEnd
  let fetchHasMore = params.fetchHasMore
  let pagesFetched = 0

  while (
    pagesFetched < maxPages &&
    cacheNeedsMoreForRoundWindow(cache, params.targetVisibleRounds, fetchHasMore)
  ) {
    if (params.isCurrent && !params.isCurrent()) break
    const fetched = await params.fetchPage(pageLimit, loadedFromEnd)
    if (params.isCurrent && !params.isCurrent()) break
    if (!fetched?.length) {
      fetchHasMore = false
      break
    }
    pagesFetched += 1
    fetchHasMore = fetched.length >= pageLimit
    loadedFromEnd += fetched.length
    cache = prependOlderRoundMessages(cache, fetched)
  }

  return { cache, loadedFromEnd, fetchHasMore }
}

/** 从第 startRoundIndex 轮起直到末尾的扁平消息列表 */
export function flattenRoundSlice<T extends ChatLikeMessage>(
  rounds: readonly T[][],
  startRoundIndex: number
): T[] {
  if (rounds.length === 0) return []
  const start = Math.max(0, Math.min(startRoundIndex, rounds.length - 1))
  if (start === 0 && rounds.length === 1) return [...rounds[0]!]
  return rounds.slice(start).flat()
}

/** 首屏：仅展示尾部 CHAT_ROUNDS_PER_PAGE 轮 */
export function computeInitialRoundWindowStart(totalRounds: number): number {
  return Math.max(0, totalRounds - CHAT_ROUNDS_PER_PAGE)
}

/** 上滑加载：窗口向前扩展 CHAT_ROUNDS_PER_PAGE 轮 */
export function expandRoundWindowStart(currentStart: number): number {
  return Math.max(0, currentStart - CHAT_ROUNDS_PER_PAGE)
}

export function isRoundPageStart(roundIndex: number): boolean {
  return roundIndex >= 0 && roundIndex % CHAT_ROUNDS_PER_PAGE === 0
}

export function buildRoundIndexByMessageId<T extends ChatLikeMessage>(
  messages: readonly T[]
): Map<string, number> {
  const rounds = groupMessagesIntoRounds(messages)
  const map = new Map<string, number>()
  rounds.forEach((round, roundIndex) => {
    for (const msg of round) {
      map.set(msg.id, roundIndex)
    }
  })
  return map
}

export function resolveHasMore(roundWindowStart: number, fetchHasMore: boolean): boolean {
  return roundWindowStart > 0 || fetchHasMore
}

/** 按 id 去重，保留首次出现（时间正序列表中取靠前项） */
export function dedupeMessagesById<T extends ChatLikeMessage>(messages: readonly T[]): T[] {
  const seen = new Set<string>()
  const result: T[] = []
  for (const msg of messages) {
    if (seen.has(msg.id)) continue
    seen.add(msg.id)
    result.push(msg)
  }
  return result
}

export function applyCacheToWindow<T extends ChatLikeMessage>(
  cache: readonly T[],
  roundWindowStart: number,
  fetchHasMore: boolean
): { display: T[]; hasMore: boolean; roundWindowStart: number } {
  const uniqueCache = dedupeMessagesById(cache)
  const rounds = groupMessagesIntoRounds(uniqueCache)
  let clampedStart = Math.min(roundWindowStart, computeInitialRoundWindowStart(rounds.length))
  if (
    clampedStart === 0 &&
    fetchHasMore &&
    rounds.length > 1 &&
    leadingRoundNeedsParent(uniqueCache)
  ) {
    clampedStart = 1
  }
  const display = dedupeMessagesById(flattenRoundSlice(rounds, clampedStart))
  return {
    display,
    hasMore: resolveHasMore(clampedStart, fetchHasMore),
    roundWindowStart: clampedStart
  }
}
