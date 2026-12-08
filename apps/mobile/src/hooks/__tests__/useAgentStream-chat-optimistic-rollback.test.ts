import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const { mockSaveUserMessage, mockInvokeAgentStreamChat, mockShowError, mockShowInfo } = vi.hoisted(
  () => ({
    mockSaveUserMessage: vi.fn(),
    mockInvokeAgentStreamChat: vi.fn(),
    mockShowError: vi.fn(),
    mockShowInfo: vi.fn()
  })
)

vi.mock('react', () => ({
  useCallback: <T extends (...args: unknown[]) => unknown>(fn: T) => fn,
  useEffect: () => undefined,
  useMemo: <T>(factory: () => T) => factory(),
  useRef: <T>(initial: T) => ({ current: initial })
}))

vi.mock('react-i18next', async (importOriginal) => {
  const actual = await importOriginal<typeof import('react-i18next')>()
  return {
    ...actual,
    useTranslation: () => ({
      t: (_key: string, fallback?: string) => fallback ?? _key
    })
  }
})

vi.mock('@baishou/ui/native', () => ({
  useNativeToast: () => ({
    showError: mockShowError,
    showInfo: mockShowInfo,
    showSuccess: vi.fn(),
    showWarning: vi.fn()
  })
}))

vi.mock('@baishou/store', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@baishou/store')>()
  const mockedUseAgentStore = Object.assign(
    (selector?: (s: ReturnType<typeof actual.useAgentStore.getState>) => unknown) =>
      selector ? selector(actual.useAgentStore.getState()) : actual.useAgentStore.getState(),
    actual.useAgentStore
  )
  return {
    ...actual,
    useAgentStore: mockedUseAgentStore
  }
})

vi.mock('../../providers/BaishouProvider', () => ({
  useBaishou: () => ({
    services: {
      sessionRepo: {},
      sessionManager: { upsertSession: vi.fn(async () => undefined) },
      pathService: {
        getRootDirectory: async () => '/vault',
        getAttachmentsBaseDirectory: async () => '/vault/Attachments'
      },
      fileSystem: {}
    }
  })
}))

vi.mock('../../services/mobile-agent-db-write.util', () => ({
  runMobileAgentDbWrite: async (_label: string, fn: (rt: unknown) => Promise<unknown>) =>
    fn({ sessionManager: { upsertSession: vi.fn(async () => undefined) } })
}))

vi.mock('../../services/mobile-agent-message.service', () => {
  let seq = 0
  return {
    generateMobileUserMessageId: () => `opt-msg-${++seq}`,
    saveUserMessage: (...args: unknown[]) => mockSaveUserMessage(...args)
  }
})

vi.mock('../../services/mobile-agent-keep-alive.service', () => ({
  acquireAgentStreamKeepAlive: vi.fn(),
  releaseAgentStreamKeepAlive: vi.fn()
}))

vi.mock('../../services/mobile-diagnostic-log.service', () => ({
  appendDiagnosticBreadcrumb: vi.fn(),
  flushDiagnosticLogSyncBestEffort: vi.fn()
}))

vi.mock('../../services/session-file-watcher.service', () => ({
  sessionFileWatcher: {
    suppressSession: vi.fn(),
    recordOwnWrite: vi.fn(async () => undefined)
  }
}))

vi.mock('../useAgentStream-invoke', () => ({
  useInvokeAgentStreamChat: () => mockInvokeAgentStreamChat
}))

import {
  getSharedSessionInbox,
  isAgentStreamSessionBusy,
  resetSharedSessionInboxForTests
} from '@baishou/ai'
import { useAgentStore } from '@baishou/store'
import { useAgentStreamChat } from '../useAgentStream-chat'
import type { AgentStreamRefs } from '../useAgentStream-types'

function makeRefs(sessionId: string): AgentStreamRefs {
  return {
    searchModeRef: { current: false },
    streamAbortRef: { current: null },
    streamAttemptErrorRef: { current: null },
    userStoppedStreamRef: { current: false },
    pendingRetryReleaseEpochRef: { current: null },
    retryEpochRef: { current: 0 },
    activeToolRef: { current: null },
    isStreamingRef: { current: false },
    currentSessionIdRef: { current: sessionId },
    streamingTextDisplayRef: { current: null as never },
    streamingReasoningDisplayRef: { current: null as never },
    streamingToolCallsRef: { current: [] },
    isScreenFocusedRef: { current: true }
  } as unknown as AgentStreamRefs
}

describe('useAgentStreamChat optimistic send, rapid-fire queue & exact error rollback', () => {
  beforeEach(() => {
    resetSharedSessionInboxForTests()
    useAgentStore.getState().setMessages([])
    useAgentStore.getState().setLoading(false)
    mockSaveUserMessage.mockReset()
    mockInvokeAgentStreamChat.mockReset()
    mockShowError.mockReset()
    mockShowInfo.mockReset()
  })

  afterEach(() => {
    resetSharedSessionInboxForTests()
  })

  it('optimistically appends user bubble immediately on idle session and rolls back cleanly when saveUserMessage throws, without harming queued subsequent sends', async () => {
    const sessionId = 'sess-rollback-test'
    const refs = makeRefs(sessionId)
    const streamingHistory: boolean[] = []
    const setIsStreaming = vi.fn((val: boolean) => {
      streamingHistory.push(val)
    })
    const finishStream = vi.fn(async () => {
      refs.isStreamingRef.current = false
      setIsStreaming(false)
      useAgentStore.getState().setLoading(false)
    })

    // Seed an existing historical message so we verify rollback ONLY removes the failed optimistic bubble!
    useAgentStore.getState().setMessages([
      {
        id: 'existing-0',
        role: 'user',
        content: '历史消息0',
        timestamp: new Date(1_700_000_000_000)
      }
    ])

    const firstSaveDeferred: { reject: ((err: Error) => void) | null } = { reject: null }
    mockSaveUserMessage.mockImplementationOnce(
      () =>
        new Promise((_resolve, reject) => {
          firstSaveDeferred.reject = reject
        })
    )
    mockSaveUserMessage.mockImplementationOnce(async (_repo, _mgr, _path, _fs, opts) => ({
      userMessageId: opts.userMessageId ?? 'persisted-msg-2'
    }))

    mockInvokeAgentStreamChat.mockResolvedValue(undefined)

    const hook = useAgentStreamChat({
      refs,
      isStreaming: false,
      currentSessionId: sessionId,
      currentProviderId: 'openai',
      currentModelId: 'gpt-4o',
      currentAssistant: { id: 'latte', name: '拿铁' },
      setIsStreaming,
      setStreamError: vi.fn(),
      setIsCompressing: vi.fn(),
      setCompressionText: vi.fn(),
      setCompressionReasoning: vi.fn(),
      setCompressionTriggerMessageId: vi.fn(),
      appendStreamingTextDelta: vi.fn(),
      appendStreamingReasoningDelta: vi.fn(),
      handleToolCallStart: vi.fn(),
      handleToolCallResult: vi.fn(),
      hasStreamOutput: () => false,
      interruptActiveStream: vi.fn(),
      resetStreamingBuffers: vi.fn(),
      resetCompressionBuffers: vi.fn(),
      finishStream,
      releaseRetryAction: vi.fn()
    })

    // Fire 1st send -> BEFORE saveUserMessage resolves, bubble MUST already be in store & loading MUST be true!
    const send1Promise = hook.handleSend('第一条会失败的消息')
    await Promise.resolve()
    await Promise.resolve()

    const midMessages = useAgentStore.getState().messages
    expect(midMessages).toHaveLength(2)
    expect(midMessages[1]!.content).toBe('第一条会失败的消息')
    expect(useAgentStore.getState().isLoading).toBe(true)
    expect(streamingHistory[0]).toBe(true)

    // User rapid-fires a 2nd message while 1st saveUserMessage is still in-flight!
    const send2Promise = hook.handleSend('第二条紧跟发送的消息')

    // Now fail 1st saveUserMessage with disk/SQLite error
    firstSaveDeferred.reject?.(new Error('SQLITE_FULL: database or disk is full'))
    const ok1 = await send1Promise
    expect(ok1).toBe(false)
    expect(mockShowError).toHaveBeenCalledWith('SQLITE_FULL: database or disk is full')

    // 2nd send unlocks immediately and succeeds
    const ok2 = await send2Promise
    expect(ok2).toBe(true)

    // Wait for stream drain to settle
    await new Promise((r) => setTimeout(r, 30))

    // Failed optimistic bubble MUST be completely gone; ONLY historical + 2nd message remain!
    const finalMessages = useAgentStore.getState().messages
    expect(finalMessages.map((m) => m.content)).toEqual(['历史消息0', '第二条紧跟发送的消息'])
    expect(isAgentStreamSessionBusy(sessionId)).toBe(false)
    expect(getSharedSessionInbox().listPending(sessionId)).toHaveLength(0)
    expect(mockInvokeAgentStreamChat).toHaveBeenCalledTimes(1)
    expect(mockInvokeAgentStreamChat.mock.calls[0]?.[1]).toBe('第二条紧跟发送的消息')
  })

  it('queues rapid-fire burst sends while stream is active and preserves streaming indicator if a queued send fails persistence', async () => {
    const sessionId = 'sess-burst-queue'
    const refs = makeRefs(sessionId)
    let isStreamingState = false
    const setIsStreaming = vi.fn((val: boolean) => {
      isStreamingState = val
    })
    const finishStream = vi.fn(async () => {
      refs.isStreamingRef.current = false
      setIsStreaming(false)
      useAgentStore.getState().setLoading(false)
    })

    const firstStreamDeferred: { resolve: (() => void) | null } = { resolve: null }
    const invokedTexts: string[] = []
    mockInvokeAgentStreamChat.mockImplementation(async (_sid: string, text: string) => {
      invokedTexts.push(text)
      if (invokedTexts.length === 1) {
        await new Promise<void>((resolve) => {
          firstStreamDeferred.resolve = resolve
        })
      }
    })

    let persistSeq = 0
    mockSaveUserMessage.mockImplementation(async (_repo, _mgr, _path, _fs, opts) => {
      persistSeq += 1
      if (persistSeq === 2) {
        return { error: '附件校验失败' }
      }
      return { userMessageId: opts.userMessageId ?? `saved-${persistSeq}` }
    })

    const hook = useAgentStreamChat({
      refs,
      isStreaming: false,
      currentSessionId: sessionId,
      currentProviderId: 'openai',
      currentModelId: 'gpt-4o',
      currentAssistant: { id: 'latte', name: '拿铁' },
      setIsStreaming,
      setStreamError: vi.fn(),
      setIsCompressing: vi.fn(),
      setCompressionText: vi.fn(),
      setCompressionReasoning: vi.fn(),
      setCompressionTriggerMessageId: vi.fn(),
      appendStreamingTextDelta: vi.fn(),
      appendStreamingReasoningDelta: vi.fn(),
      handleToolCallStart: vi.fn(),
      handleToolCallResult: vi.fn(),
      hasStreamOutput: () => false,
      interruptActiveStream: vi.fn(),
      resetStreamingBuffers: vi.fn(),
      resetCompressionBuffers: vi.fn(),
      finishStream,
      releaseRetryAction: vi.fn()
    })

    // Fire 3 rapid messages back-to-back:
    // #1 starts streaming immediately, #2 fails validation while #1 is busy, #3 queues cleanly!
    const p1 = hook.handleSend('连发-1')
    const p2 = hook.handleSend('连发-2-失败')
    const p3 = hook.handleSend('连发-3-排队成功')

    const [r1, r2, r3] = await Promise.all([p1, p2, p3])
    expect(r1).toBe(true)
    expect(r2).toBe(false)
    expect(r3).toBe(true)
    expect(mockShowError).toHaveBeenCalledWith('附件校验失败')

    // Crucial: #2 failing while #1 is streaming MUST NOT clear isStreaming / loading of #1!
    expect(isStreamingState).toBe(true)
    expect(useAgentStore.getState().isLoading).toBe(true)
    // #3 is sitting in SessionInbox awaiting drain after #1 finishes
    expect(
      getSharedSessionInbox()
        .listPending(sessionId)
        .map((i) => i.text)
    ).toEqual(['连发-3-排队成功'])

    // Release #1's stream -> #3 automatically drains next in exact order!
    firstStreamDeferred.resolve?.()
    await new Promise((r) => setTimeout(r, 80))

    expect(invokedTexts).toEqual(['连发-1', '连发-3-排队成功'])
    expect(useAgentStore.getState().messages.map((m) => m.content)).toEqual([
      '连发-1',
      '连发-3-排队成功'
    ])
    expect(getSharedSessionInbox().listPending(sessionId)).toHaveLength(0)
  })

  it('does NOT self-deadlock on idle send after prior stop when React mirrors setIsStreaming(true) into isStreamingRef during persist', async () => {
    const sessionId = 'sess-post-stop-repro'
    const refs = makeRefs(sessionId)
    // Simulate stale userStoppedStreamRef left true after an earlier Stop tap
    refs.userStoppedStreamRef.current = true

    const setIsStreaming = vi.fn((val: boolean) => {
      // Mirror real React render commit in useAgentStream.ts: isStreamingRef.current = isStreaming
      refs.isStreamingRef.current = val
    })
    const finishStream = vi.fn(async () => {
      refs.isStreamingRef.current = false
      setIsStreaming(false)
      useAgentStore.getState().setLoading(false)
    })

    mockSaveUserMessage.mockImplementationOnce(async (_repo, _mgr, _path, _fs, opts) => {
      await Promise.resolve()
      return { userMessageId: opts.userMessageId ?? 'saved-after-stop' }
    })
    mockInvokeAgentStreamChat.mockResolvedValue(undefined)

    const hook = useAgentStreamChat({
      refs,
      isStreaming: false,
      currentSessionId: sessionId,
      currentProviderId: 'deepseek',
      currentModelId: 'deepseek-v4-flash',
      currentAssistant: { id: 'alice', name: 'Alice' },
      setIsStreaming,
      setStreamError: vi.fn(),
      setIsCompressing: vi.fn(),
      setCompressionText: vi.fn(),
      setCompressionReasoning: vi.fn(),
      setCompressionTriggerMessageId: vi.fn(),
      appendStreamingTextDelta: vi.fn(),
      appendStreamingReasoningDelta: vi.fn(),
      handleToolCallStart: vi.fn(),
      handleToolCallResult: vi.fn(),
      hasStreamOutput: () => false,
      interruptActiveStream: vi.fn(),
      resetStreamingBuffers: vi.fn(),
      resetCompressionBuffers: vi.fn(),
      finishStream,
      releaseRetryAction: vi.fn()
    })

    const ok = await hook.handleSend('停流后重发')
    expect(ok).toBe(true)

    await new Promise((r) => setTimeout(r, 30))

    expect(refs.userStoppedStreamRef.current).toBe(false)
    expect(mockInvokeAgentStreamChat).toHaveBeenCalledTimes(1)
    expect(mockInvokeAgentStreamChat.mock.calls[0]?.[1]).toBe('停流后重发')
    expect(getSharedSessionInbox().listPending(sessionId)).toHaveLength(0)
    expect(refs.isStreamingRef.current).toBe(false)
  })

  it('cleanly exits optimistic loading if user taps Stop during persist and allows the next send immediately', async () => {
    const sessionId = 'sess-stop-during-persist'
    const refs = makeRefs(sessionId)

    const setIsStreaming = vi.fn((val: boolean) => {
      refs.isStreamingRef.current = val
    })
    const finishStream = vi.fn(async () => {
      refs.isStreamingRef.current = false
      setIsStreaming(false)
      useAgentStore.getState().setLoading(false)
    })

    const firstPersistDeferred: { resolve: ((val: { userMessageId: string }) => void) | null } = {
      resolve: null
    }
    mockSaveUserMessage.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          firstPersistDeferred.resolve = resolve
        })
    )
    mockSaveUserMessage.mockImplementationOnce(async (_repo, _mgr, _path, _fs, opts) => ({
      userMessageId: opts.userMessageId ?? 'saved-second'
    }))
    mockInvokeAgentStreamChat.mockResolvedValue(undefined)

    const hook = useAgentStreamChat({
      refs,
      isStreaming: false,
      currentSessionId: sessionId,
      currentProviderId: 'deepseek',
      currentModelId: 'deepseek-v4-flash',
      currentAssistant: { id: 'alice', name: 'Alice' },
      setIsStreaming,
      setStreamError: vi.fn(),
      setIsCompressing: vi.fn(),
      setCompressionText: vi.fn(),
      setCompressionReasoning: vi.fn(),
      setCompressionTriggerMessageId: vi.fn(),
      appendStreamingTextDelta: vi.fn(),
      appendStreamingReasoningDelta: vi.fn(),
      handleToolCallStart: vi.fn(),
      handleToolCallResult: vi.fn(),
      hasStreamOutput: () => false,
      interruptActiveStream: vi.fn(),
      resetStreamingBuffers: vi.fn(),
      resetCompressionBuffers: vi.fn(),
      finishStream,
      releaseRetryAction: vi.fn()
    })

    const send1 = hook.handleSend('落库中被中止的消息')
    await Promise.resolve()
    // User taps Stop before saveUserMessage finishes
    refs.userStoppedStreamRef.current = true
    firstPersistDeferred.resolve?.({ userMessageId: 'opt-msg-1' })

    expect(await send1).toBe(true)
    expect(refs.isStreamingRef.current).toBe(false)
    expect(useAgentStore.getState().isLoading).toBe(false)
    expect(refs.userStoppedStreamRef.current).toBe(false)
    expect(mockInvokeAgentStreamChat).not.toHaveBeenCalled()
    expect(getSharedSessionInbox().listPending(sessionId)).toHaveLength(0)

    // Subsequent send succeeds cleanly without deadlock
    expect(await hook.handleSend('恢复后的正常消息')).toBe(true)
    await new Promise((r) => setTimeout(r, 30))
    expect(mockInvokeAgentStreamChat).toHaveBeenCalledTimes(1)
    expect(mockInvokeAgentStreamChat.mock.calls[0]?.[1]).toBe('恢复后的正常消息')
  })
})
