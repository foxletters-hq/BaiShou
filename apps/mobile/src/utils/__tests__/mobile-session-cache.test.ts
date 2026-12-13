import { beforeEach, describe, expect, it, vi } from 'vitest'
import { applyCacheInvalidation, globalCacheRegistry } from '@baishou/shared/cache'

vi.mock('../../lib/assistant-avatar-display.util', () => ({
  invalidateAllAvatarDisplayCaches: vi.fn()
}))
vi.mock('../../lib/user-avatar-display.util', () => ({
  invalidateUserAvatarDisplayCache: vi.fn()
}))
vi.mock('../../lib/summary-dashboard-cache', () => ({
  registerSummaryDashboardCacheStore: vi.fn()
}))
vi.mock('../mobile-attachment-image-cache', () => ({
  clearAllAttachmentImageCaches: vi.fn()
}))
vi.mock('../../services/mobile-mcp-context.service', () => ({
  invalidateMobileMcpToolContextCache: vi.fn()
}))
vi.mock('../../screens/SettingsScreen/utils/provider-settings', () => ({
  clearProviderSettingsCache: vi.fn()
}))

import {
  captureMobileSessionCacheToken,
  clearAllMobileSessionCaches,
  invalidateMobileSessionCache,
  invalidateMobileSessionMessageCache,
  invalidateOtherMobileSessionCaches,
  isMobileSessionCacheTokenCurrent,
  mobileSessionMessageCache,
  mobileSessionMetaCache,
  patchSessionMessageTextInPlace
} from '../mobile-session-cache'
import { registerMobileCacheStores } from '../../cache/register-mobile-cache-stores'
import { CHAT_MESSAGE_FETCH_LIMIT } from '../chat-round-pagination'
import type { SessionMessage } from '../../hooks/useAgentSession.helpers'

function makeMsg(id: string, role: 'user' | 'assistant' = 'user'): SessionMessage {
  return {
    id,
    role,
    content: `content-${id}`,
    timestamp: new Date('2026-01-01T00:00:00.000Z')
  }
}

describe('mobile-session-cache', () => {
  beforeEach(() => {
    clearAllMobileSessionCaches()
  })

  it('evicts least-recently-used sessions beyond capacity 8 and refreshes order on get', () => {
    for (let i = 1; i <= 8; i += 1) {
      mobileSessionMessageCache.set(`s-${i}`, {
        vaultId: 'vault-a',
        messages: [makeMsg(`m-${i}`)],
        loadedFromEnd: 1,
        fetchHasMore: false,
        compactionAnchor: null,
        compactionAnchorResolved: true
      })
    }

    // Touch s-1 so s-2 becomes oldest
    expect(mobileSessionMessageCache.get('vault-a', 's-1')?.messages[0]?.id).toBe('m-1')

    mobileSessionMessageCache.set('s-9', {
      vaultId: 'vault-a',
      messages: [makeMsg('m-9')],
      loadedFromEnd: 1,
      fetchHasMore: false,
      compactionAnchor: null,
      compactionAnchorResolved: true
    })

    expect(mobileSessionMessageCache.get('vault-a', 's-1')).toBeDefined()
    expect(mobileSessionMessageCache.get('vault-a', 's-2')).toBeUndefined()
    expect(mobileSessionMessageCache.get('vault-a', 's-9')).toBeDefined()
  })

  it('isolates cached messages and metadata across vaults and trims oversized tails to fetch limit', () => {
    const oversized = Array.from({ length: CHAT_MESSAGE_FETCH_LIMIT + 15 }, (_, idx) =>
      makeMsg(`msg-${idx + 1}`, idx % 2 === 0 ? 'user' : 'assistant')
    )
    mobileSessionMessageCache.set('s-long', {
      vaultId: 'vault-a',
      messages: oversized,
      loadedFromEnd: oversized.length,
      fetchHasMore: false,
      compactionAnchor: null,
      compactionAnchorResolved: false
    })

    const hit = mobileSessionMessageCache.get('vault-a', 's-long')
    expect(hit?.messages).toHaveLength(CHAT_MESSAGE_FETCH_LIMIT)
    expect(hit?.messages[0]?.id).toBe('msg-16')
    expect(hit?.fetchHasMore).toBe(true)

    mobileSessionMessageCache.updateCompactionAnchor('vault-a', 's-long', {
      messageId: 'msg-70',
      record: { status: 'completed', streamTranscript: 'summary text' }
    })
    const updated = mobileSessionMessageCache.get('vault-a', 's-long')
    expect(updated?.compactionAnchor?.messageId).toBe('msg-70')
    expect(updated?.compactionAnchorResolved).toBe(true)

    // Cross-vault lookup must miss and purge the mismatched entry
    expect(mobileSessionMessageCache.get('vault-b', 's-long')).toBeUndefined()
    expect(mobileSessionMessageCache.get('vault-a', 's-long')).toBeUndefined()
  })

  it('primes and patches session metadata while supporting selective and full invalidation', () => {
    mobileSessionMetaCache.primeMany('vault-a', [
      {
        id: 's-1',
        assistantId: 'ast-1',
        providerId: 'openai',
        modelId: 'gpt-5',
        totalInputTokens: 120,
        totalOutputTokens: 45,
        totalCostMicros: 300
      },
      {
        id: 's-2',
        assistantId: 'ast-2',
        providerId: 'anthropic',
        modelId: 'claude-4',
        totalInputTokens: 50,
        totalOutputTokens: 20,
        totalCostMicros: 100
      }
    ])

    expect(mobileSessionMetaCache.get('vault-a', 's-1')).toMatchObject({
      assistantId: 'ast-1',
      providerId: 'openai',
      modelId: 'gpt-5',
      totalInputTokens: 120
    })

    mobileSessionMetaCache.patch('vault-a', 's-1', { modelId: 'gpt-5-mini' })
    expect(mobileSessionMetaCache.get('vault-a', 's-1')?.modelId).toBe('gpt-5-mini')
    expect(mobileSessionMetaCache.get('vault-a', 's-1')?.assistantId).toBe('ast-1')

    mobileSessionMessageCache.set('s-1', {
      vaultId: 'vault-a',
      messages: [makeMsg('m-1')],
      loadedFromEnd: 1,
      fetchHasMore: false,
      compactionAnchor: null,
      compactionAnchorResolved: true
    })

    // Message-only invalidation keeps metadata intact
    invalidateMobileSessionMessageCache('s-1')
    expect(mobileSessionMessageCache.get('vault-a', 's-1')).toBeUndefined()
    expect(mobileSessionMetaCache.get('vault-a', 's-1')).toBeDefined()

    // Full invalidation drops both
    invalidateMobileSessionCache('s-1')
    expect(mobileSessionMetaCache.get('vault-a', 's-1')).toBeUndefined()
    expect(mobileSessionMetaCache.get('vault-a', 's-2')).toBeDefined()
  })

  it('refuses to insert incomplete metadata on patch miss (P0 #3)', () => {
    const patched = mobileSessionMetaCache.patch('vault-a', 's-missing', {
      providerId: 'openai',
      modelId: 'gpt-5'
    })
    expect(patched).toBe(false)
    expect(mobileSessionMetaCache.get('vault-a', 's-missing')).toBeUndefined()
  })

  it('rejects stale setIfCurrent writes after single-session or global invalidation (P0 #2)', () => {
    const tokenA = captureMobileSessionCacheToken('s-a')
    const tokenB = captureMobileSessionCacheToken('s-b')
    expect(isMobileSessionCacheTokenCurrent(tokenA, 's-a')).toBe(true)

    invalidateMobileSessionMessageCache('s-a')
    expect(isMobileSessionCacheTokenCurrent(tokenA, 's-a')).toBe(false)
    expect(isMobileSessionCacheTokenCurrent(tokenB, 's-b')).toBe(true)

    expect(
      mobileSessionMessageCache.setIfCurrent(
        's-a',
        {
          vaultId: 'vault-a',
          messages: [makeMsg('stale')],
          loadedFromEnd: 1,
          fetchHasMore: false,
          compactionAnchor: null,
          compactionAnchorResolved: true
        },
        tokenA
      )
    ).toBe(false)
    expect(mobileSessionMessageCache.get('vault-a', 's-a')).toBeUndefined()

    expect(
      mobileSessionMessageCache.setIfCurrent(
        's-b',
        {
          vaultId: 'vault-a',
          messages: [makeMsg('fresh-b')],
          loadedFromEnd: 1,
          fetchHasMore: false,
          compactionAnchor: null,
          compactionAnchorResolved: true
        },
        tokenB
      )
    ).toBe(true)

    // clearExcept keeps only s-b while invalidating other cached sessions and global epoch
    mobileSessionMessageCache.set('s-c', {
      vaultId: 'vault-a',
      messages: [makeMsg('c-1')],
      loadedFromEnd: 1,
      fetchHasMore: false,
      compactionAnchor: null,
      compactionAnchorResolved: true
    })
    const keptToken = invalidateOtherMobileSessionCaches('s-b')
    expect(mobileSessionMessageCache.has('vault-a', 's-b')).toBe(true)
    expect(mobileSessionMessageCache.has('vault-a', 's-c')).toBe(false)
    expect(isMobileSessionCacheTokenCurrent(tokenB, 's-b')).toBe(false)
    expect(isMobileSessionCacheTokenCurrent(keptToken, 's-b')).toBe(true)
  })

  it('clears mobile session caches through globalCacheRegistry on sync, vault switch, and assistant delete', () => {
    registerMobileCacheStores()
    const seed = () => {
      mobileSessionMessageCache.set('s-sync', {
        vaultId: 'vault-a',
        messages: [makeMsg('m-sync')],
        loadedFromEnd: 1,
        fetchHasMore: false,
        compactionAnchor: null,
        compactionAnchorResolved: true
      })
      mobileSessionMetaCache.set({
        id: 's-sync',
        vaultId: 'vault-a',
        assistantId: 'ast-1',
        modelId: 'gpt-5'
      })
    }

    seed()
    applyCacheInvalidation(
      { domain: 'sync', action: 'complete', reason: 'incremental-sync', timestamp: Date.now() },
      globalCacheRegistry
    )
    expect(mobileSessionMessageCache.has('vault-a', 's-sync')).toBe(false)
    expect(mobileSessionMetaCache.get('vault-a', 's-sync')).toBeUndefined()

    seed()
    applyCacheInvalidation(
      {
        domain: 'settings',
        action: 'update',
        meta: { key: 'assistant_ast-1' },
        reason: 'assistant-delete',
        timestamp: Date.now()
      },
      globalCacheRegistry
    )
    expect(mobileSessionMessageCache.has('vault-a', 's-sync')).toBe(false)
    expect(mobileSessionMetaCache.get('vault-a', 's-sync')).toBeUndefined()
  })

  it('patches simple text parts in place and marks complex parts for DB reload', () => {
    const simple = patchSessionMessageTextInPlace(
      {
        content: 'old',
        parts: [
          { id: 'p-1', type: 'text', data: { text: 'old', displayText: 'old display' } }
        ] as any
      },
      'new text'
    )
    expect(simple.kind).toBe('patched')
    if (simple.kind === 'patched') {
      expect(simple.message.content).toBe('new text')
      expect((simple.message.parts?.[0]?.data as Record<string, unknown>)?.text).toBe('new text')
      expect(
        (simple.message.parts?.[0]?.data as Record<string, unknown>)?.displayText
      ).toBeUndefined()
    }

    const withReasoning = patchSessionMessageTextInPlace(
      {
        content: 'old',
        parts: [
          { id: 'p-r', type: 'text', data: { text: 'thought', isReasoning: true } },
          { id: 'p-t', type: 'text', data: { text: 'old' } }
        ] as any
      },
      'new text'
    )
    expect(withReasoning.kind).toBe('complex')

    const multiText = patchSessionMessageTextInPlace(
      {
        content: 'a\nb',
        parts: [
          { id: 'p-1', type: 'text', data: { text: 'a' } },
          { id: 'p-2', type: 'text', data: { text: 'b' } }
        ] as any
      },
      'new text'
    )
    expect(multiText.kind).toBe('complex')
  })
})
