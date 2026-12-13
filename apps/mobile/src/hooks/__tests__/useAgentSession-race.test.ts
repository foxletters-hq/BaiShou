import { beforeEach, describe, expect, it, vi } from 'vitest'

const hookSlots: unknown[] = []
let slotCursor = 0
const mountedEffects: Array<() => void | (() => void)> = []
const effectCleanups: Array<(() => void) | void> = []

function beginRender() {
  slotCursor = 0
}

vi.mock('react', () => ({
  useRef: (initial: unknown) => {
    const idx = slotCursor++
    if (!(idx in hookSlots)) {
      hookSlots[idx] = { current: initial }
    }
    return hookSlots[idx]
  },
  useState: (initial: unknown) => {
    const idx = slotCursor++
    if (!(idx in hookSlots)) {
      hookSlots[idx] = typeof initial === 'function' ? (initial as () => unknown)() : initial
    }
    const setState = (next: unknown) => {
      hookSlots[idx] =
        typeof next === 'function' ? (next as (prev: unknown) => unknown)(hookSlots[idx]) : next
    }
    return [hookSlots[idx], setState]
  },
  useCallback: <T extends (...args: any[]) => any>(fn: T) => fn,
  useMemo: <T>(factory: () => T) => factory(),
  useEffect: (fn: () => void | (() => void)) => {
    const idx = slotCursor++
    if (!(idx in hookSlots)) {
      hookSlots[idx] = true
      mountedEffects.push(fn)
    }
  }
}))

vi.mock('@react-navigation/native', () => ({
  useFocusEffect: vi.fn()
}))

vi.mock('react-i18next', async (importOriginal) => {
  const actual = await importOriginal<typeof import('react-i18next')>()
  return {
    ...actual,
    useTranslation: () => ({ t: (_k: string, fallback?: string) => fallback ?? _k })
  }
})

vi.mock('../../utils/agent-scroll-diagnostics', () => ({
  logAgentScrollEvent: vi.fn()
}))

vi.mock('@baishou/store', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@baishou/store')>()
  const mockedUseAgentStore = Object.assign(
    (selector?: (s: any) => any) =>
      selector ? selector(actual.useAgentStore.getState()) : actual.useAgentStore.getState(),
    actual.useAgentStore
  )
  return {
    ...actual,
    useAgentStore: mockedUseAgentStore
  }
})

vi.mock('@baishou/ui/native', () => ({
  useNativeToast: () => ({
    showError: vi.fn(),
    showInfo: vi.fn(),
    showSuccess: vi.fn()
  })
}))

const mockGetMessagesBySession = vi.fn()
const mockAssertInVault = vi.fn(async () => true)
const mockVaultService = {
  getActiveVault: () => ({ id: 'vlt_live_alpha_01', name: 'Personal' })
}

vi.mock('../../providers/BaishouProvider', () => ({
  useBaishou: () => ({
    dbReady: true,
    vaultSwitching: false,
    vaultRevision: 1,
    storageIndexing: false,
    ecosystemResyncEpoch: 0,
    services: {
      vaultService: mockVaultService,
      pathService: {
        getRootDirectory: async () => '/vault',
        getAttachmentsBaseDirectory: async () => '/vault/Attachments'
      },
      sessionManager: {
        getMessagesBySession: (...args: unknown[]) => mockGetMessagesBySession(...args),
        upsertSession: vi.fn(),
        deleteSessions: vi.fn(),
        togglePin: vi.fn(),
        updateTitle: vi.fn()
      }
    }
  })
}))

vi.mock('../../utils/mobile-session-vault.util', () => ({
  assertMobileSessionInActiveVault: (...args: unknown[]) => mockAssertInVault(...(args as [])),
  resolveMobileActiveVaultId: () => 'vault-1',
  withMobileActiveVaultService: (runtime: Record<string, unknown>, vaultService: unknown) => ({
    ...runtime,
    vaultService
  })
}))

import {
  claimAgentStreamSession,
  releaseAgentStreamSession,
  resetSharedSessionInboxForTests
} from '@baishou/ai'
import { useAgentStore } from '@baishou/store'
import { agentDbRuntimeRef } from '../../services/mobile-agent-db-runtime-ref'
import {
  clearAllMobileSessionCaches,
  mobileSessionMessageCache
} from '../../utils/mobile-session-cache'
import { useAgentSession } from '../useAgentSession'

function createDeferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (reason?: unknown) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

function RenderSessionHook() {
  return useAgentSession() as unknown as null
}

function mountHook() {
  beginRender()
  const api = RenderSessionHook() as unknown as ReturnType<typeof useAgentSession>
  while (mountedEffects.length > 0) {
    const eff = mountedEffects.shift()!
    effectCleanups.push(eff())
  }
  return api
}

function rerenderHook() {
  beginRender()
  return RenderSessionHook() as unknown as ReturnType<typeof useAgentSession>
}

describe('useAgentSession concurrency & busy-guard fixes (Item #5 Races #1-#3)', () => {
  beforeEach(() => {
    while (effectCleanups.length > 0) {
      const cleanup = effectCleanups.pop()
      if (typeof cleanup === 'function') cleanup()
    }
    hookSlots.length = 0
    mountedEffects.length = 0
    slotCursor = 0
    agentDbRuntimeRef.current = null
    mockGetMessagesBySession.mockReset()
    mockAssertInVault.mockReset()
    mockAssertInVault.mockResolvedValue(true)
    clearAllMobileSessionCaches()
    resetSharedSessionInboxForTests()
    useAgentStore.setState({
      messages: [],
      isLoading: false,
      toolCalls: {},
      currentSessionId: null
    })
  })

  it('Race #1: loadMessages does NOT clear optimistic userMsg or set isLoading=false while stream is busy on wasNewSession', async () => {
    const sessionId = 'new-session-1'
    const claim = claimAgentStreamSession(sessionId)

    try {
      useAgentStore.getState().setCurrentSessionId(sessionId)
      useAgentStore.getState().addMessage({
        id: 'user-msg-1',
        role: 'user',
        content: '你好，帮我想一下',
        timestamp: new Date()
      })
      useAgentStore.getState().setLoading(true)

      mockGetMessagesBySession.mockResolvedValue([])

      const api = mountHook()
      await api.loadMessages(sessionId)

      const state = useAgentStore.getState()
      expect(state.isLoading).toBe(true)
      expect(state.messages).toHaveLength(1)
      expect(state.messages[0]?.id).toBe('user-msg-1')
      expect(mockGetMessagesBySession).not.toHaveBeenCalled()
    } finally {
      releaseAgentStreamSession(sessionId, claim.generation)
    }
  })

  it('Race #3: refreshSessionMessages returns false (NOT true) when invalidated by bumpReloadEpoch mid-flight', async () => {
    const sessionId = 'sess-epoch'
    useAgentStore.getState().setCurrentSessionId(sessionId)

    const deferredRows = createDeferred<any[]>()
    mockGetMessagesBySession.mockReturnValueOnce(deferredRows.promise)

    const api = mountHook()
    const pendingRefresh = api.refreshSessionMessages(sessionId, { commitToUi: true })

    // Bump epoch before DB query resolves (simulating truncate/retry invalidation)
    api.bumpReloadEpoch()

    deferredRows.resolve([
      {
        id: 'stale-msg',
        role: 'assistant',
        createdAt: new Date().toISOString(),
        parts: [{ type: 'text', data: { text: 'stale reply' } }]
      }
    ])

    const ok = await pendingRefresh
    expect(ok).toBe(false)
    expect(useAgentStore.getState().messages).toHaveLength(0)
  })

  it('Race #2: monotonic fetchSeqRef enforces latest-wins when earlier DB read resolves after newer DB read', async () => {
    const sessionId = 'sess-seq'
    useAgentStore.getState().setCurrentSessionId(sessionId)
    mockGetMessagesBySession.mockResolvedValueOnce([])

    const api = mountHook()
    await new Promise((r) => setTimeout(r, 0))

    const slowPrePersistRead = createDeferred<any[]>()
    const fastPostPersistRead = createDeferred<any[]>()

    mockGetMessagesBySession
      .mockReset()
      .mockReturnValueOnce(slowPrePersistRead.promise)
      .mockReturnValueOnce(fastPostPersistRead.promise)

    // Request #1 starts earlier (returns only user message)
    const req1 = api.refreshSessionMessages(sessionId, { preserveWindow: true, commitToUi: true })
    // Request #2 starts later after assistant reply persisted
    const req2 = api.refreshSessionMessages(sessionId, { preserveWindow: true, commitToUi: true })

    fastPostPersistRead.resolve([
      {
        id: 'u-1',
        role: 'user',
        createdAt: new Date().toISOString(),
        parts: [{ type: 'text', data: { text: 'question' } }]
      },
      {
        id: 'a-1',
        role: 'assistant',
        createdAt: new Date().toISOString(),
        parts: [{ type: 'text', data: { text: 'spoken answer that must not disappear' } }]
      }
    ])

    expect(await req2).toBe(true)
    expect(useAgentStore.getState().messages.map((m) => m.id)).toEqual(['u-1', 'a-1'])

    // Now slow Request #1 resolves late with stale [u-1] only — must NOT clobber [u-1, a-1]!
    slowPrePersistRead.resolve([
      {
        id: 'u-1',
        role: 'user',
        createdAt: new Date().toISOString(),
        parts: [{ type: 'text', data: { text: 'question' } }]
      }
    ])

    // Returns true because newer seq #2 already committed for this session in the same epoch
    expect(await req1).toBe(true)
    expect(useAgentStore.getState().messages.map((m) => m.id)).toEqual(['u-1', 'a-1'])
  })

  it('returns false when in-flight refresh is superseded by switching active session', async () => {
    const sessionA = 'sess-a'
    const sessionB = 'sess-b'
    useAgentStore.getState().setCurrentSessionId(sessionA)

    const deferredA = createDeferred<any[]>()
    mockGetMessagesBySession.mockReturnValueOnce(deferredA.promise)

    const api = mountHook()
    const reqA = api.refreshSessionMessages(sessionA, { commitToUi: true })

    api.setCurrentSessionId(sessionB)
    rerenderHook()

    deferredA.resolve([
      {
        id: 'a-stale',
        role: 'assistant',
        createdAt: new Date().toISOString(),
        parts: [{ type: 'text', data: { text: 'wrong session' } }]
      }
    ])

    expect(await reqA).toBe(false)
    expect(useAgentStore.getState().messages).toHaveLength(0)
  })

  it('retains services.vaultService when agentDbRuntimeRef.current overrides services', async () => {
    const recoveredSessionManager = {
      getMessagesBySession: vi.fn().mockResolvedValue([]),
      getSessionById: vi.fn()
    }
    agentDbRuntimeRef.current = {
      sessionManager: recoveredSessionManager
    } as unknown as typeof agentDbRuntimeRef.current
    mockGetMessagesBySession.mockResolvedValue([])

    const api = mountHook()
    await api.refreshSessionMessages('sess_demo_01')
    await api.handleSelectSession('sess_demo_01')

    expect(mockAssertInVault).toHaveBeenCalledTimes(2)
    expect(mockAssertInVault).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({
        sessionManager: recoveredSessionManager,
        vaultService: mockVaultService
      }),
      'sess_demo_01'
    )
    expect(mockAssertInVault).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({
        sessionManager: recoveredSessionManager,
        vaultService: mockVaultService
      }),
      'sess_demo_01'
    )
  })

  it('switches immediately from LRU cache without redundant DB reads or clearing messages', async () => {
    mobileSessionMessageCache.set('sess-cached-b', {
      vaultId: 'vault-1',
      messages: [
        {
          id: 'u-b1',
          role: 'user',
          content: 'cached hello',
          timestamp: new Date('2026-01-01T00:00:00.000Z')
        },
        {
          id: 'a-b1',
          role: 'assistant',
          content: 'cached reply',
          timestamp: new Date('2026-01-01T00:00:01.000Z')
        }
      ],
      loadedFromEnd: 2,
      fetchHasMore: false,
      compactionAnchor: null,
      compactionAnchorResolved: true
    })

    const api = mountHook()
    await api.handleSelectSession('sess-cached-b')

    expect(mockGetMessagesBySession).not.toHaveBeenCalled()
    expect(useAgentStore.getState().currentSessionId).toBe('sess-cached-b')
    expect(useAgentStore.getState().messages.map((m) => m.id)).toEqual(['u-b1', 'a-b1'])
    expect(mockAssertInVault).toHaveBeenCalledTimes(1)

    // Re-selecting the same already-loaded session does not wipe or re-query DB
    await api.handleSelectSession('sess-cached-b')
    expect(mockGetMessagesBySession).not.toHaveBeenCalled()
    expect(useAgentStore.getState().messages.map((m) => m.id)).toEqual(['u-b1', 'a-b1'])
  })

  it('deduplicates concurrent prefetchSession calls and serves handleSelectSession from warmed cache', async () => {
    const deferredRows = createDeferred<any[]>()
    mockGetMessagesBySession.mockReturnValueOnce(deferredRows.promise)

    const api = mountHook()
    const p1 = api.prefetchSession('sess-warm')
    const p2 = api.prefetchSession('sess-warm')
    await new Promise((r) => setTimeout(r, 0))
    expect(mockGetMessagesBySession).toHaveBeenCalledTimes(1)

    deferredRows.resolve([
      {
        id: 'u-w1',
        role: 'user',
        createdAt: new Date('2026-01-01T00:00:00.000Z').toISOString(),
        parts: [{ type: 'text', data: { text: 'prefetched question' } }]
      }
    ])

    expect(await Promise.all([p1, p2])).toEqual([true, true])

    await api.handleSelectSession('sess-warm')
    expect(mockGetMessagesBySession).toHaveBeenCalledTimes(1)
    expect(useAgentStore.getState().currentSessionId).toBe('sess-warm')
    expect(useAgentStore.getState().messages.map((m) => m.id)).toEqual(['u-w1'])
  })

  it('ignores stale handleSelectSession when a newer selection resolves first', async () => {
    const slowVaultCheck = createDeferred<boolean>()
    const fastVaultCheck = createDeferred<boolean>()
    mockAssertInVault
      .mockReturnValueOnce(slowVaultCheck.promise)
      .mockReturnValueOnce(fastVaultCheck.promise)

    mobileSessionMessageCache.set('sess-old', {
      vaultId: 'vault-1',
      messages: [
        {
          id: 'm-old',
          role: 'user',
          content: 'old',
          timestamp: new Date('2026-01-01T00:00:00.000Z')
        }
      ],
      loadedFromEnd: 1,
      fetchHasMore: false,
      compactionAnchor: null,
      compactionAnchorResolved: true
    })
    mobileSessionMessageCache.set('sess-new', {
      vaultId: 'vault-1',
      messages: [
        {
          id: 'm-new',
          role: 'user',
          content: 'new',
          timestamp: new Date('2026-01-01T00:00:00.000Z')
        }
      ],
      loadedFromEnd: 1,
      fetchHasMore: false,
      compactionAnchor: null,
      compactionAnchorResolved: true
    })

    const api = mountHook()
    const selectOld = api.handleSelectSession('sess-old')
    const selectNew = api.handleSelectSession('sess-new')

    fastVaultCheck.resolve(true)
    await selectNew
    expect(useAgentStore.getState().currentSessionId).toBe('sess-new')
    expect(useAgentStore.getState().messages.map((m) => m.id)).toEqual(['m-new'])

    slowVaultCheck.resolve(true)
    await selectOld
    expect(useAgentStore.getState().currentSessionId).toBe('sess-new')
    expect(useAgentStore.getState().messages.map((m) => m.id)).toEqual(['m-new'])
  })

  it('switches away from and back to an actively streaming/compressing session without keeping previous session messages', async () => {
    const sessionA = 'sess-compressing-a'
    const sessionB = 'sess-other-b'
    const claim = claimAgentStreamSession(sessionA)

    try {
      // Seed stale LRU entry for A and normal LRU entry for B
      mobileSessionMessageCache.set(sessionA, {
        vaultId: 'vault-1',
        messages: [
          {
            id: 'a-stale-cached',
            role: 'user',
            content: 'stale cache',
            timestamp: new Date('2026-01-01T00:00:00.000Z')
          }
        ],
        loadedFromEnd: 1,
        fetchHasMore: false,
        compactionAnchor: null,
        compactionAnchorResolved: true
      })
      mobileSessionMessageCache.set(sessionB, {
        vaultId: 'vault-1',
        messages: [
          {
            id: 'u-b1',
            role: 'user',
            content: 'session B user',
            timestamp: new Date('2026-01-02T00:00:00.000Z')
          },
          {
            id: 'a-b1',
            role: 'assistant',
            content: 'session B assistant',
            timestamp: new Date('2026-01-02T00:00:01.000Z')
          }
        ],
        loadedFromEnd: 2,
        fetchHasMore: false,
        compactionAnchor: null,
        compactionAnchorResolved: true
      })

      mockGetMessagesBySession.mockResolvedValue([
        {
          id: 'u-a1',
          role: 'user',
          createdAt: new Date('2026-01-03T00:00:00.000Z').toISOString(),
          parts: [{ type: 'text', data: { text: 'session A user' } }]
        },
        {
          id: 'a-a1',
          role: 'assistant',
          createdAt: new Date('2026-01-03T00:00:01.000Z').toISOString(),
          parts: [{ type: 'text', data: { text: 'session A assistant' } }]
        }
      ])

      const api = mountHook()
      await api.handleSelectSession(sessionB)
      expect(useAgentStore.getState().currentSessionId).toBe(sessionB)
      expect(useAgentStore.getState().messages.map((m) => m.id)).toEqual(['u-b1', 'a-b1'])

      // Switching back into actively streaming/compressing session A must NOT leave B's messages on screen
      const nextApi = rerenderHook()
      await nextApi.handleSelectSession(sessionA)

      expect(useAgentStore.getState().currentSessionId).toBe(sessionA)
      expect(mockGetMessagesBySession).toHaveBeenCalledWith(sessionA, expect.any(Number), 0)
      expect(useAgentStore.getState().messages.map((m) => m.id)).toEqual(['u-a1', 'a-a1'])
    } finally {
      releaseAgentStreamSession(sessionA, claim.generation)
    }
  })
})
