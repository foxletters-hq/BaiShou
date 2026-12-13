export interface PendingEmbedCounts {
  diaries: number
  memories: number
  graphNodes: number
  /** 常规记忆待嵌入合计。 */
  total: number
}

export const EMPTY_PENDING_EMBED_COUNTS: PendingEmbedCounts = {
  diaries: 0,
  memories: 0,
  graphNodes: 0,
  total: 0
}

/** 与 memory-readiness.util 的 nonNegativeCount 同一口径：非有限值归零，负数归零，小数向下取整。 */
function nonNegativeCount(value: number): number {
  if (!Number.isFinite(value)) return 0
  return Math.max(0, Math.floor(value))
}

export function buildPendingEmbedCounts(input: {
  unindexedDiaryCount: number
  missingMemoryCount: number
  missingGraphNodeCount: number
}): PendingEmbedCounts {
  const diaries = nonNegativeCount(input.unindexedDiaryCount)
  const memories = nonNegativeCount(input.missingMemoryCount)
  const graphNodes = nonNegativeCount(input.missingGraphNodeCount)
  return {
    diaries,
    memories,
    graphNodes,
    total: diaries + memories + graphNodes
  }
}

/** listUnembeddedLiveNodes 的计数口径：空列表或抛错都记 0。 */
export async function countPendingFromUnembeddedList(
  listUnembeddedLiveNodes: () => Promise<ReadonlyArray<unknown> | null | undefined>
): Promise<number> {
  try {
    const rows = await listUnembeddedLiveNodes()
    if (!Array.isArray(rows)) return 0
    return rows.length
  } catch {
    return 0
  }
}

export function createPendingEmbedCountCache() {
  let cached: PendingEmbedCounts | null = null
  let inflight: Promise<PendingEmbedCounts> | null = null
  let generation = 0

  return {
    invalidate(): void {
      cached = null
      inflight = null
      generation += 1
    },
    async get(loader: () => Promise<PendingEmbedCounts>): Promise<PendingEmbedCounts> {
      if (cached) return cached
      if (inflight) return inflight
      const started = generation
      inflight = loader()
        .then((value) => {
          if (started === generation) cached = value
          return value
        })
        .finally(() => {
          if (started === generation) inflight = null
        })
      return inflight
    }
  }
}
