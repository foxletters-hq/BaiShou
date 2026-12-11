import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  chatSessionMessageCache,
  clearChatSessionMessageCache,
  invalidateChatSessionMessageCache,
  prefetchChatSessionMessages
} from '../chat-session-message-cache'

describe('Desktop chatSessionMessageCache capacity & token-guarded hover prefetch', () => {
  const invokeMock = vi.fn()

  beforeEach(() => {
    clearChatSessionMessageCache()
    invokeMock.mockReset()
    const win = (globalThis as any).window || globalThis
    win.electron = {
      ipcRenderer: {
        invoke: invokeMock
      }
    }
  })

  afterEach(() => {
    clearChatSessionMessageCache()
    const win = (globalThis as any).window
    if (win) delete win.electron
  })

  it('retains up to 10 recent sessions in desktop LRU cache', () => {
    for (let i = 1; i <= 10; i += 1) {
      chatSessionMessageCache.set(`s-${i}`, {
        messages: [{ id: `m-${i}`, role: 'user', content: `hello ${i}` }],
        loadedFromEnd: 1,
        roundWindowStart: 0,
        fetchHasMore: false,
        compactionAnchor: null
      })
    }
    for (let i = 1; i <= 10; i += 1) {
      expect(chatSessionMessageCache.peek(`s-${i}`)?.messages).toHaveLength(1)
    }
    // 写入第 11 个会话淘汰最老的 s-1，其余 10 个均保留
    chatSessionMessageCache.set('s-11', {
      messages: [{ id: 'm-11', role: 'user', content: 'hello 11' }],
      loadedFromEnd: 1,
      roundWindowStart: 0,
      fetchHasMore: false,
      compactionAnchor: null
    })
    expect(chatSessionMessageCache.peek('s-1')).toBeUndefined()
    expect(chatSessionMessageCache.peek('s-2')).toBeDefined()
    expect(chatSessionMessageCache.peek('s-11')).toBeDefined()
  })

  it('deduplicates concurrent hover prefetches and skips already-cached sessions without extra IPC', async () => {
    let resolveInvoke!: (val: unknown) => void
    invokeMock.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveInvoke = resolve
        })
    )

    const p1 = prefetchChatSessionMessages('s-hover')
    const p2 = prefetchChatSessionMessages('s-hover')
    expect(invokeMock).toHaveBeenCalledTimes(1)

    resolveInvoke([
      { id: 'u1', role: 'user', content: 'Question', orderIndex: 0 },
      { id: 'a1', role: 'assistant', content: 'Answer', orderIndex: 1 }
    ])
    const [r1, r2] = await Promise.all([p1, p2])
    expect(r1).toBe(true)
    expect(r2).toBe(true)
    expect(chatSessionMessageCache.peek('s-hover')?.messages).toHaveLength(2)

    // 再次预取已命中缓存：不发新 IPC
    expect(await prefetchChatSessionMessages('s-hover')).toBe(true)
    expect(invokeMock).toHaveBeenCalledTimes(1)
  })

  it('discards stale in-flight hover prefetch when session or global cache is invalidated mid-flight', async () => {
    let resolvePerSession!: (val: unknown) => void
    invokeMock.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolvePerSession = resolve
        })
    )

    const pSession = prefetchChatSessionMessages('s-race')
    // 预取在途期间该会话被编辑/删除失效
    invalidateChatSessionMessageCache('s-race')
    resolvePerSession([{ id: 'stale-1', role: 'user', content: 'stale content', orderIndex: 0 }])
    expect(await pSession).toBe(false)
    expect(chatSessionMessageCache.peek('s-race')).toBeUndefined()

    // 预取在途期间发生切小窝/同步全量清空
    let resolveGlobal!: (val: unknown) => void
    invokeMock.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveGlobal = resolve
        })
    )
    const pGlobal = prefetchChatSessionMessages('s-global-race')
    clearChatSessionMessageCache()
    resolveGlobal([{ id: 'stale-2', role: 'user', content: 'old vault', orderIndex: 0 }])
    expect(await pGlobal).toBe(false)
    expect(chatSessionMessageCache.peek('s-global-race')).toBeUndefined()
  })
})
