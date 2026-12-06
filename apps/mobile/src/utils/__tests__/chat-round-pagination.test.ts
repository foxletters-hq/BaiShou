import { describe, expect, it, vi } from 'vitest'
import {
  CHAT_ROUNDS_PER_PAGE,
  applyCacheToWindow,
  enrichCacheForRoundWindow,
  leadingRoundNeedsParent
} from '../chat-round-pagination'
import { resolveLatestCompactionAnchor } from '../../hooks/useAgentSession.helpers'

describe('mobile chat-round-pagination & compaction anchor', () => {
  it('sets CHAT_ROUNDS_PER_PAGE to 6 to match desktop', () => {
    expect(CHAT_ROUNDS_PER_PAGE).toBe(6)
  })

  it('detects orphan leading assistant half-rounds and trims them when DB still has older pages', () => {
    const cache = [
      { id: 'orphan-ai', role: 'assistant' },
      { id: 'u1', role: 'user' },
      { id: 'a1', role: 'assistant' }
    ]
    expect(leadingRoundNeedsParent(cache)).toBe(true)

    const win = applyCacheToWindow(cache, 0, true)
    expect(win.roundWindowStart).toBe(1)
    expect(win.display.map((m) => m.id)).toEqual(['u1', 'a1'])
    expect(win.hasMore).toBe(true)
  })

  it('enriches older pages when cached complete rounds are fewer than targetVisibleRounds', async () => {
    const initialCache = [
      { id: 'orphan-ai', role: 'assistant' },
      { id: 'u2', role: 'user' },
      { id: 'a2', role: 'assistant' }
    ]
    const fetchPage = vi.fn(async () => [{ id: 'u1', role: 'user' }])

    const enriched = await enrichCacheForRoundWindow({
      cache: initialCache,
      loadedFromEnd: 3,
      fetchHasMore: true,
      targetVisibleRounds: 2,
      pageLimit: 60,
      fetchPage
    })

    expect(fetchPage).toHaveBeenCalledTimes(1)
    expect(enriched.cache.map((m) => m.id)).toEqual(['u1', 'orphan-ai', 'u2', 'a2'])
    expect(leadingRoundNeedsParent(enriched.cache)).toBe(false)
  })

  it('resolves latest non-failed compactionAnchor from user messages', () => {
    const anchor = resolveLatestCompactionAnchor([
      {
        id: 'u1',
        role: 'user',
        content: 'old',
        timestamp: new Date(),
        orderIndex: 1,
        compactionRecord: { status: 'completed', streamTranscript: '摘要 1' }
      } as never,
      {
        id: 'u2',
        role: 'user',
        content: 'newer',
        timestamp: new Date(),
        orderIndex: 5,
        compactionRecord: { status: 'completed', streamTranscript: '最新手札' }
      } as never
    ])
    expect(anchor?.messageId).toBe('u2')
    expect(anchor?.record.streamTranscript).toBe('最新手札')
  })
})
