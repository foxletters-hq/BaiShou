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

import { resetSharedSessionInboxForTests } from '@baishou/ai'
import { buildAssistantDisplayTimelineFromParts } from '@baishou/shared'
import { useAgentStore } from '@baishou/store'
import { agentDbRuntimeRef } from '../../services/mobile-agent-db-runtime-ref'
import { notifyMobileSessionChanged } from '../../services/mobile-session-events'
import {
  clearAllMobileSessionCaches,
  invalidateMobileSessionMessageCache,
  mobileSessionMessageCache
} from '../../utils/mobile-session-cache'
import { useAgentSession } from '../useAgentSession'
import { syncEditedMessageTextInUiAndCache } from '../mobile-message-edit-sync.util'

function createDeferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((res) => {
    resolve = res
  })
  return { promise, resolve }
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

describe('useAgentSession cache consistency & invalidation (P0 #1-#3)', () => {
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
    resetSharedSessionInboxForTests()
    clearAllMobileSessionCaches()
    useAgentStore.setState({
      messages: [],
      isLoading: false,
      toolCalls: {},
      currentSessionId: null
    })
  })

  it('P0 #1: preserves edited message content and parts timeline when switching away and back (no stale LRU rollback)', async () => {
    mobileSessionMessageCache.set('sess-edit-a', {
      vaultId: 'vault-1',
      messages: [
        {
          id: 'u-1',
          role: 'user',
          content: 'question',
          timestamp: new Date('2026-01-01T00:00:00.000Z')
        },
        {
          id: 'a-1',
          role: 'assistant',
          content: 'original answer',
          parts: [
            {
              id: 'p-1',
              type: 'text',
              data: { text: 'original answer', displayText: 'original display' }
            }
          ] as any,
          timestamp: new Date('2026-01-01T00:00:01.000Z')
        }
      ],
      loadedFromEnd: 2,
      fetchHasMore: false,
      compactionAnchor: null,
      compactionAnchorResolved: true
    })
    mobileSessionMessageCache.set('sess-edit-b', {
      vaultId: 'vault-1',
      messages: [
        {
          id: 'u-b',
          role: 'user',
          content: 'other session',
          timestamp: new Date('2026-01-01T00:00:00.000Z')
        }
      ],
      loadedFromEnd: 1,
      fetchHasMore: false,
      compactionAnchor: null,
      compactionAnchorResolved: true
    })

    const api = mountHook()
    await api.handleSelectSession('sess-edit-a')
    expect(useAgentStore.getState().messages[1]?.content).toBe('original answer')

    // 编辑助手消息后立刻切去 B 再切回 A：content 与 parts 渲染时间线均必须同步为新文本
    expect(api.patchCachedMessageContent('sess-edit-a', 'a-1', 'edited answer')).toBe(true)
    await api.handleSelectSession('sess-edit-b')
    await api.handleSelectSession('sess-edit-a')

    const restored = useAgentStore.getState().messages[1]
    expect(restored?.content).toBe('edited answer')
    const timeline = buildAssistantDisplayTimelineFromParts(restored?.parts as any)
    expect(timeline.filter((item) => item.kind === 'text').map((item) => item.text)).toEqual([
      'edited answer'
    ])
  })

  it('P0 #1: invalidates cache conservatively when editing complex reasoning/multi-text parts', async () => {
    mobileSessionMessageCache.set('sess-complex-a', {
      vaultId: 'vault-1',
      messages: [
        {
          id: 'a-complex',
          role: 'assistant',
          content: 'answer body',
          parts: [
            { id: 'p-r', type: 'text', data: { text: 'thinking', isReasoning: true } },
            { id: 'p-t', type: 'text', data: { text: 'answer body' } }
          ] as any,
          timestamp: new Date('2026-01-01T00:00:01.000Z')
        }
      ],
      loadedFromEnd: 1,
      fetchHasMore: false,
      compactionAnchor: null,
      compactionAnchorResolved: true
    })
    mobileSessionMessageCache.set('sess-complex-b', {
      vaultId: 'vault-1',
      messages: [
        {
          id: 'u-b',
          role: 'user',
          content: 'other',
          timestamp: new Date('2026-01-01T00:00:00.000Z')
        }
      ],
      loadedFromEnd: 1,
      fetchHasMore: false,
      compactionAnchor: null,
      compactionAnchorResolved: true
    })

    const api = mountHook()
    await api.handleSelectSession('sess-complex-a')

    expect(api.patchCachedMessageContent('sess-complex-a', 'a-complex', 'updated body')).toBe(false)
    await api.handleSelectSession('sess-complex-b')
    expect(mobileSessionMessageCache.get('vault-1', 'sess-complex-a')).toBeUndefined()
  })

  it('P0 #1: syncEditedMessageTextInUiAndCache updates store parts in-place and requests DB reload on complex parts', () => {
    useAgentStore.setState({
      messages: [
        {
          id: 'a-simple',
          role: 'assistant',
          content: 'before',
          parts: [
            { id: 'p-1', type: 'text', data: { text: 'before', displayText: 'before' } }
          ] as any,
          timestamp: new Date('2026-01-01T00:00:00.000Z')
        },
        {
          id: 'a-complex',
          role: 'assistant',
          content: 'answer',
          parts: [
            { id: 'p-r', type: 'text', data: { text: 'thought', isReasoning: true } },
            { id: 'p-t', type: 'text', data: { text: 'answer' } }
          ] as any,
          timestamp: new Date('2026-01-01T00:00:01.000Z')
        }
      ]
    })

    const onPatch = vi.fn(() => true)
    const onInvalidate = vi.fn()

    expect(
      syncEditedMessageTextInUiAndCache({
        sessionId: 'sess-sync',
        messageId: 'a-simple',
        newContent: 'after',
        onPatchCachedMessage: onPatch,
        onInvalidateSessionMessages: onInvalidate
      })
    ).toBe(false)
    expect(onPatch).toHaveBeenCalledWith('sess-sync', 'a-simple', 'after')
    const updatedSimple = useAgentStore.getState().messages.find((m) => m.id === 'a-simple')
    expect(updatedSimple?.content).toBe('after')
    expect(
      buildAssistantDisplayTimelineFromParts(updatedSimple?.parts as any)
        .filter((item) => item.kind === 'text')
        .map((item) => item.text)
    ).toEqual(['after'])

    expect(
      syncEditedMessageTextInUiAndCache({
        sessionId: 'sess-sync',
        messageId: 'a-complex',
        newContent: 'after complex',
        onPatchCachedMessage: onPatch,
        onInvalidateSessionMessages: onInvalidate
      })
    ).toBe(true)
    expect(onInvalidate).toHaveBeenCalledWith('sess-sync')
  })

  it('P0 #1: blocks stale write-back on switch after invalidateSessionMessages (delete race)', async () => {
    mobileSessionMessageCache.set('sess-del-a', {
      vaultId: 'vault-1',
      messages: [
        {
          id: 'u-1',
          role: 'user',
          content: 'to be deleted',
          timestamp: new Date('2026-01-01T00:00:00.000Z')
        }
      ],
      loadedFromEnd: 1,
      fetchHasMore: false,
      compactionAnchor: null,
      compactionAnchorResolved: true
    })
    mobileSessionMessageCache.set('sess-del-b', {
      vaultId: 'vault-1',
      messages: [
        {
          id: 'u-b',
          role: 'user',
          content: 'other',
          timestamp: new Date('2026-01-01T00:00:00.000Z')
        }
      ],
      loadedFromEnd: 1,
      fetchHasMore: false,
      compactionAnchor: null,
      compactionAnchorResolved: true
    })

    const api = mountHook()
    await api.handleSelectSession('sess-del-a')

    // 模拟删除消息后在 reload 完成前用户立即切换至 B
    api.invalidateSessionMessages('sess-del-a')
    await api.handleSelectSession('sess-del-b')

    // 旧的已删消息绝不能被 saveSessionToLruCache 回写进 LRU
    expect(mobileSessionMessageCache.get('vault-1', 'sess-del-a')).toBeUndefined()
  })

  it('P0 #2: discards in-flight prefetchSession snapshot when session is invalidated mid-flight', async () => {
    const deferredRows = createDeferred<any[]>()
    mockGetMessagesBySession.mockReturnValueOnce(deferredRows.promise)

    const api = mountHook()
    const prefetchPromise = api.prefetchSession('sess-race-prefetch')
    await new Promise((r) => setTimeout(r, 0))

    // 预取在途时发生单会话失效
    invalidateMobileSessionMessageCache('sess-race-prefetch')

    deferredRows.resolve([
      {
        id: 'u-stale',
        role: 'user',
        createdAt: new Date('2026-01-01T00:00:00.000Z').toISOString(),
        parts: [{ type: 'text', data: { text: 'stale snapshot' } }]
      }
    ])

    expect(await prefetchPromise).toBe(false)
    expect(mobileSessionMessageCache.get('vault-1', 'sess-race-prefetch')).toBeUndefined()
  })

  it('P0 #3: invalidates cache on non-title session change events but preserves cache on title-only rename', async () => {
    mobileSessionMessageCache.set('sess-evt', {
      vaultId: 'vault-1',
      messages: [
        {
          id: 'u-1',
          role: 'user',
          content: 'hello',
          timestamp: new Date('2026-01-01T00:00:00.000Z')
        }
      ],
      loadedFromEnd: 1,
      fetchHasMore: false,
      compactionAnchor: null,
      compactionAnchorResolved: true
    })

    mountHook()
    notifyMobileSessionChanged('sess-evt', 'Renamed Title')
    expect(mobileSessionMessageCache.has('vault-1', 'sess-evt')).toBe(true)

    notifyMobileSessionChanged('sess-evt')
    expect(mobileSessionMessageCache.has('vault-1', 'sess-evt')).toBe(false)
  })
})
