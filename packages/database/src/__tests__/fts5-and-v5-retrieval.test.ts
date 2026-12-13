import * as fs from 'node:fs/promises'
import * as os from 'node:os'
import * as path from 'node:path'
import { createClient, type Client } from '@libsql/client'
import { drizzle } from 'drizzle-orm/libsql'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { deriveLegacyVaultId, SummaryType } from '@baishou/shared'
import { buildSafeFts5MatchExpr, cleanSegmentedSnippet, segmentCJK } from '../utils/fts5-query.util'
import { SqliteHybridSearchRepository } from '../repositories/hybrid-search.repository'
import { HybridSearchVectorQuery } from '../repositories/hybrid-search.repository.vector-search'
import { createHybridSearchRuntimeState } from '../repositories/hybrid-search.repository.constants'
import { SummaryRepositoryImpl } from '../repositories/summary.repository.impl'
import { SessionRepository } from '../repositories/session.repository'
import { MigrationService } from '../migration.service'
import { EMBEDDED_AGENT_MIGRATIONS } from '../embedded-agent-migrations'
import { ensureV5FtsAndMsTimestamps, EPOCH_SECONDS_THRESHOLD } from '../v5-fts-ms-migration'
import { ensureVectorCacheVersionTriggers } from '../utils/vector-cosine.util'
import { executeRawSql } from '../raw-sql.executor'
import { createSqlExecutor } from '../sql-executor.factory'
import type { AppDatabase } from '../types'

describe('Safe FTS5 query builder, v5 summaries/memories FTS, ms timestamps & hot-tail writes', () => {
  let tempDir: string
  let client: Client
  let db: AppDatabase

  beforeEach(async () => {
    tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'baishou-v5-fts-'))
    const dbPath = path.join(tempDir, 'agent.db')
    client = createClient({ url: `file:${dbPath}` })
    db = drizzle(client) as unknown as AppDatabase
  })

  afterEach(async () => {
    client.close()
    void fs.rm(tempDir, { recursive: true, force: true }).catch(() => {})
  })

  it('buildSafeFts5MatchExpr safely handles CJK/Kana/Hangul, reserved words, dates, versions, and identifiers', () => {
    expect(segmentCJK('日本語カタカナ한국어中文')).toContain('日 本 語')
    expect(segmentCJK('日本語カタカナ한국어中文')).toContain('カ タ カ ナ')
    expect(segmentCJK('日本語カタカナ한국어中文')).toContain('한 국 어')

    // Reserved words OR/AND/NOT/NEAR must be quoted instead of broken FTS syntax
    expect(buildSafeFts5MatchExpr('TODO OR DONE', 'AND')).toBe('"TODO"* "OR"* "DONE"*')
    expect(buildSafeFts5MatchExpr("I'M NOT OK", 'OR')).toBe('"I\'M" OR "NOT"* OR "OK"*')
    // Compound tokens with hyphens/dots/underscores use phrase matching (no broken trailing *)
    expect(buildSafeFts5MatchExpr('2026-11-28 v2.0.0 foo_bar', 'AND')).toBe(
      '"2026-11-28" "v2.0.0" "foo_bar"'
    )
    expect(cleanSegmentedSnippet('今 天 天 气 真 好，v2.0.0 发布')).toBe(
      '今天天气真好，v2.0.0 发布'
    )
  })

  it('v5 migration upgrades legacy second timestamps to ms, builds index, and backfills summaries_fts & memories_fts', async () => {
    const vaultId = deriveLegacyVaultId('Personal')
    await client.execute(`
      CREATE TABLE memory_embeddings (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        embedding_id TEXT NOT NULL UNIQUE,
        source_type TEXT NOT NULL,
        source_id TEXT NOT NULL,
        group_id TEXT NOT NULL,
        vault_id TEXT,
        chunk_index INTEGER NOT NULL DEFAULT 0,
        chunk_text TEXT NOT NULL,
        metadata_json TEXT NOT NULL DEFAULT '{}',
        embedding BLOB NOT NULL,
        dimension INTEGER NOT NULL,
        model_id TEXT NOT NULL DEFAULT '',
        created_at INTEGER NOT NULL,
        source_created_at INTEGER
      )
    `)
    await client.execute(`
      CREATE TABLE summaries (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        vault_id TEXT NOT NULL,
        type TEXT NOT NULL,
        start_date INTEGER NOT NULL,
        end_date INTEGER NOT NULL,
        content TEXT NOT NULL,
        source_ids TEXT,
        generated_at INTEGER NOT NULL DEFAULT 0,
        updated_at INTEGER
      )
    `)

    const legacySec = Math.floor(Date.parse('2026-05-10T00:00:00Z') / 1000)
    const vecBytes = new Uint8Array(new Float32Array([1, 0, 0]).buffer)
    await client.execute({
      sql: `INSERT INTO memory_embeddings
            (embedding_id, source_type, source_id, group_id, vault_id, chunk_index, chunk_text, embedding, dimension, model_id, created_at, source_created_at)
            VALUES ('emb-mem-1', 'memory', 'mem-1', 'memory', ?, 0, '喜欢危地马拉手冲咖啡', ?, 3, 'm1', ?, ?)`,
      args: [vaultId, vecBytes, legacySec, legacySec]
    })
    await client.execute({
      sql: `INSERT INTO summaries (vault_id, type, start_date, end_date, content)
            VALUES (?, 'weekly', ?, ?, '本周完成了检索引擎架构重构与里程碑验收')`,
      args: [vaultId, legacySec, legacySec + 6 * 86400]
    })

    const exec = (stmt: string, args: unknown[] = []) => executeRawSql(client, stmt, args)
    await ensureV5FtsAndMsTimestamps(exec)
    // Idempotent second run
    await ensureV5FtsAndMsTimestamps(exec)

    const tsRows = await client.execute(
      `SELECT created_at, source_created_at FROM memory_embeddings WHERE embedding_id = 'emb-mem-1'`
    )
    expect(Number(tsRows.rows[0]?.created_at)).toBe(legacySec * 1000)
    expect(Number(tsRows.rows[0]?.source_created_at)).toBe(legacySec * 1000)
    expect(Number(tsRows.rows[0]?.source_created_at)).toBeGreaterThanOrEqual(
      EPOCH_SECONDS_THRESHOLD
    )

    const idxRows = await client.execute(
      `SELECT name FROM sqlite_master WHERE type='index' AND name='memory_embeddings_vault_created_at'`
    )
    expect(idxRows.rows).toHaveLength(1)

    const summaryRepo = new SummaryRepositoryImpl(db, () => vaultId)
    const summaryHits = await summaryRepo.searchFTS('检索引擎 验收', { vaultId })
    expect(summaryHits).toHaveLength(1)
    expect(summaryHits[0]!.content).toContain('检索引擎架构重构')

    // Offline memory via upsertMemoryFts (no embedding row) + unified queryFTS across memories_fts & summaries_fts
    const hybridRepo = new SqliteHybridSearchRepository(client)
    await hybridRepo.upsertMemoryFts({
      id: 'mem-offline-1',
      vaultId,
      sourceType: 'memory',
      text: '计划秋季去京都徒步摄影',
      createdAt: Date.parse('2026-06-01T00:00:00Z')
    })

    const offlineHits = await hybridRepo.queryFTS('京都 摄影', 5, { vaultId })
    expect(
      offlineHits.some((h) => h.sourceId === 'mem-offline-1' && h.sourceType === 'memory')
    ).toBe(true)

    const summaryUnifiedHits = await hybridRepo.queryFTS('里程碑验收', 5, {
      vaultId,
      sourceTypes: ['summary']
    })
    expect(summaryUnifiedHits).toHaveLength(1)
    expect(summaryUnifiedHits[0]!.sourceType).toBe('summary')

    // SummaryRepo upsert/update/delete keeps summaries_fts synchronized
    const created = await summaryRepo.save({
      vaultId,
      type: SummaryType.monthly,
      startDate: new Date('2026-07-01T00:00:00Z'),
      endDate: new Date('2026-07-31T00:00:00Z'),
      content: '七月完成了双端性能压测'
    })
    expect((await summaryRepo.searchFTS('性能压测', { vaultId })).map((s) => s.id)).toContain(
      created.id
    )
    await summaryRepo.delete(created.id!)
    expect(await summaryRepo.searchFTS('性能压测', { vaultId })).toHaveLength(0)
  })

  it('table-level vector cache triggers keep cache warm during unrelated chat writes and stream >maxCachedRows safely', async () => {
    const vaultId = deriveLegacyVaultId('Personal')
    await client.execute(`
      CREATE TABLE memory_embeddings (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        embedding_id TEXT NOT NULL UNIQUE,
        source_type TEXT NOT NULL,
        source_id TEXT NOT NULL,
        group_id TEXT NOT NULL,
        vault_id TEXT,
        chunk_index INTEGER NOT NULL DEFAULT 0,
        chunk_text TEXT NOT NULL,
        metadata_json TEXT NOT NULL DEFAULT '{}',
        embedding BLOB NOT NULL,
        dimension INTEGER NOT NULL,
        model_id TEXT NOT NULL DEFAULT '',
        created_at INTEGER NOT NULL,
        source_created_at INTEGER
      )
    `)
    await client.execute(
      `CREATE TABLE chat_noise (id INTEGER PRIMARY KEY AUTOINCREMENT, body TEXT)`
    )
    await ensureVectorCacheVersionTriggers(
      async (q) => Array.from((await client.execute(q)).rows) as Array<Record<string, unknown>>,
      async (q) => {
        await client.execute(q)
      },
      'memory_embeddings'
    )

    const repo = new SqliteHybridSearchRepository(client)
    for (let i = 0; i < 6; i += 1) {
      await repo.insertEmbedding({
        id: `e-${i}`,
        sourceType: i % 2 === 0 ? 'diary' : 'memory',
        sourceId: `src-${i}`,
        groupId: i % 2 === 0 ? 'diary' : 'memory',
        vaultId,
        chunkIndex: 0,
        chunkText: `chunk ${i}`,
        embedding: i === 3 ? [1, 0, 0] : [0, 1, 0],
        modelId: i < 4 ? 'model-a' : 'model-b'
      })
    }

    // Track matrix rebuilds via wrapped executor
    const baseExec = createSqlExecutor(client)
    let matrixSelects = 0
    const spyExec = {
      execute: async (q: Parameters<typeof baseExec.execute>[0]) => {
        const sqlText = typeof q === 'string' ? q : q.sql
        if (sqlText.includes('COALESCE(source_created_at, created_at) AS sortMs')) {
          matrixSelects += 1
        }
        return baseExec.execute(q)
      }
    }
    const vq = new HybridSearchVectorQuery(spyExec, createHybridSearchRuntimeState(), {
      maxCachedRows: 100
    })

    const r1 = await vq.queryNativeVector([1, 0, 0], 5, {
      vaultId,
      sourceTypes: ['memory'],
      modelId: 'model-a'
    })
    expect(r1[0]?.messageId).toBe('e-3')
    expect(matrixSelects).toBe(1)

    // Unrelated chat writes must NOT invalidate memory_embeddings matrix cache
    for (let j = 0; j < 10; j += 1) {
      await client.execute({ sql: `INSERT INTO chat_noise (body) VALUES (?)`, args: [`msg-${j}`] })
    }
    const r2 = await vq.queryNativeVector([1, 0, 0], 5, {
      vaultId,
      sourceTypes: ['memory'],
      modelId: 'model-a'
    })
    expect(r2[0]?.messageId).toBe('e-3')
    expect(matrixSelects).toBe(1)

    // Exceeding maxCachedRows skips matrix build and streams Top-K by rowid cursor
    const streamVq = new HybridSearchVectorQuery(baseExec, createHybridSearchRuntimeState(), {
      maxCachedRows: 3,
      streamBatchSize: 2
    })
    const streamed = await streamVq.queryNativeVector([1, 0, 0], 2, {
      vaultId,
      modelId: 'model-a'
    })
    expect(streamed[0]?.messageId).toBe('e-3')
  })

  it('SessionRepository.upsertAggregate performs hot-tail incremental write without touching unchanged cold prefix', async () => {
    const migrationService = new MigrationService(db, client, '', EMBEDDED_AGENT_MIGRATIONS)
    await migrationService.runMigrations()

    const repo = new SessionRepository(db)
    const baseTime = Date.parse('2026-08-01T10:00:00Z')
    const makeMsg = (idx: number, text: string) => ({
      id: `m-${idx}`,
      sessionId: 's-hot',
      role: idx % 2 === 0 ? 'user' : 'assistant',
      isSummary: false,
      orderIndex: idx,
      createdAt: baseTime + idx * 1000,
      parts: [
        {
          id: `p-${idx}`,
          messageId: `m-${idx}`,
          sessionId: 's-hot',
          type: 'text',
          data: { text },
          createdAt: baseTime + idx * 1000
        }
      ]
    })

    const coldShards = [
      {
        part: 1,
        fileName: 's-hot.part-0001.json',
        minOrderIndex: 0,
        maxOrderIndex: 1,
        messageCount: 2,
        firstMessageId: 'm-0',
        lastMessageId: 'm-1'
      }
    ]
    const initialMessages = [
      makeMsg(0, '冷分片第一条消息'),
      makeMsg(1, '冷分片第二条消息'),
      makeMsg(2, '热尾旧消息')
    ]
    await repo.upsertAggregate({
      session: {
        id: 's-hot',
        vaultId: deriveLegacyVaultId('Personal'),
        title: 'HotTail',
        providerId: 'p',
        modelId: 'm',
        createdAt: baseTime,
        updatedAt: baseTime + 5000
      },
      coldShards,
      messages: initialMessages
    })

    const coldRowidBefore = Number(
      (await client.execute(`SELECT rowid FROM agent_parts WHERE id = 'p-0'`)).rows[0]?.rowid
    )

    // Append new tail message while cold shards m-0..m-1 remain unchanged
    await repo.upsertAggregate({
      session: {
        id: 's-hot',
        vaultId: deriveLegacyVaultId('Personal'),
        title: 'HotTail Updated',
        providerId: 'p',
        modelId: 'm',
        createdAt: baseTime,
        updatedAt: baseTime + 10_000
      },
      coldShards,
      messages: [...initialMessages, makeMsg(3, '新增热尾中文检索词')]
    })

    const coldRowidAfter = Number(
      (await client.execute(`SELECT rowid FROM agent_parts WHERE id = 'p-0'`)).rows[0]?.rowid
    )
    // Cold prefix rowid untouched -> proves hot-tail incremental path avoided deleting/reinserting cold prefix
    expect(coldRowidAfter).toBe(coldRowidBefore)

    const ftsHit = await client.execute({
      sql: `SELECT part_id FROM agent_messages_fts WHERE agent_messages_fts MATCH ?`,
      args: [buildSafeFts5MatchExpr('新增热尾', 'AND')!]
    })
    expect(ftsHit.rows.map((r) => r.part_id)).toEqual(['p-3'])
  })
})
