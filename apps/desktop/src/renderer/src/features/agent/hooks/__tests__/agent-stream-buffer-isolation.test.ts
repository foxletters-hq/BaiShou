import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  __resetAgentStreamIpcForTests,
  ensureGlobalStreamIpcListeners,
  getOrCreateSessionState,
  sessionListeners
} from '../agent-stream-session-store'

describe('agent-stream-session-store RAF coalescing and silent boundary flush', () => {
  const ipcHandlers = new Map<string, Set<(...args: any[]) => void>>()
  let rafCallbacks: FrameRequestCallback[] = []

  beforeEach(() => {
    ipcHandlers.clear()
    rafCallbacks = []
    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
      rafCallbacks.push(cb)
      return rafCallbacks.length
    })
    vi.stubGlobal('cancelAnimationFrame', vi.fn())
    ;(window as any).electron = {
      ipcRenderer: {
        on: (channel: string, listener: (...args: any[]) => void) => {
          if (!ipcHandlers.has(channel)) ipcHandlers.set(channel, new Set())
          ipcHandlers.get(channel)!.add(listener)
        },
        removeListener: (channel: string, listener: (...args: any[]) => void) => {
          ipcHandlers.get(channel)?.delete(listener)
        },
        removeAllListeners: (channel: string) => {
          ipcHandlers.delete(channel)
        },
        invoke: vi.fn().mockResolvedValue(null)
      }
    }
    __resetAgentStreamIpcForTests()
    ensureGlobalStreamIpcListeners()
  })

  afterEach(() => {
    __resetAgentStreamIpcForTests()
    vi.unstubAllGlobals()
  })

  const emitIpc = (channel: string, payload: unknown) => {
    for (const fn of ipcHandlers.get(channel) ?? []) {
      fn({}, payload)
    }
  }

  it('coalesces high-frequency text/reasoning deltas per frame and flushes silently on tool-start in a single notification', () => {
    const sessionId = 'session-perf-test'
    let notifications = 0
    sessionListeners[sessionId] = new Set([
      () => {
        notifications += 1
      }
    ])

    for (let i = 0; i < 10; i += 1) {
      emitIpc('agent:stream-chunk', { sessionId, chunk: `chunk-${i} ` })
    }
    for (let i = 0; i < 5; i += 1) {
      emitIpc('agent:reasoning-chunk', { sessionId, chunk: `step-${i} ` })
    }
    expect(notifications).toBe(0)

    emitIpc('agent:tool-start', {
      sessionId,
      name: 'search_notes',
      args: { query: 'architecture' },
      toolCallId: 'call-1'
    })

    const state = getOrCreateSessionState(sessionId)
    expect(notifications).toBe(1)
    expect(state.text).toContain('chunk-9 ')
    expect(state.reasoning).toContain('step-4 ')
    expect(state.activeTool?.name).toBe('search_notes')
  })
})
