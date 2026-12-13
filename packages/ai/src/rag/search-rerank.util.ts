import { timestampToMillis } from '@baishou/shared'
import type { ISearchResult } from './hybrid-search.types'

export interface RerankCandidate {
  result: ISearchResult
  /** 融合排序基准分（hybrid 模式下为 RRF 总分；vector 模式下为相似度原始分） */
  rankScore: number
}

export interface SearchRerankOptions {
  limit: number
  /** 调用方是否显式传入了日期范围（传入日期范围时不叠加时间微衰减） */
  hasDateFilter?: boolean
  /** 同一 (sourceType, sourceId) 来源最多保留的切片数量（默认 3） */
  maxPerSource?: number
  /** MMR 相关性权重 λ（默认 0.75，多样性惩罚权重为 1 - λ = 0.25） */
  mmrLambda?: number
  /** 便于单测注入的当前时间戳（ms） */
  nowMs?: number
}

const DAY_MS = 86_400_000
const DEFAULT_MAX_PER_SOURCE = 3
const DEFAULT_MMR_LAMBDA = 0.75
const RECENCY_FLOOR = 0.92
const RECENCY_SPAN = 0.08
const RECENCY_HALF_SCALE_DAYS = 180
const RECENCY_UNKNOWN_NEUTRAL = 0.96

const HEADER_PREFIX_RE = /^\[[^\]]+\]\s*\n?/

function stripHeaderPrefix(text: string): string {
  return text.replace(HEADER_PREFIX_RE, '').replace(/\s+/g, ' ').trim().toLowerCase()
}

export function buildChar3Grams(text: string): Set<string> {
  const normalized = stripHeaderPrefix(text)
  const grams = new Set<string>()
  if (!normalized) return grams
  const chars = Array.from(normalized)
  if (chars.length <= 3) {
    grams.add(normalized)
    return grams
  }
  for (let i = 0; i <= chars.length - 3; i++) {
    grams.add(`${chars[i]!}${chars[i + 1]!}${chars[i + 2]!}`)
  }
  return grams
}

export function jaccardSimilarity(a: Set<string>, b: Set<string>): number {
  if (a.size === 0 || b.size === 0) return 0
  let intersection = 0
  const [small, large] = a.size <= b.size ? [a, b] : [b, a]
  for (const gram of small) {
    if (large.has(gram)) intersection++
  }
  const union = a.size + b.size - intersection
  return union > 0 ? intersection / union : 0
}

function resolveCandidateTimestampMs(result: ISearchResult): number | undefined {
  if (typeof result.createdAt === 'number' && Number.isFinite(result.createdAt)) {
    const ms = timestampToMillis(result.createdAt)
    if (ms !== undefined) return ms
  }
  const match = result.chunkText.match(/\[(\d{4}-\d{2}-\d{2})(?:\s|\||\])/)
  if (match?.[1]) {
    const parsed = Date.parse(`${match[1]}T00:00:00Z`)
    if (Number.isFinite(parsed)) return parsed
  }
  return undefined
}

function resolveSourceGroupKey(result: ISearchResult): string {
  const sourceType = (result.sourceType ?? '').trim()
  const rawId = (result.sourceId || result.messageId || '').trim().replace(/_chunk_\d+$/, '')
  return `${sourceType}:${rawId || result.sessionId}`
}

/**
 * 检索融合后的轻量重排管线：
 * 1. 未指定日期范围时叠加轻量时间微衰减（最大摆幅 8%，不压过强相关旧记忆）；
 * 2. 单篇 (sourceType, sourceId) 上限（默认 3 块）；
 * 3. 3-gram Jaccard 贪心 MMR（λ = 0.75）去冗余。
 */
export function rerankWithDiversity(
  candidates: ReadonlyArray<RerankCandidate>,
  options: SearchRerankOptions
): ISearchResult[] {
  const limit = Math.max(0, Math.trunc(options.limit))
  if (limit === 0 || candidates.length === 0) return []

  const hasDateFilter = Boolean(options.hasDateFilter)
  const maxPerSource = Math.max(1, options.maxPerSource ?? DEFAULT_MAX_PER_SOURCE)
  const lambda = options.mmrLambda ?? DEFAULT_MMR_LAMBDA
  const nowMs = options.nowMs ?? Date.now()

  let maxRankScore = 0
  for (const c of candidates) {
    if (c.rankScore > maxRankScore) maxRankScore = c.rankScore
  }

  const enriched = candidates.map((c, idx) => {
    const normRel = maxRankScore > 0 ? c.rankScore / maxRankScore : 1 / (idx + 1)
    let recencyFactor = 1.0
    if (!hasDateFilter) {
      const tsMs = resolveCandidateTimestampMs(c.result)
      if (tsMs !== undefined) {
        const ageDays = Math.max(0, (nowMs - tsMs) / DAY_MS)
        recencyFactor = RECENCY_FLOOR + RECENCY_SPAN * Math.exp(-ageDays / RECENCY_HALF_SCALE_DAYS)
      } else {
        recencyFactor = RECENCY_UNKNOWN_NEUTRAL
      }
    }
    return {
      result: c.result,
      adjustedRel: normRel * recencyFactor,
      sourceKey: resolveSourceGroupKey(c.result),
      grams: buildChar3Grams(c.result.chunkText),
      picked: false
    }
  })

  const selected: Array<(typeof enriched)[number]> = []
  const sourceCounts = new Map<string, number>()

  while (selected.length < limit) {
    let bestIdx = -1
    let bestMmr = -Infinity

    for (let i = 0; i < enriched.length; i++) {
      const item = enriched[i]!
      if (item.picked) continue
      if ((sourceCounts.get(item.sourceKey) ?? 0) >= maxPerSource) continue

      let mmrScore: number
      if (selected.length === 0) {
        mmrScore = item.adjustedRel
      } else {
        let maxSim = 0
        for (const chosen of selected) {
          const sim = jaccardSimilarity(item.grams, chosen.grams)
          if (sim > maxSim) maxSim = sim
        }
        mmrScore = lambda * item.adjustedRel - (1 - lambda) * maxSim
      }

      if (mmrScore > bestMmr) {
        bestMmr = mmrScore
        bestIdx = i
      }
    }

    if (bestIdx === -1) break
    const chosen = enriched[bestIdx]!
    chosen.picked = true
    selected.push(chosen)
    sourceCounts.set(chosen.sourceKey, (sourceCounts.get(chosen.sourceKey) ?? 0) + 1)
  }

  return selected.map((item) => item.result)
}
