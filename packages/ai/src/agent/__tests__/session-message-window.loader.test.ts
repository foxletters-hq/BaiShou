import { describe, expect, it, vi } from 'vitest'
import { loadSessionMessagesAlignedWithSnapshots } from '../session-message-window.loader'
import { prefetchAgentSessionContextInputs } from '../agent-session-context'
import { maybeScheduleIdleCompactionPrecompute } from '../idle-compaction-precompute.service'
import { splitMessagesForCompression } from '../context-compression-snapshot'
import type { MessageWithParts } from '../message.adapter'

function makeMsg(
  id: string,
  role: 'user' | 'assistant',
  orderIndex: number,
  text: string
): MessageWithParts {
  return {
    id,
    sessionId: 'sess-1m',
    role,
    isSummary: false,
    orderIndex,
    createdAt: new Date(1_700_000_000_000 + orderIndex * 1000),
    parts: [
      {
        id: `p-${id}`,
        messageId: id,
        sessionId: 'sess-1m',
        type: 'text',
        data: { text }
      }
    ]
  } as MessageWithParts
}

describe('snapshot-anchored incremental window loading & O(N) compression split', () => {
  it('loads only post-anchor messages via getMessagesFromOrderIndex when anchorLowerBoundOnly is enabled', async () => {
    const tailMessages = [
      makeMsg('m-5000', 'assistant', 5000, 'covered boundary'),
      makeMsg('m-5001', 'user', 5001, 'active turn 1'),
      makeMsg('m-5002', 'assistant', 5002, 'active reply 1')
    ]
    const sessionRepo = {
      getMessagesBySession: vi.fn(),
      getMessageById: vi.fn(async (id: string) => {
        if (id === 'm-5000') return { id: 'm-5000', sessionId: 'sess-1m', orderIndex: 5000 }
        if (id === 'm-5001') return { id: 'm-5001', sessionId: 'sess-1m', orderIndex: 5001 }
        return null
      }),
      getMessagesFromOrderIndex: vi.fn(async () => tailMessages)
    }

    const loaded = await loadSessionMessagesAlignedWithSnapshots(
      sessionRepo as never,
      'sess-1m',
      [
        {
          id: 1,
          coveredUpToMessageId: 'm-5000',
          tailStartMessageId: 'm-5001',
          summaryText: 'summary',
          messageCount: 5001,
          createdAt: new Date(1_700_005_000_000)
        }
      ],
      { anchorLowerBoundOnly: true }
    )

    expect(sessionRepo.getMessagesFromOrderIndex).toHaveBeenCalledWith('sess-1m', 5000)
    expect(sessionRepo.getMessagesBySession).not.toHaveBeenCalled()
    expect(loaded.map((m) => m.id)).toEqual(['m-5000', 'm-5001', 'm-5002'])
  })

  it('prefetchAgentSessionContextInputs uses snapshot anchor fast path without scanning 10,000 archived messages', async () => {
    const tailMessages = [
      makeMsg('m-900', 'assistant', 900, 'covered'),
      makeMsg('m-901', 'user', 901, 'latest question')
    ]
    const snapshot = {
      id: 2,
      sessionId: 'sess-1m',
      coveredUpToMessageId: 'm-900',
      tailStartMessageId: 'm-901',
      summaryText: 'summary',
      messageCount: 901,
      tokenCount: 120,
      createdAt: new Date(1_700_001_000_000)
    }
    const sessionRepo = {
      getSessionById: vi.fn(async () => ({ id: 'sess-1m', modelId: 'deepseek-chat' })),
      getMessagesBySession: vi.fn(),
      getMessageById: vi.fn(async (id: string) => ({
        id,
        sessionId: 'sess-1m',
        orderIndex: id === 'm-900' ? 900 : 901
      })),
      getMessagesFromOrderIndex: vi.fn(async () => tailMessages)
    }
    const snapshotRepo = {
      getLatestSnapshot: vi.fn(async () => snapshot)
    }

    const prefetched = await prefetchAgentSessionContextInputs(
      {
        sessionId: 'sess-1m',
        sessionRepo: sessionRepo as never,
        snapshotRepo: snapshotRepo as never,
        userMessageId: 'm-901',
        userConfig: { compressTokenThreshold: 100_000 }
      } as never,
      {
        mergedUserConfig: { compressTokenThreshold: 100_000 },
        sessionObj: { modelId: 'deepseek-chat' },
        resolvedAssistant: null
      } as never
    )

    expect(sessionRepo.getMessagesBySession).not.toHaveBeenCalled()
    expect(sessionRepo.getMessagesFromOrderIndex).toHaveBeenCalledWith('sess-1m', 900)
    expect(prefetched.snapshotForWindow).toBe(snapshot)
    expect(prefetched.sessionMessages.map((m) => m.id)).toEqual(['m-900', 'm-901'])
  })

  it('maybeScheduleIdleCompactionPrecompute avoids full-table getSessionAggregate on uncompressed sessions without compaction markers', async () => {
    const getSessionAggregate = vi.fn()
    const sessionRepo = {
      getSessionById: vi.fn(async () => ({ id: 'sess-plain', assistantId: 'latte' })),
      getMessagesBySession: vi.fn(async () => [
        makeMsg('u1', 'user', 0, 'hello'),
        makeMsg('a1', 'assistant', 1, 'hi there')
      ]),
      getSessionAggregate
    }
    const snapshotRepo = {
      getLatestSnapshot: vi.fn(async () => null)
    }

    const scheduled = await maybeScheduleIdleCompactionPrecompute({
      sessionId: 'sess-plain',
      provider: { getLanguageModel: vi.fn(), config: { id: 'openai', type: 'openai' } } as never,
      modelId: 'gpt-4o',
      sessionRepo: sessionRepo as never,
      snapshotRepo: snapshotRepo as never,
      builtSystemPrompt: 'sys',
      userConfig: { compressTokenThreshold: 100_000 }
    })

    expect(scheduled).toBe(false)
    expect(getSessionAggregate).not.toHaveBeenCalled()
  })

  it('splitMessagesForCompression handles large windows in O(N) while preserving recent token budget', () => {
    const messages: MessageWithParts[] = []
    for (let i = 0; i < 120; i++) {
      messages.push(
        makeMsg(`u-${i}`, 'user', i * 2, `问题段落 ${i} ` + '测'.repeat(80)),
        makeMsg(`a-${i}`, 'assistant', i * 2 + 1, `回答段落 ${i} ` + '答'.repeat(80))
      )
    }

    const result = splitMessagesForCompression(messages, 10, 600)
    expect(result.toCompress.length).toBeGreaterThan(0)
    expect(result.retain.length).toBeGreaterThanOrEqual(2)
    expect(result.toCompress.length + result.retain.length).toBe(messages.length)
    expect(result.tailStartMessageId).toBe(result.retain[0]?.id)
  })
})
