import { describe, expect, it } from 'vitest'
import { applyIngestedTailToPagination, type SessionMessage } from '../useAgentSession.helpers'

function buildRounds(startRound: number, count: number): SessionMessage[] {
  const list: SessionMessage[] = []
  for (let i = startRound; i < startRound + count; i += 1) {
    list.push(
      {
        id: `u-${i}`,
        role: 'user',
        content: `user ${i}`,
        timestamp: new Date(1_700_000_000_000 + i * 2000)
      },
      {
        id: `a-${i}`,
        role: 'assistant',
        content: `assistant ${i}`,
        timestamp: new Date(1_700_000_001_000 + i * 2000)
      }
    )
  }
  return list
}

describe('applyIngestedTailToPagination', () => {
  it('preserves currently visible top round when refreshing tail after a turn in a long session', () => {
    const initialCache = buildRounds(0, 30)
    const paginationRefs = {
      messageCacheRef: { current: initialCache },
      roundWindowStartRef: { current: 24 },
      loadedFromEndRef: { current: initialCache.length },
      fetchHasMoreRef: { current: true }
    }

    const storeBeforeFinish: SessionMessage[] = [
      ...initialCache.slice(24 * 2),
      {
        id: 'u-30',
        role: 'user',
        content: 'user 30',
        timestamp: new Date(1_700_000_100_000)
      }
    ]

    const fetchedAfterFinish = buildRounds(1, 30)

    const start = applyIngestedTailToPagination({
      fetched: fetchedAfterFinish,
      preserveWindow: true,
      storeMessages: storeBeforeFinish,
      paginationRefs
    })

    expect(paginationRefs.messageCacheRef.current).toHaveLength(62)
    expect(start).toBe(24)
    expect(paginationRefs.messageCacheRef.current[start * 2]?.id).toBe('u-24')

    const resetStart = applyIngestedTailToPagination({
      fetched: fetchedAfterFinish,
      preserveWindow: false,
      storeMessages: storeBeforeFinish,
      paginationRefs
    })
    expect(paginationRefs.messageCacheRef.current).toHaveLength(60)
    expect(resetStart).toBe(24)
    expect(paginationRefs.messageCacheRef.current[resetStart * 2]?.id).toBe('u-25')
  })
})
