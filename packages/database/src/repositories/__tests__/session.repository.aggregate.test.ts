import * as fs from 'node:fs/promises'
import * as os from 'node:os'
import * as path from 'node:path'
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { createClient } from '@libsql/client'
import { drizzle } from 'drizzle-orm/libsql'
import { SessionAggregateSync } from '../session.repository.aggregate'
import { SessionRepository } from '../session.repository'
import type { AppDatabase } from '../../types'
import {
  AGGREGATE_PART_MAX_CHARS_PER_BATCH,
  AGGREGATE_PART_MAX_ROWS_PER_BATCH
} from '../session.repository.aggregate-write'
import {
  buildAgentPartsFtsUpsertStatements,
  FTS_VALUES_MAX_CHARS_PER_BATCH
} from '../../utils/agent-messages-fts.util'

describe('SessionAggregateSync', () => {
  let batchMock: ReturnType<typeof vi.fn>
  let sync: SessionAggregateSync

  beforeEach(() => {
    batchMock = vi.fn().mockResolvedValue(undefined)
    sync = new SessionAggregateSync({
      $client: { batch: batchMock }
    } as never)
  })

  it('preserves per-message token usage when syncing JSON aggregate into SQLite', async () => {
    await sync.upsertAggregate({
      session: {
        id: 's1',
        vaultName: 'default',
        totalInputTokens: 47300,
        totalOutputTokens: 601,
        totalCacheReadInputTokens: 46100,
        totalCacheWriteInputTokens: 0,
        totalCostMicros: 1200,
        createdAt: 1_700_000_000_000,
        updatedAt: 1_700_000_100_000
      },
      messages: [
        {
          id: 'a1',
          sessionId: 's1',
          role: 'assistant',
          isSummary: false,
          orderIndex: 2,
          inputTokens: 47300,
          outputTokens: 601,
          cacheReadInputTokens: 46100,
          cacheWriteInputTokens: 0,
          costMicros: 1200,
          providerId: 'openai',
          modelId: 'gpt-4o',
          createdAt: 1_700_000_050_000,
          parts: []
        }
      ]
    })

    const messageInsert = batchMock.mock.calls[0]?.[0]?.find((stmt: { sql: string }) =>
      stmt.sql.includes('INSERT OR IGNORE INTO agent_messages')
    )
    expect(messageInsert).toBeDefined()
    expect(messageInsert.sql).toContain('input_tokens')
    expect(messageInsert.args).toEqual([
      'a1',
      's1',
      'assistant',
      0,
      2,
      47300,
      601,
      46100,
      0,
      1200,
      'openai',
      'gpt-4o',
      null,
      1_700_000_050
    ])
  })

  it('accepts snake_case token fields from legacy session JSON', async () => {
    await sync.upsertAggregate({
      session: {
        id: 's2',
        vault_name: 'default',
        total_input_tokens: 100,
        total_output_tokens: 20,
        total_cache_read_input_tokens: 0,
        total_cache_write_input_tokens: 0,
        total_cost_micros: 50,
        created_at: 1_700_000_000,
        updated_at: 1_700_000_100
      },
      messages: [
        {
          id: 'a2',
          session_id: 's2',
          role: 'assistant',
          is_summary: false,
          order_index: 1,
          input_tokens: 100,
          output_tokens: 20,
          cache_read_input_tokens: 0,
          cache_write_input_tokens: 0,
          cost_micros: 50,
          provider_id: 'deepseek',
          model_id: 'deepseek-chat',
          created_at: 1_700_000_050,
          parts: []
        }
      ]
    })

    const messageInsert = batchMock.mock.calls[0]?.[0]?.find((stmt: { sql: string }) =>
      stmt.sql.includes('INSERT OR IGNORE INTO agent_messages')
    )
    expect(messageInsert?.args?.[5]).toBe(100)
    expect(messageInsert?.args?.[6]).toBe(20)
    expect(messageInsert?.args?.[9]).toBe(50)
  })

  it('upsert rebuilds compression_snapshots from portable snapshots[]', async () => {
    await sync.upsertAggregate({
      session: {
        id: 's3',
        vaultId: 'vlt_test',
        createdAt: 1_700_000_000_000,
        updatedAt: 1_700_000_100_000
      },
      messages: [],
      snapshots: [
        {
          coveredUpToMessageId: 'm2',
          tailStartMessageId: 'm3',
          summaryText: '摘要',
          messageCount: 2,
          tokenCount: 12,
          createdAt: 1_700_000_050_000
        }
      ]
    })
    const stmts = batchMock.mock.calls[0]?.[0] as Array<{ sql: string; args?: unknown[] }>
    expect(stmts.some((stmt) => stmt.sql.includes('DELETE FROM compression_snapshots'))).toBe(true)
    const insert = stmts.find((stmt) => stmt.sql.includes('INSERT INTO compression_snapshots'))
    expect(insert?.args).toEqual(['s3', '摘要', 'm2', 'm3', 2, 12, 1_700_000_050])
  })

  it('normalizes legacy default assistantId to latte when syncing session aggregate from disk', async () => {
    await sync.upsertAggregate({
      session: {
        id: 's-legacy-latte',
        vaultId: 'vlt_test',
        assistantId: 'default',
        createdAt: 1_700_000_000_000,
        updatedAt: 1_700_000_100_000
      },
      messages: []
    })
    const stmts = batchMock.mock.calls[0]?.[0] as Array<{ sql: string; args?: unknown[] }>
    const sessionInsert = stmts.find((stmt) => stmt.sql.includes('INSERT INTO agent_sessions'))
    expect(sessionInsert?.args?.[3]).toBe('latte')
  })

  it('keeps Personal45 sessions scoped to Personal45 instead of collapsing into Personal when vaultId is absent', async () => {
    const { deriveLegacyVaultId } = await import('@baishou/shared')
    await sync.upsertAggregate({
      session: {
        id: 's-personal45',
        vaultName: 'Personal45',
        createdAt: 1_700_000_000_000,
        updatedAt: 1_700_000_100_000
      },
      messages: []
    })
    const stmts = batchMock.mock.calls[0]?.[0] as Array<{ sql: string; args?: unknown[] }>
    const sessionInsert = stmts.find((stmt) => stmt.sql.includes('INSERT INTO agent_sessions'))
    expect(sessionInsert?.args?.[2]).toBe(deriveLegacyVaultId('Personal45'))
    expect(sessionInsert?.args?.[2]).not.toBe(deriveLegacyVaultId('Personal'))
  })

  it('batches agent_messages by 200 and agent_parts by 200 while preserving FK insert order', async () => {
    const messages = Array.from({ length: 450 }, (_, i) => ({
      id: `m-${i}`,
      sessionId: 's-big',
      role: i % 2 === 0 ? 'user' : 'assistant',
      isSummary: false,
      orderIndex: i,
      createdAt: 1_700_000_000_000 + i * 1000,
      parts: [
        {
          id: `p-${i}-a`,
          messageId: `m-${i}`,
          sessionId: 's-big',
          type: 'text',
          data: { text: `hello ${i}` },
          createdAt: 1_700_000_000_000 + i * 1000
        },
        {
          id: `p-${i}-b`,
          messageId: `m-${i}`,
          sessionId: 's-big',
          type: 'text',
          data: { text: `world ${i}` },
          createdAt: 1_700_000_000_000 + i * 1000
        }
      ]
    }))

    await sync.upsertAggregate({
      session: {
        id: 's-big',
        vaultId: 'vlt_test',
        createdAt: 1_700_000_000_000,
        updatedAt: 1_700_000_500_000
      },
      messages
    })

    const stmts = batchMock.mock.calls[0]?.[0] as Array<{ sql: string; args?: unknown[] }>
    const msgStmts = stmts.filter((s) => s.sql.includes('INSERT OR IGNORE INTO agent_messages'))
    const partStmts = stmts.filter((s) => s.sql.includes('INSERT OR IGNORE INTO agent_parts'))

    // 450 条消息 -> 200 + 200 + 50 = 3 批
    expect(msgStmts).toHaveLength(3)
    expect(msgStmts[0]!.args).toHaveLength(200 * 14)
    expect(msgStmts[1]!.args).toHaveLength(200 * 14)
    expect(msgStmts[2]!.args).toHaveLength(50 * 14)

    // 900 条小 parts -> 200 * 4 + 100 = 5 批
    expect(AGGREGATE_PART_MAX_ROWS_PER_BATCH).toBe(200)
    expect(partStmts).toHaveLength(5)
    expect(partStmts[0]!.args).toHaveLength(200 * 6)
    expect(partStmts[1]!.args).toHaveLength(200 * 6)
    expect(partStmts[2]!.args).toHaveLength(200 * 6)
    expect(partStmts[3]!.args).toHaveLength(200 * 6)
    expect(partStmts[4]!.args).toHaveLength(100 * 6)

    // 所有消息插入必须先于任意 part 插入，保证外键有效
    const lastMsgIdx = stmts.lastIndexOf(msgStmts[msgStmts.length - 1]!)
    const firstPartIdx = stmts.indexOf(partStmts[0]!)
    expect(lastMsgIdx).toBeLessThan(firstPartIdx)
  })

  it('splits agent_parts batches by estimated byte budget and isolates oversized single parts into dedicated SQL statements', async () => {
    const mediumPayload = 'x'.repeat(600_000)
    const hugeBase64Image = 'A'.repeat(AGGREGATE_PART_MAX_CHARS_PER_BATCH + 200_000)

    await sync.upsertAggregate({
      session: {
        id: 's-media',
        vaultId: 'vlt_test',
        createdAt: 1_700_000_000_000,
        updatedAt: 1_700_000_500_000
      },
      messages: [
        {
          id: 'm-1',
          sessionId: 's-media',
          role: 'user',
          isSummary: false,
          orderIndex: 0,
          createdAt: 1_700_000_001_000,
          parts: [
            {
              id: 'p-1',
              type: 'text',
              data: { text: mediumPayload },
              createdAt: 1_700_000_001_000
            },
            {
              id: 'p-2',
              type: 'text',
              data: { text: mediumPayload },
              createdAt: 1_700_000_001_000
            },
            {
              id: 'p-3',
              type: 'text',
              data: { text: mediumPayload },
              createdAt: 1_700_000_001_000
            },
            {
              id: 'p-huge-img',
              type: 'image',
              data: { base64: hugeBase64Image },
              createdAt: 1_700_000_001_000
            },
            { id: 'p-tail', type: 'text', data: { text: 'tail' }, createdAt: 1_700_000_001_000 }
          ]
        }
      ]
    })

    const stmts = batchMock.mock.calls[0]?.[0] as Array<{ sql: string; args?: unknown[] }>
    const partStmts = stmts.filter((s) => s.sql.includes('INSERT OR IGNORE INTO agent_parts'))

    // p-1 + p-2 (~1.2MB) -> batch 1; p-3 (~0.6MB, 加上 p-huge 会超 1.5MB) -> batch 2;
    // p-huge-img (>1.5MB) 独立成 batch 3; p-tail 独立成 batch 4
    expect(partStmts).toHaveLength(4)
    expect(partStmts[0]!.args).toHaveLength(2 * 6)
    expect(partStmts[1]!.args).toHaveLength(1 * 6)
    expect(partStmts[2]!.args).toHaveLength(1 * 6)
    expect(partStmts[2]!.args?.[0]).toBe('p-huge-img')
    expect(partStmts[3]!.args).toHaveLength(1 * 6)
    expect(partStmts[3]!.args?.[0]).toBe('p-tail')
  })

  it('splits FTS5 upsert statements by 1MB estimated segmented text budget and isolates oversized text parts', () => {
    const mediumCjk = '测'.repeat(230_000) // segmentCJK 后 ~460K 字符
    const hugeCjk = '汉'.repeat(512_000) // segmentCJK 后 ~1,024K 字符 (> 1MB FTS cap)
    expect(hugeCjk.length * 2 - 1).toBeGreaterThan(FTS_VALUES_MAX_CHARS_PER_BATCH)

    const stmts = buildAgentPartsFtsUpsertStatements([
      { id: 'f-1', type: 'text', data: { text: mediumCjk } },
      { id: 'f-2', type: 'text', data: { text: mediumCjk } },
      { id: 'f-3', type: 'text', data: { text: mediumCjk } },
      { id: 'f-huge', type: 'text', data: { text: hugeCjk } },
      { id: 'f-tail', type: 'text', data: { text: 'short tail' } }
    ])

    // f-1 + f-2 (~920KB) -> stmt 0; f-3 (~460KB) -> stmt 1; f-huge (~1.02MB) -> stmt 2; f-tail -> stmt 3
    expect(stmts).toHaveLength(4)
    expect(stmts[0]!.args).toHaveLength(2 * 2)
    expect(stmts[1]!.args).toHaveLength(1 * 2)
    expect(stmts[2]!.args).toHaveLength(1 * 2)
    expect(stmts[2]!.args[0]).toBe('f-huge')
    expect(stmts[3]!.args).toHaveLength(1 * 2)
    expect(stmts[3]!.args[0]).toBe('f-tail')
  })

  it('supports 3-phase streaming aggregate upsert for oversized sessions', async () => {
    await sync.beginStreamingAggregateUpsert({
      id: 's-stream',
      title: '超大会话',
      vaultId: 'vlt_test',
      createdAt: 1_700_000_000_000,
      updatedAt: 1_700_000_100_000
    })
    await sync.appendStreamingAggregateMessages('s-stream', [
      {
        id: 'm-1',
        role: 'user',
        orderIndex: 0,
        createdAt: 1_700_000_010_000,
        parts: [
          { id: 'p-1', type: 'text', data: { text: 'batch 1' }, createdAt: 1_700_000_010_000 }
        ]
      }
    ])
    await sync.appendStreamingAggregateMessages('s-stream', [
      {
        id: 'm-2',
        role: 'assistant',
        orderIndex: 1,
        createdAt: 1_700_000_020_000,
        parts: [
          { id: 'p-2', type: 'text', data: { text: 'batch 2' }, createdAt: 1_700_000_020_000 }
        ]
      }
    ])
    await sync.finishStreamingAggregateUpsert('s-stream', [
      {
        coveredUpToMessageId: 'm-1',
        tailStartMessageId: 'm-2',
        summaryText: '压缩摘要',
        messageCount: 1,
        tokenCount: 50,
        createdAt: 1_700_000_025_000
      }
    ])

    expect(batchMock).toHaveBeenCalledTimes(4)
    const beginStmts = batchMock.mock.calls[0]?.[0] as Array<{ sql: string }>
    expect(beginStmts.some((s) => s.sql.includes('DELETE FROM agent_parts'))).toBe(true)
    expect(beginStmts.some((s) => s.sql.includes('DELETE FROM agent_messages'))).toBe(true)
    expect(beginStmts.some((s) => s.sql.includes('INSERT INTO agent_sessions'))).toBe(true)

    const batch1Stmts = batchMock.mock.calls[1]?.[0] as Array<{ sql: string }>
    expect(batch1Stmts.some((s) => s.sql.includes('INSERT OR IGNORE INTO agent_messages'))).toBe(
      true
    )
    expect(batch1Stmts.some((s) => s.sql.includes('INSERT OR IGNORE INTO agent_parts'))).toBe(true)

    const finishStmts = batchMock.mock.calls[3]?.[0] as Array<{ sql: string }>
    expect(finishStmts.some((s) => s.sql.includes('INSERT INTO compression_snapshots'))).toBe(true)
  })

  it('performs surgical incremental diff in SQLite without deleting or re-inserting unchanged historical messages or snapshots', async () => {
    const client = createClient({ url: ':memory:' })
    try {
      await client.execute(`
        CREATE TABLE agent_sessions (
          id TEXT PRIMARY KEY NOT NULL,
          title TEXT NOT NULL DEFAULT '',
          vault_id TEXT NOT NULL,
          assistant_id TEXT,
          is_pinned INTEGER NOT NULL DEFAULT 0,
          system_prompt TEXT,
          mounted_notebook_ids TEXT NOT NULL DEFAULT '',
          instruction_state TEXT,
          provider_id TEXT NOT NULL DEFAULT 'p',
          model_id TEXT NOT NULL DEFAULT 'm',
          total_input_tokens INTEGER NOT NULL DEFAULT 0,
          total_output_tokens INTEGER NOT NULL DEFAULT 0,
          total_cache_read_input_tokens INTEGER NOT NULL DEFAULT 0,
          total_cache_write_input_tokens INTEGER NOT NULL DEFAULT 0,
          total_cost_micros INTEGER NOT NULL DEFAULT 0,
          created_at INTEGER NOT NULL DEFAULT 1,
          updated_at INTEGER NOT NULL DEFAULT 1
        )
      `)
      await client.execute(`
        CREATE TABLE agent_messages (
          id TEXT PRIMARY KEY NOT NULL,
          session_id TEXT NOT NULL,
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
          created_at INTEGER NOT NULL DEFAULT 1
        )
      `)
      await client.execute(`
        CREATE TABLE agent_parts (
          id TEXT PRIMARY KEY NOT NULL,
          message_id TEXT NOT NULL,
          session_id TEXT NOT NULL,
          type TEXT NOT NULL,
          data TEXT,
          created_at INTEGER NOT NULL DEFAULT 1
        )
      `)
      await client.execute(`
        CREATE TABLE compression_snapshots (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          session_id TEXT NOT NULL,
          summary_text TEXT NOT NULL,
          covered_up_to_message_id TEXT NOT NULL,
          tail_start_message_id TEXT,
          message_count INTEGER NOT NULL,
          token_count INTEGER,
          created_at INTEGER NOT NULL DEFAULT 1
        )
      `)

      const db = drizzle(client) as unknown as AppDatabase
      const realSync = new SessionAggregateSync(db)
      const baseSession = {
        id: 's-inc',
        title: '增量同步验证',
        vaultId: 'vlt_inc',
        providerId: 'openai',
        modelId: 'gpt-4o',
        createdAt: 1_700_000_000_000,
        updatedAt: 1_700_000_100_000
      }
      const makeMsg = (idx: number, text: string) => ({
        id: `m-${idx}`,
        sessionId: 's-inc',
        role: idx % 2 === 0 ? 'user' : 'assistant',
        isSummary: false,
        orderIndex: idx,
        createdAt: 1_700_000_000_000 + idx * 1000,
        parts: [
          {
            id: `p-${idx}`,
            messageId: `m-${idx}`,
            sessionId: 's-inc',
            type: 'text',
            data: { text },
            createdAt: 1_700_000_000_000 + idx * 1000
          }
        ]
      })
      const snapshots = [
        {
          coveredUpToMessageId: 'm-1',
          tailStartMessageId: 'm-2',
          summaryText: '阶段摘要',
          messageCount: 2,
          tokenCount: 80,
          createdAt: 1_700_000_010_000
        }
      ]

      // 初次全量写入 m-0..m-3
      await realSync.upsertAggregate({
        session: baseSession,
        messages: [
          makeMsg(0, 'msg-0'),
          makeMsg(1, 'msg-1'),
          makeMsg(2, 'msg-2'),
          makeMsg(3, 'msg-3')
        ],
        snapshots
      })

      const rowidsBefore = await client.execute(
        `SELECT id, rowid FROM agent_parts WHERE session_id = 's-inc' ORDER BY id`
      )
      const rowidMapBefore = new Map(rowidsBefore.rows.map((r) => [String(r.id), Number(r.rowid)]))
      const snapIdBefore = Number(
        (await client.execute(`SELECT id FROM compression_snapshots WHERE session_id = 's-inc'`))
          .rows[0]?.id
      )

      // 第 2 次同步：m-0/m-1 未变；m-2 同长度改 1 字符；m-3 被删；新增 m-4；快照未变
      await realSync.upsertAggregate({
        session: { ...baseSession, updatedAt: 1_700_000_200_000 },
        messages: [
          makeMsg(0, 'msg-0'),
          makeMsg(1, 'msg-1'),
          makeMsg(2, 'msg-X'),
          makeMsg(4, 'msg-4')
        ],
        snapshots
      })

      const rowidsAfter = await client.execute(
        `SELECT id, rowid, data FROM agent_parts WHERE session_id = 's-inc' ORDER BY id`
      )
      const afterById = new Map(
        rowidsAfter.rows.map((r) => [
          String(r.id),
          { rowid: Number(r.rowid), data: String(r.data) }
        ])
      )

      // 未变动消息 p-0、p-1 的物理 rowid 保持原样（未删未插）
      expect(afterById.get('p-0')?.rowid).toBe(rowidMapBefore.get('p-0'))
      expect(afterById.get('p-1')?.rowid).toBe(rowidMapBefore.get('p-1'))
      // 同长度改字的 p-2 已精确更新
      expect(afterById.get('p-2')?.data).toContain('msg-X')
      // 已删的 p-3 不复存在，新增的 p-4 已入库
      expect(afterById.has('p-3')).toBe(false)
      expect(afterById.get('p-4')?.data).toContain('msg-4')
      // 未变动的压缩快照未被删重建（自增主键 id 不变）
      const snapIdAfter = Number(
        (await client.execute(`SELECT id FROM compression_snapshots WHERE session_id = 's-inc'`))
          .rows[0]?.id
      )
      expect(snapIdAfter).toBe(snapIdBefore)
    } finally {
      client.close()
    }
  })

  it('replaceMessageParts on hot tail preserves ColdPrefixEpoch while editing cold zone invalidates shard verification', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'baishou-agg-ep-'))
    const client = createClient({ url: `file:${path.join(tmpDir, 'ep.db')}` })
    try {
      await client.execute(`
        CREATE TABLE agent_sessions (
          id TEXT PRIMARY KEY NOT NULL,
          title TEXT NOT NULL DEFAULT '',
          vault_id TEXT NOT NULL,
          assistant_id TEXT,
          is_pinned INTEGER NOT NULL DEFAULT 0,
          system_prompt TEXT,
          mounted_notebook_ids TEXT NOT NULL DEFAULT '',
          instruction_state TEXT,
          provider_id TEXT NOT NULL DEFAULT 'p',
          model_id TEXT NOT NULL DEFAULT 'm',
          total_input_tokens INTEGER NOT NULL DEFAULT 0,
          total_output_tokens INTEGER NOT NULL DEFAULT 0,
          total_cache_read_input_tokens INTEGER NOT NULL DEFAULT 0,
          total_cache_write_input_tokens INTEGER NOT NULL DEFAULT 0,
          total_cost_micros INTEGER NOT NULL DEFAULT 0,
          created_at INTEGER NOT NULL DEFAULT 1,
          updated_at INTEGER NOT NULL DEFAULT 1
        )
      `)
      await client.execute(`
        CREATE TABLE agent_messages (
          id TEXT PRIMARY KEY NOT NULL,
          session_id TEXT NOT NULL,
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
          created_at INTEGER NOT NULL DEFAULT 1
        )
      `)
      await client.execute(`
        CREATE TABLE agent_parts (
          id TEXT PRIMARY KEY NOT NULL,
          message_id TEXT NOT NULL,
          session_id TEXT NOT NULL,
          type TEXT NOT NULL,
          data TEXT,
          created_at INTEGER NOT NULL DEFAULT 1
        )
      `)

      const db = drizzle(client) as unknown as AppDatabase
      const repo = new SessionRepository(db)
      await repo.upsertSession({
        id: 's-cold-ep',
        title: 'Epoch',
        vaultId: 'vlt_ep',
        providerId: 'openai',
        modelId: 'gpt-4o'
      })
      for (let i = 0; i < 6; i++) {
        await repo.insertMessageWithParts(
          {
            id: `m-${i}`,
            sessionId: 's-cold-ep',
            role: i % 2 === 0 ? 'user' : 'assistant',
            orderIndex: i
          },
          [
            {
              id: `p-${i}`,
              messageId: `m-${i}`,
              sessionId: 's-cold-ep',
              type: 'text',
              data: { text: `v${i}` }
            }
          ]
        )
      }

      const coldShards = [
        {
          part: 1,
          fileName: 's-cold-ep.part-0001.json',
          minOrderIndex: 0,
          maxOrderIndex: 3,
          messageCount: 4,
          firstMessageId: 'm-0',
          lastMessageId: 'm-3',
          md5: 'abc'
        }
      ]

      // 冷启动尚未调用 verify 前，在热尾 (orderIndex=5) 发生流式 replaceMessageParts，不应使冷区失效
      const epoch0 = repo.getColdPrefixEpoch('s-cold-ep')
      await repo.replaceMessageParts(
        'm-5',
        's-cold-ep',
        [
          {
            id: 'p-5-new',
            messageId: 'm-5',
            sessionId: 's-cold-ep',
            type: 'text',
            data: { text: 'streamed' }
          }
        ],
        { orderIndex: 5, providerId: 'openai', modelId: 'gpt-4o' }
      )
      expect(repo.getColdPrefixEpoch('s-cold-ep')).toBe(epoch0)
      expect(await repo.verifyColdShardsAgainstDb('s-cold-ep', coldShards)).toBe(true)

      // 一旦改动冷区消息 (orderIndex=2 <= 3)，立即递增 epoch
      await repo.replaceMessageParts(
        'm-2',
        's-cold-ep',
        [
          {
            id: 'p-2-edit',
            messageId: 'm-2',
            sessionId: 's-cold-ep',
            type: 'text',
            data: { text: 'edited' }
          }
        ],
        { orderIndex: 2, providerId: 'openai', modelId: 'gpt-4o' }
      )
      expect(repo.getColdPrefixEpoch('s-cold-ep')).toBeGreaterThan(epoch0)
    } finally {
      client.close()
      await fs.rm(tmpDir, { recursive: true, force: true }).catch(() => undefined)
    }
  })

  it('热尾外部同步 upsertAggregate 不应误递增 coldPrefixEpoch，仅在冷区改动或缺失冷分片时递增', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'baishou-db-upsert-cold-ep-'))
    const dbPath = path.join(tmpDir, 'test.db')
    const client = createClient({ url: `file:${dbPath}` })
    try {
      await client.execute(`
        CREATE TABLE agent_sessions (
          id TEXT PRIMARY KEY NOT NULL,
          title TEXT,
          vault_id TEXT NOT NULL,
          assistant_id TEXT,
          is_pinned INTEGER NOT NULL DEFAULT 0,
          system_prompt TEXT,
          mounted_notebook_ids TEXT NOT NULL DEFAULT '',
          instruction_state TEXT,
          provider_id TEXT,
          model_id TEXT,
          total_input_tokens INTEGER NOT NULL DEFAULT 0,
          total_output_tokens INTEGER NOT NULL DEFAULT 0,
          total_cache_read_input_tokens INTEGER NOT NULL DEFAULT 0,
          total_cache_write_input_tokens INTEGER NOT NULL DEFAULT 0,
          total_cost_micros INTEGER NOT NULL DEFAULT 0,
          created_at INTEGER NOT NULL DEFAULT 1,
          updated_at INTEGER NOT NULL DEFAULT 1
        )
      `)
      await client.execute(`
        CREATE TABLE agent_messages (
          id TEXT PRIMARY KEY NOT NULL,
          session_id TEXT NOT NULL,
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
          created_at INTEGER NOT NULL DEFAULT 1
        )
      `)
      await client.execute(`
        CREATE TABLE agent_parts (
          id TEXT PRIMARY KEY NOT NULL,
          message_id TEXT NOT NULL,
          session_id TEXT NOT NULL,
          type TEXT NOT NULL,
          data TEXT,
          created_at INTEGER NOT NULL DEFAULT 1
        )
      `)
      await client.execute(`
        CREATE TABLE compression_snapshots (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          session_id TEXT NOT NULL,
          summary_text TEXT NOT NULL,
          covered_up_to_message_id TEXT NOT NULL,
          tail_start_message_id TEXT,
          message_count INTEGER NOT NULL,
          token_count INTEGER,
          created_at INTEGER NOT NULL DEFAULT 1
        )
      `)

      const db = drizzle(client) as unknown as AppDatabase
      const repo = new SessionRepository(db)
      const baseSec = 1_700_000_000
      const buildMsg = (i: number, text = `v${i}`) => ({
        id: `m-${i}`,
        sessionId: 's-upsert-ep',
        role: i % 2 === 0 ? 'user' : 'assistant',
        isSummary: false,
        orderIndex: i,
        createdAt: (baseSec + i) * 1000,
        parts: [
          {
            id: `p-${i}`,
            messageId: `m-${i}`,
            sessionId: 's-upsert-ep',
            type: 'text',
            data: { text },
            createdAt: (baseSec + i) * 1000
          }
        ]
      })

      const coldShards = [
        {
          part: 1,
          fileName: 's-upsert-ep.part-0001.json',
          minOrderIndex: 0,
          maxOrderIndex: 3,
          messageCount: 4,
          firstMessageId: 'm-0',
          lastMessageId: 'm-3',
          md5: 'shard-md5-v1'
        }
      ]
      const baseSession = {
        id: 's-upsert-ep',
        title: 'External Hot Sync',
        vaultId: 'vlt_ep',
        providerId: 'openai',
        modelId: 'gpt-4o',
        createdAt: baseSec * 1000,
        updatedAt: (baseSec + 10) * 1000
      }

      await repo.upsertAggregate({
        session: baseSession,
        messages: [0, 1, 2, 3, 4, 5].map((i) => buildMsg(i)),
        snapshots: []
      })

      const epoch0 = repo.getColdPrefixEpoch('s-upsert-ep')

      // 1) 冷连接首次外部热尾同步（含全部冷区消息但冷区 0 变更，仅新增热尾 m-6）：不应递增 epoch
      await repo.upsertAggregate({
        session: { ...baseSession, updatedAt: (baseSec + 20) * 1000 },
        messages: [0, 1, 2, 3, 4, 5, 6].map((i) => buildMsg(i)),
        coldShards,
        snapshots: []
      })
      expect(repo.getColdPrefixEpoch('s-upsert-ep')).toBe(epoch0)
      expect(await repo.verifyColdShardsAgainstDb('s-upsert-ep', coldShards)).toBe(true)

      // 2) 热连接二次外部热尾同步（命中 preservedCold 截断，仅新增热尾 m-7）：仍不应递增 epoch
      await repo.upsertAggregate({
        session: { ...baseSession, updatedAt: (baseSec + 30) * 1000 },
        messages: [0, 1, 2, 3, 4, 5, 6, 7].map((i) => buildMsg(i)),
        coldShards,
        snapshots: []
      })
      expect(repo.getColdPrefixEpoch('s-upsert-ep')).toBe(epoch0)
      expect(await repo.verifyColdShardsAgainstDb('s-upsert-ep', coldShards)).toBe(true)

      // 3) 外部同步真正改动了冷区消息 m-2（md5 变化）：必须立即递增 epoch 触发全量安全校验
      await repo.upsertAggregate({
        session: { ...baseSession, updatedAt: (baseSec + 40) * 1000 },
        messages: [0, 1, 2, 3, 4, 5, 6, 7].map((i) =>
          buildMsg(i, i === 2 ? 'v2-cold-edited' : `v${i}`)
        ),
        coldShards: [{ ...coldShards[0]!, md5: 'shard-md5-v2' }],
        snapshots: []
      })
      expect(repo.getColdPrefixEpoch('s-upsert-ep')).toBeGreaterThan(epoch0)
    } finally {
      client.close()
      await fs.rm(tmpDir, { recursive: true, force: true }).catch(() => undefined)
    }
  })
})
