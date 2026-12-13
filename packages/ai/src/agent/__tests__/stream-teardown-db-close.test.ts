import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  abortAllAgentStreamSessions,
  claimAgentStreamSession,
  isAgentStreamClaimDiscardingOutput,
  releaseAgentStreamSession,
  resetAgentStreamSessionGuardForTests,
  waitForAllAgentStreamsSettled
} from '../stream-session-guard'
import { StreamingAssistantCheckpoint } from '../streaming-assistant-checkpoint'
import { finishAgentSessionStream } from '../agent-session-stream-finish'
import { StreamAccumulator } from '../stream-accumulator'
import { BaishouAgentGateSessionBuffer } from '../../baishou-agent-gate/baishou-agent-gate-session-buffer'
import { AgentSessionRuntimeRecorder } from '../session-runtime-event'

describe('stream teardown & DB close protection', () => {
  beforeEach(() => {
    resetAgentStreamSessionGuardForTests()
  })

  it('marks active claims discardOutput on teardown abort and wakes waitForAllAgentStreamsSettled on release', async () => {
    const claim = claimAgentStreamSession('session-teardown-1')
    expect(isAgentStreamClaimDiscardingOutput('session-teardown-1', claim.generation)).toBe(false)

    abortAllAgentStreamSessions({ discardOutput: true })
    expect(claim.signal.aborted).toBe(true)
    expect(isAgentStreamClaimDiscardingOutput('session-teardown-1', claim.generation)).toBe(true)

    const waitPromise = waitForAllAgentStreamsSettled(1000)
    queueMicrotask(() => {
      releaseAgentStreamSession('session-teardown-1', claim.generation)
    })

    const settled = await waitPromise
    expect(settled).toBe(true)
  })

  it('prevents StreamingAssistantCheckpoint from touching a closed DB once abortSignal fires', async () => {
    const controller = new AbortController()
    const closedDbError = new TypeError('The database connection is not open')
    const sessionRepo = {
      addMessage: vi.fn().mockRejectedValue(closedDbError),
      addPart: vi.fn().mockRejectedValue(closedDbError),
      getMessageById: vi.fn().mockRejectedValue(closedDbError),
      deleteMessage: vi.fn().mockRejectedValue(closedDbError),
      deletePartsByMessageId: vi.fn().mockRejectedValue(closedDbError)
    } as any

    const accumulator = new StreamAccumulator()
    accumulator.add({ type: 'text-delta', textDelta: 'draft response' })

    const checkpoint = new StreamingAssistantCheckpoint({
      sessionId: 'session-teardown-2',
      sessionRepo,
      providerId: 'demo-provider',
      modelId: 'demo-model',
      abortSignal: controller.signal,
      getSnapshot: () => ({
        accumulator
      })
    })

    controller.abort()
    checkpoint.schedule('tool')
    await checkpoint.drain()
    await checkpoint.discard({ skipDbWrite: true })

    expect(sessionRepo.addMessage).not.toHaveBeenCalled()
    expect(sessionRepo.getMessageById).not.toHaveBeenCalled()
    expect(sessionRepo.deleteMessage).not.toHaveBeenCalled()
  })

  it('skips DB persistence and UI error emission in finishAgentSessionStream when torn down', async () => {
    const claim = claimAgentStreamSession('session-teardown-3')
    const closedDbError = new TypeError('The database connection is not open')

    const sessionRepo = {
      getMessageById: vi.fn().mockRejectedValue(closedDbError),
      addMessage: vi.fn().mockRejectedValue(closedDbError),
      addPart: vi.fn().mockRejectedValue(closedDbError),
      deleteMessage: vi.fn().mockRejectedValue(closedDbError)
    } as any
    const snapshotRepo = {
      getLatestSnapshot: vi.fn().mockRejectedValue(closedDbError)
    } as any

    const accumulator = new StreamAccumulator()
    accumulator.add({ type: 'text-delta', textDelta: 'partial text before storage root switch' })

    const checkpoint = new StreamingAssistantCheckpoint({
      sessionId: 'session-teardown-3',
      sessionRepo,
      providerId: 'demo-provider',
      modelId: 'demo-model',
      abortSignal: claim.signal,
      getSnapshot: () => ({
        accumulator
      })
    })

    // 模拟切存储根目录前的中止信号（discardOutput: true）
    abortAllAgentStreamSessions({ discardOutput: true })

    const onError = vi.fn()
    const onFinish = vi.fn()
    const recordRuntimeInterrupted = vi.fn()
    const flushSessionToDisk = vi.fn()

    await expect(
      finishAgentSessionStream({
        options: {
          sessionId: 'session-teardown-3',
          userText: 'hello',
          provider: {} as any,
          modelId: 'demo-model',
          toolRegistry: {} as any,
          sessionRepo,
          snapshotRepo,
          abortSignal: claim.signal,
          streamClaimGeneration: claim.generation,
          flushSessionToDisk
        },
        callbacks: {
          onTextDelta: vi.fn(),
          onFinish,
          onError
        },
        streamResult: null,
        streamError: closedDbError,
        accumulator,
        assistantCheckpoint: checkpoint,
        doomTripped: false,
        dbHistory: [],
        builtSystemPrompt: 'system',
        mergedUserConfig: {},
        gateSessionBuffer: new BaishouAgentGateSessionBuffer(),
        runtimeRecorder: new AgentSessionRuntimeRecorder(),
        recordRuntimeInterrupted
      })
    ).resolves.toBeUndefined()

    expect(recordRuntimeInterrupted).toHaveBeenCalledWith('runtime_teardown')
    expect(sessionRepo.getMessageById).not.toHaveBeenCalled()
    expect(sessionRepo.addMessage).not.toHaveBeenCalled()
    expect(flushSessionToDisk).not.toHaveBeenCalled()
    expect(onError).not.toHaveBeenCalled()
    expect(onFinish).not.toHaveBeenCalled()

    releaseAgentStreamSession('session-teardown-3', claim.generation)
  })
})
