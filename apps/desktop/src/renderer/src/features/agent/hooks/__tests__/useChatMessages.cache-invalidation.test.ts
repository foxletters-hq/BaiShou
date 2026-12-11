import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { renderHook, act } from '@testing-library/react'
import { applyCacheInvalidation, globalCacheRegistry } from '@baishou/shared/cache'
import { useChatMessages } from '../useChatMessages'
import { chatSessionMessageCache } from '../../utils/chat-session-message-cache'
import { registerDesktopRendererCacheStores } from '../../../../cache/register-desktop-renderer-cache-stores'

function setupWindowMock() {
  const mockRenderer = {
    invoke: vi.fn(),
    on: vi.fn(() => () => {}),
    removeAllListeners: vi.fn()
  }

  const win = (globalThis as any).window || globalThis
  win.electron = { ipcRenderer: mockRenderer }
  return { mockRenderer }
}

function teardownWindowMock() {
  const win = (globalThis as any).window
  if (win) delete win.electron
}

describe('useChatMessages CacheCoordinator invalidation & token guards', () => {
  let mockRenderer: ReturnType<typeof setupWindowMock>['mockRenderer']

  beforeEach(() => {
    const setup = setupWindowMock()
    mockRenderer = setup.mockRenderer
    mockRenderer.invoke.mockResolvedValue([])
    chatSessionMessageCache.clear()
    registerDesktopRendererCacheStores()
  })

  afterEach(() => {
    teardownWindowMock()
    vi.restoreAllMocks()
  })

  it('clears desktop session cache on sync.complete and blocks stale write-back on switch', async () => {
    const s1Messages = [
      { id: 'u1', role: 'user', content: 'old local' },
      { id: 'a1', role: 'assistant', content: 'old reply' }
    ]
    const s1SyncedMessages = [
      { id: 'u1', role: 'user', content: 'old local' },
      { id: 'a1', role: 'assistant', content: 'synced from remote' }
    ]
    let synced = false
    mockRenderer.invoke.mockImplementation(async (_channel, sessionId: string) => {
      if (sessionId === 's1') return synced ? s1SyncedMessages : s1Messages
      if (sessionId === 's2') return [{ id: 'b1', role: 'user', content: 'session 2' }]
      return []
    })

    const { result, rerender } = renderHook(
      ({ sid }) =>
        useChatMessages({
          sessionId: sid,
          isStreaming: false,
          streamingText: '',
          streamingReasoning: ''
        }),
      { initialProps: { sid: 's1' as string | undefined } }
    )

    await act(async () => {
      await Promise.resolve()
      await Promise.resolve()
    })
    expect(result.current.messages.find((m) => m.id === 'a1')?.content).toBe('old reply')

    synced = true
    applyCacheInvalidation(
      { domain: 'sync', action: 'complete', reason: 'incremental-sync', timestamp: Date.now() },
      globalCacheRegistry
    )

    rerender({ sid: 's2' })
    await act(async () => {
      await Promise.resolve()
      await Promise.resolve()
    })
    expect(chatSessionMessageCache.get('s1')).toBeUndefined()

    rerender({ sid: 's1' })
    await act(async () => {
      await Promise.resolve()
      await Promise.resolve()
    })
    expect(result.current.messages.find((m) => m.id === 'a1')?.content).toBe('synced from remote')
  })

  it('does not launder an invalidated cache token during appendSentUserMessage or refreshLatestMessages', async () => {
    mockRenderer.invoke.mockImplementation(async (_channel, sessionId: string) => {
      if (sessionId === 's1') {
        return [
          { id: 'u1', role: 'user', content: 'old q', orderIndex: 0 },
          { id: 'a1', role: 'assistant', content: 'old a', orderIndex: 1 }
        ]
      }
      return [{ id: 'b1', role: 'user', content: 's2', orderIndex: 0 }]
    })

    const { result, rerender } = renderHook(
      ({ sid }) =>
        useChatMessages({
          sessionId: sid,
          isStreaming: false,
          streamingText: '',
          streamingReasoning: ''
        }),
      { initialProps: { sid: 's1' as string | undefined } }
    )

    await act(async () => {
      await Promise.resolve()
      await Promise.resolve()
    })

    applyCacheInvalidation(
      { domain: 'sync', action: 'complete', reason: 'incremental-sync', timestamp: Date.now() },
      globalCacheRegistry
    )

    act(() => {
      result.current.appendSentUserMessage({ id: 'u2', content: 'follow up' })
    })
    await act(async () => {
      await result.current.refreshLatestMessages(1, 's1')
    })

    rerender({ sid: 's2' })
    await act(async () => {
      await Promise.resolve()
      await Promise.resolve()
    })
    expect(chatSessionMessageCache.get('s1')).toBeUndefined()
  })

  it('blocks stale refreshMessages snapshot from persisting when invalidated mid-IPC', async () => {
    let resolveRefresh!: (rows: any[]) => void
    let callCount = 0
    mockRenderer.invoke.mockImplementation((_channel, sessionId: string) => {
      if (sessionId === 's1') {
        callCount += 1
        if (callCount === 1) {
          return Promise.resolve([{ id: 'u1', role: 'user', content: 'initial' }])
        }
        return new Promise((resolve) => {
          resolveRefresh = resolve
        })
      }
      return Promise.resolve([{ id: 'b1', role: 'user', content: 's2' }])
    })

    const { result, rerender } = renderHook(
      ({ sid }) =>
        useChatMessages({
          sessionId: sid,
          isStreaming: false,
          streamingText: '',
          streamingReasoning: ''
        }),
      { initialProps: { sid: 's1' as string | undefined } }
    )

    await act(async () => {
      await Promise.resolve()
      await Promise.resolve()
    })

    let refreshPromise!: Promise<boolean>
    act(() => {
      refreshPromise = result.current.refreshMessages(1)
    })
    await act(async () => {
      await Promise.resolve()
    })

    applyCacheInvalidation(
      { domain: 'sync', action: 'complete', reason: 'incremental-sync', timestamp: Date.now() },
      globalCacheRegistry
    )

    await act(async () => {
      resolveRefresh([{ id: 'u1', role: 'user', content: 'stale mid-ipc snapshot' }])
      await refreshPromise
    })

    rerender({ sid: 's2' })
    await act(async () => {
      await Promise.resolve()
      await Promise.resolve()
    })
    expect(chatSessionMessageCache.get('s1')).toBeUndefined()
  })
})
