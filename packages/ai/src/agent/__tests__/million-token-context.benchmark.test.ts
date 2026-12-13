import * as fs from 'node:fs/promises'
import { createRequire } from 'node:module'
import * as os from 'node:os'
import * as path from 'node:path'
import { performance } from 'node:perf_hooks'
import { drizzle } from 'drizzle-orm/libsql'
import { describe, expect, it, vi } from 'vitest'
import { SessionRepository, SnapshotRepository } from '@baishou/database'
import { deriveLegacyVaultId, sanitizeSurrogatesDeep } from '@baishou/shared'
import { prefetchAgentSessionContextInputs } from '../agent-session-context'
import { splitMessagesForCompression } from '../context-compression-snapshot'
import { estimateWindowMessagesTokens } from '../context-compression-text'
import { loadSessionMessagesAlignedWithSnapshots } from '../session-message-window.loader'
import type { MessageWithParts } from '../message.adapter'

const dbRequire = createRequire(new URL('../../../../database/package.json', import.meta.url))
const { createClient } = dbRequire('@libsql/client') as {
  createClient: (config: { url: string }) => {
    execute: (stmt: string | { sql: string; args?: unknown[] }) => Promise<{ rows: unknown[] }>
    batch: (stmts: Array<{ sql: string; args?: unknown[] }>) => Promise<unknown>
    close: () => void
  }
}

async function initSchema(client: ReturnType<typeof createClient>) {
  await client.execute(`
    CREATE TABLE agent_sessions (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL DEFAULT '1M Bench',
      vault_id TEXT NOT NULL,
      assistant_id TEXT,
      is_pinned INTEGER NOT NULL DEFAULT 0,
      system_prompt TEXT,
      mounted_notebook_ids TEXT NOT NULL DEFAULT '',
      instruction_state TEXT,
      provider_id TEXT NOT NULL DEFAULT 'openai',
      model_id TEXT NOT NULL DEFAULT 'gpt-4o',
      total_input_tokens INTEGER NOT NULL DEFAULT 0,
      total_output_tokens INTEGER NOT NULL DEFAULT 0,
      total_cache_read_input_tokens INTEGER NOT NULL DEFAULT 0,
      total_cache_write_input_tokens INTEGER NOT NULL DEFAULT 0,
      total_cost_micros INTEGER NOT NULL DEFAULT 0,
      created_at INTEGER NOT NULL DEFAULT (unixepoch()),
      updated_at INTEGER NOT NULL DEFAULT (unixepoch())
    )
  `)
  await client.execute(`
    CREATE TABLE agent_messages (
      id TEXT PRIMARY KEY,
      session_id TEXT NOT NULL REFERENCES agent_sessions(id) ON DELETE CASCADE,
      role TEXT NOT NULL,
      is_summary INTEGER NOT NULL DEFAULT 0,
      ask_id TEXT,
      provider_id TEXT,
      model_id TEXT,
      order_index INTEGER NOT NULL,
      input_tokens INTEGER,
      output_tokens INTEGER,
      cache_read_input_tokens INTEGER,
      cache_write_input_tokens INTEGER,
      cost_micros INTEGER,
      created_at INTEGER NOT NULL DEFAULT (unixepoch())
    )
  `)
  await client.execute(
    'CREATE INDEX idx_agent_messages_session_order ON agent_messages(session_id, order_index)'
  )
  await client.execute(`
    CREATE TABLE agent_parts (
      id TEXT PRIMARY KEY,
      message_id TEXT NOT NULL REFERENCES agent_messages(id) ON DELETE CASCADE,
      session_id TEXT NOT NULL,
      type TEXT NOT NULL,
      data TEXT,
      created_at INTEGER NOT NULL DEFAULT (unixepoch())
    )
  `)
  await client.execute('CREATE INDEX idx_agent_parts_message_id ON agent_parts(message_id)')
  await client.execute('CREATE INDEX idx_agent_parts_session_id ON agent_parts(session_id)')
  await client.execute(`
    CREATE TABLE compression_snapshots (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      session_id TEXT NOT NULL,
      summary_text TEXT NOT NULL,
      covered_up_to_message_id TEXT NOT NULL,
      tail_start_message_id TEXT,
      message_count INTEGER NOT NULL,
      token_count INTEGER,
      created_at INTEGER NOT NULL DEFAULT (unixepoch())
    )
  `)
}

function buildMegaSessionMessages(sessionId: string, totalMessages: number) {
  const baseTs = 1_700_000_000_000
  // ~450 CJK chars + ASCII per message (~450 tokens/msg -> 3600 msgs ≈ 1.3M+ tokens with giant tool blocks)
  const cjkBlock =
    '这是一段用于真实百万级上下文压力测试的长对话记录，包含中文叙事、技术设计讨论与多轮上下文回顾。'.repeat(
      9
    )
  const giantToolOutput =
    '{"records":[' +
    Array.from(
      { length: 640 },
      (_, idx) => `{"id":${idx},"note":"工具大块返回内容样本段落${idx}"}`
    ).join(',') +
    ']}'

  const messages: Array<Record<string, unknown>> = []
  let totalChars = 0

  for (let i = 0; i < totalMessages; i++) {
    const id = `m-${i}`
    const role = i % 2 === 0 ? 'user' : 'assistant'
    const text = `[轮次 ${Math.floor(i / 2)} #${i}] ${cjkBlock} msg_${i} 🎉`
    totalChars += text.length

    const parts: Array<Record<string, unknown>> = [
      {
        id: `p-${i}-txt`,
        messageId: id,
        sessionId,
        type: 'text',
        data: { text },
        createdAt: baseTs + i * 1000
      }
    ]

    // Inject 16 giant ~40-64KB tool outputs distributed across the session
    if (role === 'assistant' && i % 225 === 1) {
      totalChars += giantToolOutput.length
      parts.push({
        id: `p-${i}-tool`,
        messageId: id,
        sessionId,
        type: 'tool',
        data: {
          name: 'search_knowledge_base',
          arguments: { query: `milestone-${i}`, limit: 100 },
          result: giantToolOutput
        },
        createdAt: baseTs + i * 1000 + 200
      })
    }

    // Inject multimodal image references periodically
    if (role === 'user' && i % 180 === 0) {
      parts.push({
        id: `p-${i}-img`,
        messageId: id,
        sessionId,
        type: 'image',
        data: {
          fileName: `photo-${i}.jpg`,
          filePath: `/virtual/attachments/photo-${i}.jpg`,
          mimeType: 'image/jpeg'
        },
        createdAt: baseTs + i * 1000 + 100
      })
    }

    messages.push({
      id,
      sessionId,
      role,
      isSummary: false,
      orderIndex: i,
      inputTokens: role === 'assistant' ? 40_000 : null,
      outputTokens: role === 'assistant' ? 600 : null,
      createdAt: baseTs + i * 1000,
      parts
    })
  }

  return { messages, totalChars, baseTs }
}

describe('1,000,000+ Token Real SQLite Context Loading, Compression Split & COW Sanitize Benchmark', () => {
  it('benchmarks real 1.2M+ Token SQLite anchor loading, O(N) splitMessagesForCompression, and COW sanitizeSurrogatesDeep', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'baishou-1m-ai-bench-'))
    const dbPath = path.join(tmpDir, 'mega-1m.db')
    const client = createClient({ url: `file:${dbPath}` })

    try {
      await initSchema(client)
      const db = drizzle(client as never)
      const sessionRepo = new SessionRepository(db as never)
      const snapshotRepo = new SnapshotRepository(db as never)
      const sessionId = 'sess-1m-ai'
      const TOTAL_MSGS = 3_600

      const { messages, totalChars, baseTs } = buildMegaSessionMessages(sessionId, TOTAL_MSGS)
      const typedMessages = messages.map((m) => ({
        ...m,
        createdAt: new Date(Number(m.createdAt))
      })) as unknown as MessageWithParts[]

      // Verify payload truly exceeds 1,000,000 tokens and > 2MB text!
      const tEstStart = performance.now()
      const totalTokens = estimateWindowMessagesTokens(typedMessages)
      const estMs = performance.now() - tEstStart
      expect(totalTokens).toBeGreaterThan(1_000_000)

      // Persist full 3,600-msg session + 3 rounds of compression snapshots to real SQLite file
      const snapshots = [
        {
          coveredUpToMessageId: 'm-1199',
          tailStartMessageId: 'm-1200',
          summaryText: '第 1 轮归档摘要（覆盖 m-0..m-1199）',
          messageCount: 1200,
          tokenCount: 400_000,
          createdAt: baseTs + 1_200_000
        },
        {
          coveredUpToMessageId: 'm-2399',
          tailStartMessageId: 'm-2400',
          summaryText: '第 2 轮归档摘要（覆盖 m-0..m-2399）',
          messageCount: 2400,
          tokenCount: 820_000,
          createdAt: baseTs + 2_400_000
        },
        {
          coveredUpToMessageId: 'm-3519',
          tailStartMessageId: 'm-3520',
          summaryText: '第 3 轮归档摘要（覆盖 m-0..m-3519，仅留最近 80 条活跃尾消息）',
          messageCount: 3520,
          tokenCount: 1_200_000,
          createdAt: baseTs + 3_520_000
        }
      ]

      await sessionRepo.upsertAggregate({
        session: {
          id: sessionId,
          title: '1.2M+ Token Mega Session',
          vaultId: deriveLegacyVaultId('Personal'),
          assistantId: 'latte',
          providerId: 'openai',
          modelId: 'gpt-4o',
          totalInputTokens: totalTokens,
          totalOutputTokens: 200_000,
          createdAt: baseTs,
          updatedAt: baseTs + TOTAL_MSGS * 1000
        },
        messages,
        snapshots
      })

      // 1) Benchmark snapshot-anchored loadSessionMessagesAlignedWithSnapshots on real SQLite
      const getBySessionSpy = vi.spyOn(sessionRepo, 'getMessagesBySession')
      const latestSnap = await snapshotRepo.getLatestSnapshot(sessionId)
      expect(latestSnap?.coveredUpToMessageId).toBe('m-3519')

      const heapBeforeLoad = process.memoryUsage().heapUsed
      const tLoadStart = performance.now()
      const anchoredLoaded = await loadSessionMessagesAlignedWithSnapshots(
        sessionRepo,
        sessionId,
        [latestSnap],
        { anchorLowerBoundOnly: true, requiredMessageId: 'm-3599' }
      )
      const anchorLoadMs = performance.now() - tLoadStart
      const loadHeapDeltaMb = (process.memoryUsage().heapUsed - heapBeforeLoad) / (1024 * 1024)

      // MUST skip all 3,519 archived cold messages and load ONLY m-3519..m-3599 (81 rows)!
      expect(getBySessionSpy).not.toHaveBeenCalled()
      expect(anchoredLoaded).toHaveLength(81)
      expect(anchoredLoaded[0]!.id).toBe('m-3519')
      expect(anchoredLoaded[anchoredLoaded.length - 1]!.id).toBe('m-3599')
      expect(anchorLoadMs).toBeLessThan(200)

      // 2) Benchmark prefetchAgentSessionContextInputs end-to-end on real SQLite
      const tPrefetchStart = performance.now()
      const prefetched = await prefetchAgentSessionContextInputs(
        {
          sessionId,
          sessionRepo: sessionRepo as never,
          snapshotRepo: snapshotRepo as never,
          userMessageId: 'm-3598',
          userConfig: { compressTokenThreshold: 100_000 }
        } as never,
        {
          mergedUserConfig: { compressTokenThreshold: 100_000 },
          sessionObj: { modelId: 'gpt-4o' },
          resolvedAssistant: null
        } as never
      )
      const prefetchMs = performance.now() - tPrefetchStart
      expect(getBySessionSpy).not.toHaveBeenCalled()
      expect(prefetched.sessionMessages).toHaveLength(81)
      expect(prefetchMs).toBeLessThan(200)

      // 3) Benchmark O(N) splitMessagesForCompression on FULL 3,600-msg 1.2M+ Token window
      const tSplitStart = performance.now()
      const splitRes = splitMessagesForCompression(typedMessages, 10, 20_000)
      const splitMs = performance.now() - tSplitStart
      expect(splitRes.toCompress.length).toBeGreaterThan(3_500)
      expect(splitRes.retain.length).toBeGreaterThanOrEqual(2)
      expect(splitRes.toCompress.length + splitRes.retain.length).toBe(TOTAL_MSGS)
      expect(splitMs).toBeLessThan(500)

      // 4) Benchmark COW sanitizeSurrogatesDeep on FULL 1.2M+ Token clean payload vs 1 lone surrogate at tail
      const tSanCleanStart = performance.now()
      const cleanOut = sanitizeSurrogatesDeep(messages)
      const sanCleanMs = performance.now() - tSanCleanStart
      expect(cleanOut).toBe(messages) // 0 allocation COW identity!

      const dirtyMessages = messages.map((m, i) =>
        i === TOTAL_MSGS - 1
          ? {
              ...m,
              parts: [
                {
                  id: 'p-dirty',
                  type: 'text',
                  data: { text: 'tail lone surrogate \uD83D end' }
                }
              ]
            }
          : m
      )
      const tSanDirtyStart = performance.now()
      const dirtyOut = sanitizeSurrogatesDeep(dirtyMessages)
      const sanDirtyMs = performance.now() - tSanDirtyStart
      expect(dirtyOut).not.toBe(dirtyMessages)
      expect(dirtyOut[0]).toBe(dirtyMessages[0]) // Unchanged siblings stay exact same ref!
      expect(
        (dirtyOut[TOTAL_MSGS - 1]!.parts as Array<{ data: { text: string } }>)[0]!.data.text
      ).toBe('tail lone surrogate \uFFFD end')

      // Report concrete measured numbers to test stdout for QA scorecard
      console.info(
        JSON.stringify({
          benchmark: '1M-AI-Context',
          totalMessages: TOTAL_MSGS,
          totalChars,
          estimatedTokens: totalTokens,
          initialTokenEstimateMs: Number(estMs.toFixed(2)),
          anchorLoadMs: Number(anchorLoadMs.toFixed(2)),
          anchorLoadRows: anchoredLoaded.length,
          anchorLoadHeapDeltaMb: Number(loadHeapDeltaMb.toFixed(2)),
          prefetchMs: Number(prefetchMs.toFixed(2)),
          splitFull1MWindowMs: Number(splitMs.toFixed(2)),
          sanitizeCleanCowMs: Number(sanCleanMs.toFixed(2)),
          sanitizeSingleTailDirtyCowMs: Number(sanDirtyMs.toFixed(2))
        })
      )
    } finally {
      client.close()
      await fs.rm(tmpDir, { recursive: true, force: true }).catch(() => undefined)
    }
  }, 120_000)
})
