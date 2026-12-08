import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('react', () => ({
  useCallback: <T extends (...args: any[]) => any>(fn: T) => fn,
  useMemo: <T>(factory: () => T) => factory()
}))

vi.mock('@baishou/ui/native', () => ({
  stopAllAgentMarkdownRevealing: vi.fn()
}))

vi.mock('../../services/mobile-diagnostic-log.service', () => ({
  appendDiagnosticBreadcrumb: vi.fn()
}))

vi.mock('../../services/mobile-agent-db-write.util', () => ({
  runMobileAgentDbWrite: async (_label: string, fn: (rt: unknown) => Promise<unknown>) => fn({})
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

const mockFlushSessionToDisk = vi.fn()
const mockGetSessionById = vi.fn()

vi.mock('../../providers/BaishouProvider', () => ({
  useBaishou: () => ({
    services: {
      sessionManager: {
        flushSessionToDisk: (...args: unknown[]) => mockFlushSessionToDisk(...args),
        getMessagesBySession: vi.fn(async () => [])
      },
      sessionRepo: {
        getSessionById: (...args: unknown[]) => mockGetSessionById(...args)
      },
      pathService: {
        getRootDirectory: async () => '/vault',
        getAttachmentsBaseDirectory: async () => '/vault/Attachments'
      }
    }
  })
}))

import { getSharedSessionInbox, resetSharedSessionInboxForTests } from '@baishou/ai'
import { useAgentStore } from '@baishou/store'
import { stopAllAgentMarkdownRevealing } from '@baishou/ui/native'
import { agentDbRuntimeRef } from '../../services/mobile-agent-db-runtime-ref'
import { sessionFileWatcher } from '../../services/session-file-watcher.service'
import { useAgentStreamFinish } from '../useAgentStream-finish'
import type { AgentStreamRefs } from '../useAgentStream-types'

function createMockRefs(input?: {
  sessionId?: string
  text?: string
  reasoning?: string
  isScreenFocused?: boolean
}): AgentStreamRefs {
  return {
    searchModeRef: { current: false },
    streamAbortRef: { current: null },
    retryEpochRef: { current: 0 },
    activeToolRef: { current: null },
    currentSessionIdRef: { current: input?.sessionId ?? 'sess-1' },
    streamingTextDisplayRef: {
      current: {
        push: vi.fn(),
        flush: vi.fn(),
        reset: vi.fn(),
        getFullText: () => input?.text ?? ''
      } as any
    },
    streamingReasoningDisplayRef: {
      current: {
        push: vi.fn(),
        flush: vi.fn(),
        reset: vi.fn(),
        getFullText: () => input?.reasoning ?? ''
      } as any
    },
    timelineRef: { current: [] },
    compressionTextDisplayRef: { current: null },
    compressionReasoningDisplayRef: { current: null },
    streamFinalizeLockRef: { current: null },
    finishStreamPassRef: { current: 0 },
    isStreamingRef: { current: true },
    isScreenFocusedRef: { current: input?.isScreenFocused ?? true },
    isStreamBridgeActiveRef: { current: false },
    streamPresentationLingerRef: { current: false },
    reloadInFlightRef: { current: null },
    retryActionInFlightRef: { current: false },
    pendingRetryReleaseEpochRef: { current: null },
    userStoppedStreamRef: { current: false },
    streamBridgeReleaseTimerRef: { current: null },
    streamPresentationLingerTimerRef: { current: null },
    streamBufferHoldTimerRef: { current: null },
    streamAttemptErrorRef: { current: null },
    completedToolsCountRef: { current: 0 },
    finishStreamInFlightRef: { current: null }
  }
}

describe('useAgentStreamFinish (Item #5 Races #4 & #5)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    agentDbRuntimeRef.current = null
    resetSharedSessionInboxForTests()
    sessionFileWatcher.stop()
    useAgentStore.setState({
      messages: [],
      isLoading: false,
      toolCalls: {},
      currentSessionId: 'sess-1'
    })
  })

  it('Race #4: awaits flushSessionToDisk to completion and suppresses sessionFileWatcher before finishStream resolves', async () => {
    const events: string[] = []
    const suppressSpy = vi.spyOn(sessionFileWatcher, 'suppressSession')

    mockFlushSessionToDisk.mockImplementationOnce(async () => {
      events.push('flush-start')
      await new Promise((r) => setTimeout(r, 20))
      events.push('flush-done')
    })

    const refs = createMockRefs({ sessionId: 'sess-1', text: 'Persist me safely' })
    const refreshSessionMessages = vi.fn(async () => {
      events.push('reload-db')
      useAgentStore.getState().setMessages([
        { id: 'u-1', role: 'user', content: 'hi', timestamp: new Date() },
        { id: 'a-1', role: 'assistant', content: 'Persist me safely', timestamp: new Date() }
      ])
      return true
    })

    const finish = useAgentStreamFinish({
      refs,
      refreshSessionMessages,
      setTokenUsage: vi.fn(),
      setIsStreaming: vi.fn(),
      isActiveSession: (id) => id === 'sess-1',
      flushStreamingDisplayBuffers: vi.fn(),
      beginStreamBridgeHandoff: () => {
        events.push('bridge-handoff')
      },
      releaseRetryAction: vi.fn()
    })

    await finish.finishStream('sess-1', { waitForLatestUsage: false })
    events.push('after-finish-await')

    expect(suppressSpy).toHaveBeenCalledWith('sess-1')
    expect(events).toEqual([
      'flush-start',
      'flush-done',
      'reload-db',
      'bridge-handoff',
      'after-finish-await'
    ])
    suppressSpy.mockRestore()
  })

  it('Race #5: injects optimistic fallback assistant message BEFORE beginStreamBridgeHandoff when DB reload misses assistant turn', async () => {
    mockFlushSessionToDisk.mockResolvedValue(undefined)
    mockGetSessionById.mockResolvedValue(null)

    useAgentStore.getState().setMessages([
      {
        id: 'u-1',
        role: 'user',
        content: '拉提，在吗？',
        timestamp: new Date()
      }
    ])

    const refs = createMockRefs({
      sessionId: 'sess-1',
      text: '收到，测试流已完成。',
      reasoning: '先确认状态并简短回应'
    })

    // Simulate transient DB reload failure / stale read leaving only user message in store
    const refreshSessionMessages = vi.fn(async () => false)

    let messagesAtBridgeHandoff: typeof useAgentStore extends { getState: () => infer S }
      ? S extends { messages: infer M }
        ? M
        : never
      : never = []

    const finish = useAgentStreamFinish({
      refs,
      refreshSessionMessages,
      setTokenUsage: vi.fn(),
      setIsStreaming: vi.fn(),
      isActiveSession: (id) => id === 'sess-1',
      flushStreamingDisplayBuffers: vi.fn(),
      beginStreamBridgeHandoff: () => {
        messagesAtBridgeHandoff = useAgentStore.getState().messages.slice()
      },
      releaseRetryAction: vi.fn()
    })

    await finish.finishStream('sess-1', { waitForLatestUsage: false })

    // Verify fallback was ALREADY in store at the exact moment beginStreamBridgeHandoff fired!
    expect(messagesAtBridgeHandoff).toHaveLength(2)
    expect(messagesAtBridgeHandoff[1]).toMatchObject({
      role: 'assistant',
      content: '收到，测试流已完成。',
      reasoning: '先确认状态并简短回应'
    })
  })

  it('Race #5 with queued user message: inserts optimistic fallback BEFORE trailing pending queued user messages', async () => {
    mockFlushSessionToDisk.mockResolvedValue(undefined)
    mockGetSessionById.mockResolvedValue(null)

    useAgentStore.getState().setMessages([
      { id: 'u-1', role: 'user', content: 'first', timestamp: new Date() },
      { id: 'u-2-queued', role: 'user', content: 'second queued', timestamp: new Date() }
    ])
    getSharedSessionInbox().admit({
      sessionId: 'sess-1',
      text: 'second queued',
      delivery: 'queue',
      userMessageId: 'u-2-queued'
    })

    const refs = createMockRefs({
      sessionId: 'sess-1',
      text: 'Reply to first message'
    })

    const finish = useAgentStreamFinish({
      refs,
      refreshSessionMessages: vi.fn(async () => false),
      setTokenUsage: vi.fn(),
      setIsStreaming: vi.fn(),
      isActiveSession: (id) => id === 'sess-1',
      flushStreamingDisplayBuffers: vi.fn(),
      beginStreamBridgeHandoff: vi.fn(),
      releaseRetryAction: vi.fn()
    })

    await finish.finishStream('sess-1', { waitForLatestUsage: false })

    const msgs = useAgentStore.getState().messages
    expect(msgs.map((m) => m.role)).toEqual(['user', 'assistant', 'user'])
    expect(msgs[1]?.content).toBe('Reply to first message')
    expect(msgs[2]?.id).toBe('u-2-queued')
  })

  it('flushes coalesced/paused buffers BEFORE capturing fallback snapshot and stops reveal when unfocused on another tab', async () => {
    mockFlushSessionToDisk.mockResolvedValue(undefined)
    mockGetSessionById.mockResolvedValue(null)

    useAgentStore
      .getState()
      .setMessages([{ id: 'u-1', role: 'user', content: 'Summarize today', timestamp: new Date() }])

    let committedText = 'Opening part.'
    const pendingBackgroundTail = ' Background tail generated while on Diary tab.'
    const refs = createMockRefs({
      sessionId: 'sess-1',
      isScreenFocused: false
    })
    refs.streamingTextDisplayRef.current = {
      push: vi.fn(),
      flush: vi.fn(),
      reset: vi.fn(),
      getFullText: () => committedText
    } as any

    const flushStreamingDisplayBuffers = vi.fn(() => {
      committedText += pendingBackgroundTail
    })

    const finish = useAgentStreamFinish({
      refs,
      refreshSessionMessages: vi.fn(async () => false),
      setTokenUsage: vi.fn(),
      setIsStreaming: vi.fn(),
      isActiveSession: (id) => id === 'sess-1',
      flushStreamingDisplayBuffers,
      beginStreamBridgeHandoff: vi.fn(),
      releaseRetryAction: vi.fn()
    })

    await finish.finishStream('sess-1', { waitForLatestUsage: false })

    expect(flushStreamingDisplayBuffers).toHaveBeenCalledTimes(1)
    expect(stopAllAgentMarkdownRevealing).toHaveBeenCalledWith('sess-1')
    const msgs = useAgentStore.getState().messages
    expect(msgs).toHaveLength(2)
    expect(msgs[1]?.content).toBe('Opening part. Background tail generated while on Diary tab.')
  })

  it('cleans up background session stream without triggering bridge handoff on active session', async () => {
    mockFlushSessionToDisk.mockResolvedValue(undefined)
    mockGetSessionById.mockResolvedValue(null)

    useAgentStore.getState().setCurrentSessionId('sess-b')
    useAgentStore.getState().setMessages([
      { id: 'u-b1', role: 'user', content: 'Session B question', timestamp: new Date() },
      { id: 'a-b1', role: 'assistant', content: 'Session B reply', timestamp: new Date() }
    ])

    const refs = createMockRefs({ sessionId: 'sess-b', text: 'Session A background reply' })
    refs.streamingSessionIdRef = { current: 'sess-a' }

    const beginStreamBridgeHandoff = vi.fn()
    const setIsStreaming = vi.fn()
    const setStreamingSessionId = vi.fn()
    const resetStreamingBuffers = vi.fn()

    const finish = useAgentStreamFinish({
      refs,
      refreshSessionMessages: vi.fn(async () => true),
      setTokenUsage: vi.fn(),
      setIsStreaming,
      setStreamingSessionId,
      isActiveSession: (id) => id === 'sess-b',
      flushStreamingDisplayBuffers: vi.fn(),
      resetStreamingBuffers,
      beginStreamBridgeHandoff,
      releaseRetryAction: vi.fn()
    })

    await finish.finishStream('sess-a', { waitForLatestUsage: false })

    expect(beginStreamBridgeHandoff).not.toHaveBeenCalled()
    expect(setIsStreaming).toHaveBeenCalledWith(false)
    expect(setStreamingSessionId).toHaveBeenCalledWith(null)
    expect(resetStreamingBuffers).toHaveBeenCalledTimes(1)
    expect(useAgentStore.getState().messages.map((m) => m.id)).toEqual(['u-b1', 'a-b1'])
  })
})
