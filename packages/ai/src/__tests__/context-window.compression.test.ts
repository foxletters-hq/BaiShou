import { describe, it, expect, vi } from 'vitest'
import { ContextWindowBuilder } from '../agent/context-window.builder'
import { splitMessagesForCompression } from '../agent/context-compression-snapshot'
import type { MessageWithParts } from '../agent/message.adapter'

function makeMsg(id: string, role: string, orderIndex: number): MessageWithParts {
  return {
    id,
    sessionId: 's1',
    role: role as MessageWithParts['role'],
    isSummary: false,
    orderIndex,
    createdAt: new Date(),
    parts: [
      {
        id: `p-${id}`,
        messageId: id,
        sessionId: 's1',
        type: 'text',
        data: { text: `${role}-${orderIndex}` }
      }
    ]
  }
}

describe('ContextWindowBuilder with tailStartMessageId', () => {
  it('retains from tail_start_message_id instead of coveredUpTo+1', async () => {
    const messages = [
      makeMsg('1', 'user', 1),
      makeMsg('2', 'assistant', 2),
      makeMsg('3', 'user', 3),
      makeMsg('4', 'assistant', 4),
      makeMsg('5', 'user', 5)
    ]

    const sessionRepo = {
      getMessagesBySession: vi.fn().mockResolvedValue(messages)
    }
    const snapshotRepo = {
      getLatestSnapshot: vi.fn().mockResolvedValue({
        id: 9,
        sessionId: 's1',
        summaryText: '摘要',
        coveredUpToMessageId: '2',
        tailStartMessageId: '3',
        messageCount: 2,
        tokenCount: null,
        createdAt: new Date()
      })
    }

    const result = await ContextWindowBuilder.build('s1', sessionRepo as any, snapshotRepo as any, {
      recentCount: 0
    })

    expect(result[0]?.isSummary).toBe(true)
    expect(result.map((m) => m.id)).toEqual(['snapshot_9', '3', '4', '5'])
  })

  it('keeps all consecutive dangling user messages together in retain rather than splitting across compression boundary', () => {
    const messages = [
      makeMsg('u1', 'user', 1),
      makeMsg('a2', 'assistant', 2),
      makeMsg('u3_dangling_1', 'user', 3),
      makeMsg('u4_dangling_2', 'user', 4),
      makeMsg('a5', 'assistant', 5),
      makeMsg('u6_latest', 'user', 6)
    ]

    const split = splitMessagesForCompression(messages, 1)
    // keepTurns=1 retains from the latest user turn (u6_latest); u3/u4 had a5 reply so they compress together;
    // when u3/u4 had NO assistant reply before retain boundary, both stay out of toCompress tail:
    const interruptedBeforeBoundary = [
      makeMsg('u1', 'user', 1),
      makeMsg('a2', 'assistant', 2),
      makeMsg('u3_unanswered', 'user', 3),
      makeMsg('u4_unanswered', 'user', 4),
      makeMsg('u5_retry', 'user', 5)
    ]
    const splitInterrupted = splitMessagesForCompression(interruptedBeforeBoundary, 1)
    expect(split.toCompress.length).toBeGreaterThan(0)
    expect(splitInterrupted.toCompress.map((m) => m.id)).toEqual(['u1', 'a2'])
    expect(splitInterrupted.retain.map((m) => m.id)).toEqual([
      'u3_unanswered',
      'u4_unanswered',
      'u5_retry'
    ])
  })
})
