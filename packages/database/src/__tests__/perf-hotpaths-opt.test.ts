import * as fs from 'node:fs/promises'
import * as os from 'node:os'
import * as path from 'node:path'
import { createClient, type Client } from '@libsql/client'
import { drizzle } from 'drizzle-orm/libsql'
import fc from 'fast-check'
import { describe, expect, it, vi } from 'vitest'
import { deriveLegacyVaultId, embeddingVectorToBytes } from '@baishou/shared'
import {
  GRAPH_EDGES_CREATE_SQL,
  GRAPH_INDEXES_SQL,
  GRAPH_NODE_ALIASES_CREATE_SQL,
  GRAPH_NODES_CREATE_SQL,
  MEMORY_EMBEDDINGS_CREATE_SQL,
  MEMORY_EMBEDDINGS_INDEX_SQL,
  MEMORY_EMBEDDINGS_VAULT_DIM_SOURCE_INDEX_SQL
} from '../agent-schema-compat'
import { ensureAgentMessagesFtsRowidAligned } from '../agent-fts-migration'
import { FTS_SYNC_TRIGGER_STATEMENTS } from '../schema/fts'
import { GraphRepository } from '../repositories/graph.repository'
import { SqliteHybridSearchRepository } from '../repositories/hybrid-search.repository'
import { createHybridSearchRuntimeState } from '../repositories/hybrid-search.repository.constants'
import { HybridSearchVectorQuery } from '../repositories/hybrid-search.repository.vector-search'
import { MessageRepository } from '../repositories/message.repository'
import { SessionRepository } from '../repositories/session.repository'
import { canUseRawJsonLikePreFilter } from '../repositories/session.repository.sessions-search'
import { ShadowIndexRepository } from '../repositories/shadow-index.repository'
import { ShadowIndexConnectionManager } from '../shadow-index.connection.manager'
import type { AppDatabase } from '../types'
import {
  cosineScoreAgainstUnitQuery4x,
  dotProduct4x,
  insertTopKByDistance,
  normalizeToUnitFloat32
} from '../utils/vector-cosine.util'

async function cleanupTempDir(dirPath: string): Promise<void> {
  // Windows 下 @libsql/client 的 WAL -shm 与 transaction 隐式分离句柄在 close/disconnect 后需待 GC 释放，
  // 直接清理并在遭遇 EBUSY 时静默跳过（与同仓其他 database 单测保持一致）
  await fs.rm(dirPath, { recursive: true, force: true }).catch(() => undefined)
}

function naiveCosine(a: readonly number[], b: readonly number[]): number {
  let dot = 0
  let na = 0
  let nb = 0
  for (let i = 0; i < a.length; i += 1) {
    dot += a[i]! * b[i]!
    na += a[i]! * a[i]!
    nb += b[i]! * b[i]!
  }
  if (na <= 0 || nb <= 0) return 0
  return dot / (Math.sqrt(na) * Math.sqrt(nb))
}

describe('Database performance optimizations correctness & property invariants', () => {
  describe('vector-cosine.util property invariants', () => {
    it('dotProduct4x and cosineScoreAgainstUnitQuery4x match naive cosine across arbitrary dimensions', () => {
      fc.assert(
        fc.property(
          fc.integer({ min: 1, max: 65 }).chain((dim) =>
            fc.tuple(
              fc.constant(dim),
              fc.array(fc.float({ min: -10, max: 10, noNaN: true, noDefaultInfinity: true }), {
                minLength: dim,
                maxLength: dim
              }),
              fc.array(fc.float({ min: -10, max: 10, noNaN: true, noDefaultInfinity: true }), {
                minLength: dim,
                maxLength: dim
              })
            )
          ),
          ([dim, qArr, tArr]) => {
            const qUnit = new Float32Array(dim)
            const tUnit = new Float32Array(dim)
            const qOk = normalizeToUnitFloat32(qArr, qUnit, 0, dim)
            const tOk = normalizeToUnitFloat32(tArr, tUnit, 0, dim)
            const expected = naiveCosine(qArr, tArr)

            const matrixScore = qOk && tOk ? dotProduct4x(qUnit, tUnit, 0, dim) : 0
            const directScore = qOk
              ? cosineScoreAgainstUnitQuery4x(qUnit, new Float32Array(tArr), dim)
              : 0

            expect(Math.abs(matrixScore - expected)).toBeLessThan(1e-4)
            expect(Math.abs(directScore - expected)).toBeLessThan(1e-4)
          }
        ),
        { numRuns: 100 }
      )
    })

    it('insertTopKByDistance matches full sort + slice(0, limit)', () => {
      fc.assert(
        fc.property(
          fc.array(
            fc.record({
              id: fc.string({ minLength: 1, maxLength: 8 }),
              dist: fc.double({ min: 0, max: 2, noNaN: true })
            }),
            { minLength: 0, maxLength: 80 }
          ),
          fc.integer({ min: 1, max: 20 }),
          (items, limit) => {
            const topK: Array<{ id: string; dist: number }> = []
            for (const item of items) {
              insertTopKByDistance(topK, item, limit)
            }
            const expectedDists = [...items]
              .sort((a, b) => a.dist - b.dist)
              .slice(0, limit)
              .map((x) => x.dist)
            expect(topK.map((x) => x.dist)).toEqual(expectedDists)
          }
        ),
        { numRuns: 100 }
      )
    })
  })

  describe('HybridSearchVectorQuery snapshot-stamped matrix cache consistency', () => {
    it('immediately reflects same-connection raw SQL UPDATE and cross-connection writes with zero stale reads', async () => {
      const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'baishou-vec-cons-'))
      const dbPath = path.join(tempDir, 'vec.db')
      const c1 = createClient({ url: `file:${dbPath}` })
      const c2 = createClient({ url: `file:${dbPath}` })
      try {
        await c1.execute('PRAGMA journal_mode = WAL')
        await c1.execute(MEMORY_EMBEDDINGS_CREATE_SQL)
        await c1.execute(MEMORY_EMBEDDINGS_INDEX_SQL)
        await c1.execute(MEMORY_EMBEDDINGS_VAULT_DIM_SOURCE_INDEX_SQL)

        const repo = new SqliteHybridSearchRepository(c1)
        const vaultId = deriveLegacyVaultId('Personal')
        await repo.insertEmbedding({
          id: 'emb-a',
          sourceType: 'diary',
          sourceId: `${vaultId}#1`,
          groupId: 'diary',
          vaultId,
          chunkIndex: 0,
          chunkText: 'entry alpha',
          embedding: [1, 0, 0, 0],
          modelId: 'demo-m'
        })
        await repo.insertEmbedding({
          id: 'emb-b',
          sourceType: 'diary',
          sourceId: `${vaultId}#2`,
          groupId: 'diary',
          vaultId,
          chunkIndex: 0,
          chunkText: 'entry beta',
          embedding: [0, 1, 0, 0],
          modelId: 'demo-m'
        })
        // 含全零向量测试（threshold=0 时应作为 score=0 保留）
        await repo.insertEmbedding({
          id: 'emb-zero',
          sourceType: 'diary',
          sourceId: `${vaultId}#3`,
          groupId: 'diary',
          vaultId,
          chunkIndex: 0,
          chunkText: 'entry zero',
          embedding: [0, 0, 0, 0],
          modelId: 'demo-m'
        })

        // 首次查询预热矩阵缓存
        const first = await repo.queryNativeVector([1, 0, 0, 0], 3, { vaultId, threshold: 0 })
        expect(first.map((r) => r.messageId)).toEqual(['emb-a', 'emb-b', 'emb-zero'])
        expect(first[2]!.score).toBe(0)

        // 同连接绕过 repo 直接执行裸 SQL UPDATE，total_changes() 立即递增使缓存失效
        await c1.execute({
          sql: `UPDATE memory_embeddings SET embedding = ? WHERE embedding_id = 'emb-b'`,
          args: [embeddingVectorToBytes([1, 0, 0, 0])]
        })
        await c1.execute({
          sql: `UPDATE memory_embeddings SET embedding = ? WHERE embedding_id = 'emb-a'`,
          args: [embeddingVectorToBytes([0, 1, 0, 0])]
        })
        const afterSameConn = await repo.queryNativeVector([1, 0, 0, 0], 2, { vaultId })
        expect(afterSameConn[0]!.messageId).toBe('emb-b')
        expect(afterSameConn[0]!.score).toBeCloseTo(1, 5)

        // 另一独立 SQLite 连接写入，PRAGMA data_version 立即递增使缓存失效
        await c2.execute({
          sql: `UPDATE memory_embeddings SET embedding = ? WHERE embedding_id = 'emb-a'`,
          args: [embeddingVectorToBytes([1, 0, 0, 0])]
        })
        await c2.execute({
          sql: `UPDATE memory_embeddings SET embedding = ? WHERE embedding_id = 'emb-b'`,
          args: [embeddingVectorToBytes([0, 0, 1, 0])]
        })
        const afterCrossConn = await repo.queryNativeVector([1, 0, 0, 0], 2, { vaultId })
        expect(afterCrossConn[0]!.messageId).toBe('emb-a')
      } finally {
        c2.close()
        await c1.execute('PRAGMA wal_checkpoint(TRUNCATE)').catch(() => undefined)
        c1.close()
        await cleanupTempDir(tempDir)
      }
    })

    it('caches vectorTopKAvailable=false on no such column: vt.distance so fallback runs once', async () => {
      const execute = vi
        .fn()
        .mockRejectedValueOnce(new Error('SQLITE_ERROR: no such function: vec_distance_cosine'))
        .mockRejectedValueOnce(new Error('SQLITE_ERROR: no such column: vt.distance'))
        .mockResolvedValue({ rows: [] })

      const runtime = createHybridSearchRuntimeState()
      const vectorQuery = new HybridSearchVectorQuery({ execute }, runtime)
      const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
      try {
        await vectorQuery.queryNativeVector([1, 0, 0], 5, { vaultId: 'vlt_demo' })
        expect(runtime.vecDistanceCosineAvailable).toBe(false)
        expect(runtime.vectorTopKAvailable).toBe(false)
        const callsAfterFirst = execute.mock.calls.length
        await vectorQuery.queryNativeVector([1, 0, 0], 5, { vaultId: 'vlt_demo' })
        const secondRoundSqls = execute.mock.calls
          .slice(callsAfterFirst)
          .map((c) => (typeof c[0] === 'string' ? c[0] : (c[0] as { sql: string }).sql))
        expect(secondRoundSqls.some((s) => s.includes('vector_top_k'))).toBe(false)
        expect(secondRoundSqls.some((s) => s.includes('vec_distance_cosine'))).toBe(false)
      } finally {
        warnSpy.mockRestore()
      }
    })
  })

  describe('ShadowIndex covering embed scan, libsql batch upsert & CROSS JOIN FTS search', () => {
    it('matches full scan on listForEmbedDetection, handles duplicate paths in batchUpsert, and searches Chinese via CROSS JOIN', async () => {
      const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'baishou-shadow-opt-'))
      const manager = new ShadowIndexConnectionManager()
      try {
        await manager.connect(tempDir)
        const shadowClient = (manager.getDb() as any).$client
        const syncPragma = await shadowClient.execute('PRAGMA synchronous')
        expect(Number(syncPragma.rows[0]?.synchronous)).toBe(1)
        const vaultId = deriveLegacyVaultId('Personal')
        const repo = new ShadowIndexRepository(manager.getDb(), vaultId)

        // 包含同批重复路径（验证回退逐条事务）与 Archives 跳过目录
        const dupIds = await repo.batchUpsert([
          {
            date: '2026-06-01T09:00:00.000Z',
            createdAt: '2026-06-01T09:00:00.000Z',
            updatedAt: '2026-06-01T09:00:00.000Z',
            contentHash: 'h1',
            isFavorite: false,
            hasMedia: false,
            rawContent: '第一版河畔露营记录',
            tags: 'hiking',
            filePath: 'Journals/2026/06/2026-06-01.md'
          },
          {
            date: '2026-06-01T09:00:00.000Z',
            createdAt: '2026-06-01T09:00:00.000Z',
            updatedAt: '2026-06-01T10:00:00.000Z',
            contentHash: 'h2',
            isFavorite: true,
            hasMedia: false,
            rawContent: '第二版河畔露营计划与星光观测',
            tags: 'hiking,stars',
            filePath: 'Journals/2026/06/2026-06-01.md'
          }
        ])
        expect(dupIds[0]).toBe(dupIds[1])

        // 常规互异批次（走 libsql batch 快路径）
        const ids = await repo.batchUpsert([
          {
            date: '2026-06-02T09:00:00.000Z',
            createdAt: '2026-06-02T09:00:00.000Z',
            updatedAt: '2026-06-02T09:00:00.000Z',
            contentHash: 'h3',
            isFavorite: false,
            hasMedia: false,
            rawContent: '普通读书笔记',
            tags: 'reading',
            filePath: 'Journals/2026/06/2026-06-02.md'
          },
          {
            date: '2026-06-03T09:00:00.000Z',
            createdAt: '2026-06-03T09:00:00.000Z',
            updatedAt: '2026-06-03T09:00:00.000Z',
            contentHash: 'h4',
            isFavorite: false,
            hasMedia: false,
            rawContent: '应被忽略的归档总结',
            tags: 'summary',
            filePath: 'Journals/Archives/2026-06.md'
          }
        ])
        expect(ids).toHaveLength(2)

        // 将第 2 条置为未回填 embed_content_hash
        await manager.getClient().execute({
          sql: `UPDATE journals_index SET embed_content_hash = NULL WHERE id = ?`,
          args: [ids[0]!]
        })

        const slim = await repo.listForEmbedDetection({ omitRawContentWhenHashed: true })
        const full = await repo.listForEmbedDetection({ omitRawContentWhenHashed: false })
        expect(slim).toHaveLength(2) // Archives 已排除
        expect(full).toHaveLength(2)
        expect(slim[0]!.rawContent).toBe('')
        expect(slim[0]!.embedContentHash).toBeTruthy()
        expect(slim[1]!.rawContent).toBe('普通读书笔记')
        expect(slim[1]!.embedContentHash).toBeNull()

        // 验证 CROSS JOIN FTS5 搜索 + 无重复 rowid
        const hits = await repo.searchFTS('河畔露营计划', 10, 0)
        expect(hits).toHaveLength(1)
        expect(hits[0]!.rowid).toBe(dupIds[0])
      } finally {
        manager.disconnect()
        await cleanupTempDir(tempDir)
      }
    })
  })

  describe('Graph UNION edge queries & GraphEmbedOps snapshot cache', () => {
    it('deduplicates self-loops, isolates vaults, respects approvedOnly, and refreshes node vector cache on raw update', async () => {
      const client: Client = createClient({ url: ':memory:' })
      try {
        await client.execute(GRAPH_NODES_CREATE_SQL)
        await client.execute(GRAPH_NODE_ALIASES_CREATE_SQL)
        await client.execute(GRAPH_EDGES_CREATE_SQL)
        for (const s of GRAPH_INDEXES_SQL) await client.execute(s)

        const db = drizzle(client) as unknown as AppDatabase
        const repo = new GraphRepository(db)
        const v1 = deriveLegacyVaultId('Personal')
        const v2 = deriveLegacyVaultId('Work')

        await repo.upsertNode({
          id: 'n-alice',
          forceId: true,
          vaultId: v1,
          nodeType: 'person',
          name: 'Alice',
          embedding: [1, 0, 0, 0],
          modelId: 'demo-m',
          shardMonth: '2026-06'
        })
        await repo.upsertNode({
          id: 'n-bob',
          forceId: true,
          vaultId: v1,
          nodeType: 'person',
          name: 'Bob',
          embedding: [0, 1, 0, 0],
          modelId: 'demo-m',
          shardMonth: '2026-06'
        })
        // 自环边 + 双向边 + 历史失效边 + pending 边 + 其他 vault 边
        await repo.upsertEdge({
          id: 'e-self',
          vaultId: v1,
          fromId: 'n-alice',
          toId: 'n-alice',
          edgeType: 'relates_to',
          shardMonth: '2026-06',
          isCurrent: true,
          validFrom: 1_700_000_000_000,
          reviewStatus: 'approved'
        })
        await repo.upsertEdge({
          id: 'e-ab',
          vaultId: v1,
          fromId: 'n-alice',
          toId: 'n-bob',
          edgeType: 'relates_to',
          shardMonth: '2026-06',
          isCurrent: true,
          validFrom: 1_700_001_000_000,
          reviewStatus: 'approved'
        })
        await repo.upsertEdge({
          id: 'e-pending',
          vaultId: v1,
          fromId: 'n-bob',
          toId: 'n-alice',
          edgeType: 'relates_to',
          shardMonth: '2026-06',
          isCurrent: true,
          validFrom: 1_700_002_000_000,
          reviewStatus: 'pending'
        })
        await repo.upsertEdge({
          id: 'e-other-vault',
          vaultId: v2,
          fromId: 'n-alice',
          toId: 'n-bob',
          edgeType: 'relates_to',
          shardMonth: '2026-06',
          isCurrent: true,
          reviewStatus: 'approved'
        })

        const touching = await repo.listEdgesTouching(v1, 'n-alice')
        expect(touching.map((e) => e.id).sort()).toEqual(['e-ab', 'e-pending', 'e-self'])

        const timeline = await repo.listEntityTimeline(v1, 'n-alice', {
          approvedOnly: true,
          limit: 10
        })
        expect(timeline.edges.map((e) => e.id)).toEqual(['e-self', 'e-ab'])

        // 向量缓存热读 + 底层 UPDATE 实时失效
        const vecFirst = await repo.searchNodesByVector(v1, [1, 0, 0, 0], 1)
        expect(vecFirst[0]!.id).toBe('n-alice')

        await client.execute({
          sql: `UPDATE graph_nodes SET embedding = ? WHERE id = 'n-bob'`,
          args: [embeddingVectorToBytes([1, 0, 0, 0])]
        })
        await client.execute({
          sql: `UPDATE graph_nodes SET embedding = ? WHERE id = 'n-alice'`,
          args: [embeddingVectorToBytes([0, 0, 1, 0])]
        })
        const vecAfter = await repo.searchNodesByVector(v1, [1, 0, 0, 0], 1)
        expect(vecAfter[0]!.id).toBe('n-bob')
      } finally {
        client.close()
      }
    })
  })

  describe('Session & Message raw JSON pre-filter equivalence (including \\uXXXX escapes & special chars)', () => {
    it('canUseRawJsonLikePreFilter rejects quotes, backslashes and control chars', () => {
      expect(canUseRawJsonLikePreFilter('河畔露营')).toBe(true)
      expect(canUseRawJsonLikePreFilter('hello%world_1')).toBe(true)
      expect(canUseRawJsonLikePreFilter('say "hi"')).toBe(false)
      expect(canUseRawJsonLikePreFilter('a\\b')).toBe(false)
      expect(canUseRawJsonLikePreFilter('line1\nline2')).toBe(false)
      expect(canUseRawJsonLikePreFilter('')).toBe(false)
    })

    it('matches Unicode-escaped JSON text, quotes, Chinese substrings, and excludes isReasoning=true', async () => {
      const client = createClient({ url: ':memory:' })
      try {
        const ddl = [
          `CREATE TABLE system_settings (key TEXT PRIMARY KEY, value TEXT NOT NULL, updated_at INTEGER NOT NULL)`,
          `CREATE TABLE agent_sessions (id TEXT PRIMARY KEY NOT NULL, title TEXT NOT NULL DEFAULT '', vault_id TEXT NOT NULL, assistant_id TEXT, is_pinned INTEGER NOT NULL DEFAULT 0, system_prompt TEXT, mounted_notebook_ids TEXT NOT NULL DEFAULT '', instruction_state TEXT, provider_id TEXT NOT NULL DEFAULT 'p', model_id TEXT NOT NULL DEFAULT 'm', total_input_tokens INTEGER NOT NULL DEFAULT 0, total_output_tokens INTEGER NOT NULL DEFAULT 0, total_cache_read_input_tokens INTEGER NOT NULL DEFAULT 0, total_cache_write_input_tokens INTEGER NOT NULL DEFAULT 0, total_cost_micros INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL DEFAULT 1, updated_at INTEGER NOT NULL DEFAULT 1)`,
          `CREATE TABLE agent_messages (id TEXT PRIMARY KEY NOT NULL, session_id TEXT NOT NULL, role TEXT NOT NULL, is_summary INTEGER NOT NULL DEFAULT 0, ask_id TEXT, provider_id TEXT, model_id TEXT, order_index INTEGER NOT NULL, input_tokens INTEGER, output_tokens INTEGER, cache_read_input_tokens INTEGER, cache_write_input_tokens INTEGER, cost_micros INTEGER, created_at INTEGER NOT NULL DEFAULT 1)`,
          `CREATE TABLE agent_parts (id TEXT PRIMARY KEY NOT NULL, message_id TEXT NOT NULL, session_id TEXT NOT NULL, type TEXT NOT NULL, data TEXT, created_at INTEGER NOT NULL DEFAULT 1)`,
          `CREATE TABLE compression_snapshots (id INTEGER PRIMARY KEY AUTOINCREMENT, session_id TEXT NOT NULL, summary_text TEXT NOT NULL, covered_up_to_message_id TEXT NOT NULL, tail_start_message_id TEXT, message_count INTEGER NOT NULL, token_count INTEGER, created_at INTEGER NOT NULL DEFAULT 1)`,
          `CREATE VIRTUAL TABLE agent_messages_fts USING fts5(part_id UNINDEXED, message_id UNINDEXED, session_id UNINDEXED, content, tokenize='unicode61')`
        ]
        for (const s of [...ddl, ...FTS_SYNC_TRIGGER_STATEMENTS]) await client.execute(s)
        await ensureAgentMessagesFtsRowidAligned(async (sqlText, args) => {
          const res = await client.execute({ sql: sqlText, args: (args ?? []) as never })
          return { rows: res.rows as unknown as Record<string, unknown>[] }
        })

        const db = drizzle(client) as unknown as AppDatabase
        const sessionRepo = new SessionRepository(db)
        const messageRepo = new MessageRepository(db)
        const vaultId = deriveLegacyVaultId('Personal')

        // 手工写入含 \uXXXX Unicode 转义、引号字符与 isReasoning=true 的边界数据
        await client.execute({
          sql: `INSERT INTO agent_sessions (id, title, vault_id, assistant_id, created_at, updated_at) VALUES (?, ?, ?, 'latte', 100, 100)`,
          args: ['s-unicode', 'Unicode Escaped Session', vaultId]
        })
        await client.execute({
          sql: `INSERT INTO agent_messages (id, session_id, role, order_index, created_at) VALUES ('m-u1', 's-unicode', 'user', 0, 100)`
        })
        // \u661f\u5149 = "星光"
        await client.execute({
          sql: `INSERT INTO agent_parts (id, message_id, session_id, type, data, created_at) VALUES ('p-u1', 'm-u1', 's-unicode', 'text', '{"text":"\\u661f\\u5149营地 \\"Alpha\\"","isReasoning":false}', 100)`
        })

        await client.execute({
          sql: `INSERT INTO agent_sessions (id, title, vault_id, assistant_id, created_at, updated_at) VALUES (?, ?, ?, 'latte', 100, 100)`,
          args: ['s-reason', 'Reasoning Only Session', vaultId]
        })
        await client.execute({
          sql: `INSERT INTO agent_messages (id, session_id, role, order_index, created_at) VALUES ('m-r1', 's-reason', 'assistant', 0, 100)`
        })
        await client.execute({
          sql: `INSERT INTO agent_parts (id, message_id, session_id, type, data, created_at) VALUES ('p-r1', 'm-r1', 's-reason', 'text', '{"text":"星光营地 思考过程","isReasoning":true}', 100)`
        })

        const hitsUnicode = await sessionRepo.findAllSessions(10, 0, 'latte', '星光营地', vaultId)
        expect(hitsUnicode.map((s) => s.id)).toEqual(['s-unicode'])
        expect(hitsUnicode[0]!.snippet).toContain('星光营地')

        const hitsQuoted = await sessionRepo.findAllSessions(10, 0, 'latte', '"Alpha"', vaultId)
        expect(hitsQuoted.map((s) => s.id)).toEqual(['s-unicode'])

        const msgHits = await messageRepo.searchMessagesByKeyword('星光营地', 10, vaultId)
        expect(msgHits.map((m) => m.messageId)).toEqual(['m-u1'])

        const syncMeta = await sessionRepo.listSessionSyncMetadata()
        expect(syncMeta.map((s) => s.id).sort()).toEqual(['s-reason', 's-unicode'])

        // 验证 libsql batch 快路径：插入/删除消息原子一致、FTS5 同步，且不销毁连接重置 synchronous=NORMAL
        await client.execute('PRAGMA journal_mode = WAL')
        await client.execute('PRAGMA synchronous = NORMAL')
        await sessionRepo.insertMessageWithParts(
          {
            id: 'm-batch-1',
            sessionId: 's-unicode',
            role: 'assistant',
            orderIndex: 1,
            createdAt: new Date('2026-06-01T10:00:00.000Z')
          },
          [
            {
              id: 'p-batch-1',
              messageId: 'm-batch-1',
              sessionId: 's-unicode',
              type: 'text',
              data: { text: 'libsqlbatchtoken 原子写入校验', isReasoning: false }
            }
          ]
        )
        const afterInsert = await client.execute({
          sql: `SELECT part_id FROM agent_messages_fts WHERE agent_messages_fts MATCH ?`,
          args: ['libsqlbatchtoken']
        })
        expect(afterInsert.rows).toHaveLength(1)
        await sessionRepo.deleteMessage('s-unicode', 'm-batch-1')
        const afterDelete = await client.execute({
          sql: `SELECT part_id FROM agent_messages_fts WHERE agent_messages_fts MATCH ?`,
          args: ['libsqlbatchtoken']
        })
        expect(afterDelete.rows).toHaveLength(0)
        const syncAfterBatch = await client.execute('PRAGMA synchronous')
        expect(Number(syncAfterBatch.rows[0]?.synchronous)).toBe(1)
      } finally {
        client.close()
      }
    })
  })
})
