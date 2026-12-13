import { vi } from 'vitest'
import type { SessionRepository, SnapshotRepository } from '@baishou/database'
import type { IAIProvider } from '../../providers/provider.interface'
import type { MessageWithParts } from '../message.adapter'

export function makePrecomputeTurnMessages(
  turnCount: number,
  repeatChars = 160
): MessageWithParts[] {
  const list: MessageWithParts[] = []
  let order = 1
  for (let i = 1; i <= turnCount; i++) {
    const uId = `u_${i}`
    const aId = `a_${i}`
    list.push({
      id: uId,
      sessionId: 'sess-idle-1',
      role: 'user',
      isSummary: false,
      orderIndex: order++,
      createdAt: new Date(2026, 10, 14, 10, i, 0),
      parts: [
        {
          id: `p_${uId}`,
          messageId: uId,
          sessionId: 'sess-idle-1',
          type: 'text',
          data: {
            text: `第${i}轮用户倾诉：${'今天散步看到了很美的银杏叶，想和你分享心情。'.repeat(Math.max(1, Math.floor(repeatChars / 22)))}`
          }
        }
      ]
    })
    list.push({
      id: aId,
      sessionId: 'sess-idle-1',
      role: 'assistant',
      isSummary: false,
      orderIndex: order++,
      createdAt: new Date(2026, 10, 14, 10, i, 20),
      parts: [
        {
          id: `p_${aId}`,
          messageId: aId,
          sessionId: 'sess-idle-1',
          type: 'text',
          data: {
            text: `第${i}轮伙伴回应：${'我一直都在你身边认真听着呢，周末我们再去看看吧。'.repeat(Math.max(1, Math.floor(repeatChars / 24)))}`
          }
        }
      ]
    })
  }
  return list
}

export function createPrecomputeStreamResult(
  summaryText: string,
  abortSignal?: AbortSignal,
  holdPromise?: Promise<void>
) {
  const fullStream = new ReadableStream({
    async start(controller) {
      if (holdPromise) {
        await holdPromise
      }
      if (abortSignal?.aborted) {
        controller.enqueue({ type: 'abort' })
        controller.close()
        return
      }
      controller.enqueue({ type: 'text-delta', textDelta: summaryText })
      controller.close()
    }
  })
  return {
    fullStream,
    usage: Promise.resolve({ completionTokens: 48 })
  }
}

export function createPrecomputeMockProvider(): IAIProvider {
  return {
    config: {
      id: 'anthropic-main',
      name: 'Anthropic',
      type: 'anthropic',
      apiKey: 'sk-test',
      isEnabled: true
    },
    getLanguageModel: vi.fn().mockReturnValue({ modelId: 'claude-sonnet-4-5' }),
    getEmbeddingModel: vi.fn(),
    listModels: vi.fn().mockResolvedValue([])
  } as unknown as IAIProvider
}

export function createInMemoryPrecomputeRepos(params: {
  initialMessages: MessageWithParts[]
  threshold: number
  keepTurns: number
  assistantId?: string
}) {
  let messages = [...params.initialMessages]
  const snapshots: Array<{
    id: number
    sessionId: string
    summaryText: string
    coveredUpToMessageId: string
    tailStartMessageId: string | null
    messageCount: number
    tokenCount: number
    createdAt: Date
  }> = []

  const sessionRepo = {
    db: {
      select: () => ({
        from: () => ({
          where: () => ({
            limit: async () => [
              {
                id: params.assistantId ?? 'ast-latte',
                compressTokenThreshold: params.threshold,
                compressKeepTurns: params.keepTurns,
                compressModelContextWindow: 200_000
              }
            ]
          })
        })
      })
    },
    getSessionById: vi.fn(async (sessionId: string) => ({
      id: sessionId,
      vaultId: 'Personal',
      assistantId: params.assistantId ?? 'ast-latte',
      modelId: 'claude-sonnet-4-5'
    })),
    getSessionAggregate: vi.fn(async (sessionId: string) => ({
      session: { id: sessionId },
      messages,
      compressionSnapshots: snapshots
    })),
    getMessagesBySession: vi.fn(async () => messages),
    getMessageById: vi.fn(async (id: string) => messages.find((m) => m.id === id) ?? null),
    getPartsByMessageId: vi.fn(
      async (id: string) => messages.find((m) => m.id === id)?.parts ?? []
    ),
    messageHasCompactionMarker: vi.fn(async (messageId: string) =>
      Boolean(messages.find((m) => m.id === messageId)?.parts.some((p) => p.type === 'compaction'))
    ),
    upsertCompactionMarker: vi.fn(async (sessionId: string, messageId: string, data: unknown) => {
      messages = messages.map((m) =>
        m.id === messageId
          ? {
              ...m,
              parts: [
                ...m.parts.filter((p) => p.type !== 'compaction'),
                { id: `comp_${messageId}`, messageId, sessionId, type: 'compaction', data }
              ]
            }
          : m
      )
    }),
    clearCompactionMarkersFromOrderIndex: vi.fn(async (_sessionId: string, fromOrder: number) => {
      messages = messages.map((m) =>
        m.orderIndex >= fromOrder
          ? { ...m, parts: m.parts.filter((p) => p.type !== 'compaction') }
          : m
      )
    }),
    replaceMessageParts: vi.fn().mockResolvedValue(undefined),
    insertMessageWithParts: vi.fn().mockResolvedValue(undefined),
    updateTokenUsage: vi.fn().mockResolvedValue(undefined)
  }

  const snapshotRepo = {
    getLatestSnapshot: vi.fn(async () => snapshots[snapshots.length - 1] ?? null),
    listSnapshotsBySession: vi.fn(async () => [...snapshots]),
    appendSnapshot: vi.fn(
      async (input: {
        sessionId: string
        summaryText: string
        coveredUpToMessageId: string
        tailStartMessageId: string | null
        messageCount: number
        tokenCount: number
      }) => {
        snapshots.push({
          id: snapshots.length + 1,
          ...input,
          createdAt: new Date()
        })
      }
    ),
    updateSnapshot: vi.fn(async (id: number, patch: Record<string, unknown>) => {
      const idx = snapshots.findIndex((s) => s.id === id)
      if (idx >= 0) {
        snapshots[idx] = { ...snapshots[idx]!, ...patch }
      }
    }),
    deleteSnapshots: vi.fn(async (_sessionId: string, ids: number[]) => {
      for (const id of ids) {
        const idx = snapshots.findIndex((s) => s.id === id)
        if (idx >= 0) snapshots.splice(idx, 1)
      }
    })
  }

  return {
    getMessages: () => messages,
    setMessages: (next: MessageWithParts[]) => {
      messages = next
    },
    snapshots,
    sessionRepo: sessionRepo as unknown as SessionRepository,
    snapshotRepo: snapshotRepo as unknown as SnapshotRepository
  }
}
