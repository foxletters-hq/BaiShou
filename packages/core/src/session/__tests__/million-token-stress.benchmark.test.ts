import * as fs from 'node:fs/promises'
import { createRequire } from 'node:module'
import * as os from 'node:os'
import * as path from 'node:path'
import { performance } from 'node:perf_hooks'
import { drizzle } from 'drizzle-orm/libsql'
import { describe, expect, it, vi } from 'vitest'
import { SessionRepository } from '@baishou/database'
import { deriveLegacyVaultId } from '@baishou/shared'
import { NodeFileSystem } from '../../fs/node-file-system'
import type { IStoragePathService } from '../../vault/storage-path.types'
import { SessionDiskPersistenceService } from '../session-disk-persistence.service'
import { SessionFileService } from '../session-file.service'

const dbRequire = createRequire(new URL('../../../../database/package.json', import.meta.url))
const { createClient } = dbRequire('@libsql/client') as {
  createClient: (config: { url: string }) => {
    execute: (
      stmt: string | { sql: string; args?: unknown[] }
    ) => Promise<{ rows: Array<Record<string, unknown>> }>
    batch: (stmts: Array<{ sql: string; args?: unknown[] }>) => Promise<unknown>
    close: () => void
  }
}

const VAULT_NAME = 'Personal'
const VAULT_ID = deriveLegacyVaultId(VAULT_NAME)

async function createFullProdSchemaWithFts(client: ReturnType<typeof createClient>): Promise<void> {
  await client.execute(`
    CREATE TABLE agent_sessions (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL DEFAULT '1.3M Stress',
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
  await client.execute(`
    CREATE VIRTUAL TABLE agent_messages_fts USING fts5(
      part_id UNINDEXED,
      message_id UNINDEXED,
      session_id UNINDEXED,
      content,
      tokenize='unicode61'
    )
  `)
  await client.execute(`
    CREATE TRIGGER IF NOT EXISTS agent_parts_fts_delete
    AFTER DELETE ON agent_parts
    WHEN OLD.type IN ('text', 'attachment')
    BEGIN
      DELETE FROM agent_messages_fts WHERE rowid = OLD.rowid;
    END
  `)
}

function makePathProvider(tmpRoot: string): IStoragePathService {
  const vaultDir = path.join(tmpRoot, VAULT_NAME)
  return {
    getStorageRoot: async () => tmpRoot,
    getActiveVaultPath: async () => vaultDir,
    getVaultDirectory: async (name: string) => path.join(tmpRoot, name),
    getJournalsBaseDirectory: async () => path.join(vaultDir, 'Journals'),
    getSummariesBaseDirectory: async () => path.join(vaultDir, 'Summaries'),
    getSessionsBaseDirectory: async () => path.join(vaultDir, 'Sessions'),
    getAssistantsBaseDirectory: async () => path.join(vaultDir, 'Assistants'),
    getSettingsBaseDirectory: async () => path.join(vaultDir, '.baishou', 'settings'),
    getAttachmentsBaseDirectory: async () => path.join(vaultDir, 'Attachments')
  } as unknown as IStoragePathService
}

/**
 * Generates a real 1.3M+ Token (~4.5MB+ UTF-8 bytes) mega session:
 * - 3,600 messages -> spans 8 production 400-message cold shards (0..3199) + 400 hot tail (3200..3599)
 * - 16 giant 64KB tool outputs + multimodal image parts + multi-round compression snapshots
 */
function build1300KTokenSession(sessionId: string) {
  const TOTAL_MSGS = 3_600
  const baseTs = 1_700_000_000_000
  // ~440 CJK chars + ASCII (~1.2KB UTF-8 per message -> 3600 msgs ≈ 4.3MB + 1MB tools ≈ 5.3MB total!)
  const prose =
    '这是白守百万级真实上下文压力测试样本，涵盖跨分片持久化、增量差异比对、压缩快照锚点与多模态附件链路验证。'.repeat(
      8
    )
  const giantTool64KB =
    '{"items":[' +
    Array.from(
      { length: 820 },
      (_, k) => `{"idx":${k},"payload":"${'工具大块文本数据'.repeat(4)}_${k}"}`
    ).join(',') +
    ']}'

  const messages: Array<Record<string, unknown>> = []
  let totalUtf8Bytes = 0
  let approxTokens = 0

  for (let i = 0; i < TOTAL_MSGS; i++) {
    const id = `m-${i}`
    const role = i % 2 === 0 ? 'user' : 'assistant'
    const text = `[第${i}条] ${prose} token_probe_${i} 🌸`
    totalUtf8Bytes += Buffer.byteLength(text, 'utf8')
    approxTokens += Math.ceil(text.length * 0.65)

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

    if (role === 'assistant' && i % 225 === 1) {
      totalUtf8Bytes += Buffer.byteLength(giantTool64KB, 'utf8')
      approxTokens += Math.ceil(giantTool64KB.length * 0.55)
      parts.push({
        id: `p-${i}-tool`,
        messageId: id,
        sessionId,
        type: 'tool',
        data: {
          name: 'read_large_document',
          arguments: { docId: `doc-${i}` },
          result: giantTool64KB
        },
        createdAt: baseTs + i * 1000 + 200
      })
    }

    if (role === 'user' && i % 180 === 0) {
      approxTokens += 1_200
      parts.push({
        id: `p-${i}-img`,
        messageId: id,
        sessionId,
        type: 'image',
        data: {
          fileName: `shot-${i}.png`,
          filePath: `/virtual/attachments/shot-${i}.png`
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
      inputTokens: role === 'assistant' ? 42_000 : null,
      outputTokens: role === 'assistant' ? 620 : null,
      createdAt: baseTs + i * 1000,
      parts
    })
  }

  const snapshots = [
    {
      coveredUpToMessageId: 'm-1199',
      tailStartMessageId: 'm-1200',
      summaryText: '阶段摘要 1（覆盖 m-0..m-1199）',
      messageCount: 1200,
      tokenCount: 450_000,
      createdAt: baseTs + 1_200_000
    },
    {
      coveredUpToMessageId: 'm-2399',
      tailStartMessageId: 'm-2400',
      summaryText: '阶段摘要 2（覆盖 m-0..m-2399）',
      messageCount: 2400,
      tokenCount: 900_000,
      createdAt: baseTs + 2_400_000
    },
    {
      coveredUpToMessageId: 'm-3519',
      tailStartMessageId: 'm-3520',
      summaryText: '阶段摘要 3（覆盖 m-0..m-3519，热区保留 80 条）',
      messageCount: 3520,
      tokenCount: 1_300_000,
      createdAt: baseTs + 3_520_000
    }
  ]

  return {
    TOTAL_MSGS,
    baseTs,
    messages,
    snapshots,
    totalUtf8Bytes,
    approxTokens,
    giantToolBytes: Buffer.byteLength(giantTool64KB, 'utf8')
  }
}

describe('1,200,000+ Token Real SQLite + Real Disk Cold-Shard Live Benchmark', () => {
  it('benchmarks real 1.3M+ Token (4.5MB+, 3,600 msgs, 8 cold shards) incremental SQLite upsertAggregate, cold-start epoch=0 flush, and hot-tail flush', async () => {
    const tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'baishou-1m-core-bench-'))
    const dbPath = path.join(tmpRoot, 'mega-1m-core.db')
    const pathProvider = makePathProvider(tmpRoot)
    const nodeFs = new NodeFileSystem()
    const sessionId = 'sess-1m-mega'

    const {
      TOTAL_MSGS,
      baseTs,
      messages,
      snapshots,
      totalUtf8Bytes,
      approxTokens,
      giantToolBytes
    } = build1300KTokenSession(sessionId)

    expect(approxTokens).toBeGreaterThan(1_200_000)
    expect(totalUtf8Bytes).toBeGreaterThan(4_000_000)
    expect(giantToolBytes).toBeGreaterThan(60_000)

    let client1: ReturnType<typeof createClient> | null = createClient({ url: `file:${dbPath}` })
    let client2: ReturnType<typeof createClient> | null = null

    try {
      await createFullProdSchemaWithFts(client1)
      const db1 = drizzle(client1 as never)
      const repo1 = new SessionRepository(db1 as never)
      const fileSvc1 = new SessionFileService(pathProvider, nodeFs)
      const persist1 = new SessionDiskPersistenceService(repo1, fileSvc1)

      const baseSession = {
        id: sessionId,
        title: '1.3M+ Token Real Disk & SQLite Benchmark',
        vaultId: VAULT_ID,
        assistantId: 'latte',
        providerId: 'openai',
        modelId: 'gpt-4o',
        totalInputTokens: approxTokens,
        totalOutputTokens: 250_000,
        createdAt: baseTs,
        updatedAt: baseTs + TOTAL_MSGS * 1000
      }

      // Initial seed of all 3,600 messages + FTS5 + 3 snapshots -> flush 8 cold shards to real disk
      const tSeedStart = performance.now()
      await repo1.upsertAggregate({ session: baseSession, messages, snapshots })
      const initialSeedSqliteMs = performance.now() - tSeedStart

      const tInitialFlushStart = performance.now()
      await persist1.flushNow(sessionId)
      const initialFullFlushDiskMs = performance.now() - tInitialFlushStart

      const sessionsDir = await pathProvider.getSessionsBaseDirectory()
      const filesOnDisk = await fs.readdir(sessionsDir)
      const shardFiles = filesOnDisk
        .filter((f) => f.startsWith(`${sessionId}.part-`) && f.endsWith('.json'))
        .sort()
      // 3600 msgs with 400 hot tail & 400 batch -> 8 sealed cold shards!
      expect(shardFiles).toHaveLength(8)

      // Read back the sealed coldShards metadata from main JSON and record their disk mtimes
      const mainRaw = JSON.parse(
        await fs.readFile(path.join(sessionsDir, `${sessionId}.json`), 'utf8')
      ) as { coldShards: Array<Record<string, unknown>>; messages: unknown[] }
      expect(mainRaw.coldShards).toHaveLength(8)
      expect(mainRaw.messages).toHaveLength(400)

      const shardMtimesBefore = new Map<string, number>()
      for (const sf of shardFiles) {
        const st = await fs.stat(path.join(sessionsDir, sf))
        shardMtimesBefore.set(sf, st.mtimeMs)
      }

      const coldPartRowidBefore = Number(
        (await client1.execute(`SELECT rowid FROM agent_parts WHERE id = 'p-0-txt'`)).rows[0]?.rowid
      )
      const snapIdBefore = Number(
        (
          await client1.execute(
            `SELECT id FROM compression_snapshots WHERE session_id = '${sessionId}' ORDER BY id ASC LIMIT 1`
          )
        ).rows[0]?.id
      )

      // Metric A1: Append 1 new tail message via upsertAggregate WITH coldShards (first call warms sigMap; second call uses O(1) cold cutoff!)
      const newMsg1 = {
        id: 'm-3600',
        sessionId,
        role: 'user',
        isSummary: false,
        orderIndex: 3600,
        createdAt: baseTs + 3_600_000,
        parts: [
          {
            id: 'p-3600-txt',
            messageId: 'm-3600',
            sessionId,
            type: 'text',
            data: { text: '百万上下文热尾新增第一条消息 专属检索码Alpha99 🎉' },
            createdAt: baseTs + 3_600_000
          }
        ]
      }
      const heapBeforeUpsert1 = process.memoryUsage().heapUsed
      const tUpsertWarmStart = performance.now()
      await repo1.upsertAggregate({
        session: { ...baseSession, updatedAt: baseTs + 3_601_000 },
        coldShards: mainRaw.coldShards,
        messages: [...messages, newMsg1],
        snapshots
      })
      const upsertWarmMs = performance.now() - tUpsertWarmStart
      const upsertWarmHeapMb = (process.memoryUsage().heapUsed - heapBeforeUpsert1) / (1024 * 1024)

      // Metric A2: Append 2nd tail message on warm connection (O(hot tail) cutoff!)
      const newMsg2 = {
        id: 'm-3601',
        sessionId,
        role: 'assistant',
        isSummary: false,
        orderIndex: 3601,
        inputTokens: 45_000,
        outputTokens: 120,
        createdAt: baseTs + 3_602_000,
        parts: [
          {
            id: 'p-3601-txt',
            messageId: 'm-3601',
            sessionId,
            type: 'text',
            data: { text: '收到！热尾增量回复 专属检索码Beta88 ✨' },
            createdAt: baseTs + 3_602_000
          }
        ]
      }
      const tUpsertFastStart = performance.now()
      await repo1.upsertAggregate({
        session: { ...baseSession, updatedAt: baseTs + 3_603_000 },
        coldShards: mainRaw.coldShards,
        messages: [...messages, newMsg1, newMsg2],
        snapshots
      })
      const upsertHotCutoffMs = performance.now() - tUpsertFastStart

      // Confirm cold prefix p-0-txt rowid & snapshot IDs were NEVER deleted/reinserted!
      const coldPartRowidAfter = Number(
        (await client1.execute(`SELECT rowid FROM agent_parts WHERE id = 'p-0-txt'`)).rows[0]?.rowid
      )
      const snapIdAfter = Number(
        (
          await client1.execute(
            `SELECT id FROM compression_snapshots WHERE session_id = '${sessionId}' ORDER BY id ASC LIMIT 1`
          )
        ).rows[0]?.id
      )
      expect(coldPartRowidAfter).toBe(coldPartRowidBefore)
      expect(snapIdAfter).toBe(snapIdBefore)

      // Confirm FTS5 indexed the brand-new message accurately
      const ftsHits = await client1.execute({
        sql: `SELECT part_id FROM agent_messages_fts WHERE agent_messages_fts MATCH ?`,
        args: ['"Beta88"']
      })
      expect(ftsHits.rows.map((r) => String(r.part_id))).toEqual(['p-3601-txt'])

      // Metric A3: Hot-tail incremental upsert WITHOUT coldShards (pure incremental diff over 3,602 msgs)
      const newMsg3 = {
        id: 'm-3602',
        sessionId,
        role: 'user',
        isSummary: false,
        orderIndex: 3602,
        createdAt: baseTs + 3_604_000,
        parts: [
          {
            id: 'p-3602-txt',
            messageId: 'm-3602',
            sessionId,
            type: 'text',
            data: { text: '无冷分片元数据的全表增量 diff 写入 Gamma77' },
            createdAt: baseTs + 3_604_000
          }
        ]
      }
      const tUpsertNoShardStart = performance.now()
      await repo1.upsertAggregate({
        session: { ...baseSession, updatedAt: baseTs + 3_605_000 },
        messages: [...messages, newMsg1, newMsg2, newMsg3],
        snapshots
      })
      const upsertFullDiffNoShardsMs = performance.now() - tUpsertNoShardStart
      expect(upsertHotCutoffMs).toBeLessThan(200)

      // Close first handles and simulate cold process restart (epoch === 0!)
      persist1.dispose()
      client1.close()
      client1 = null

      client2 = createClient({ url: `file:${dbPath}` })
      const db2 = drizzle(client2 as never)
      const repo2 = new SessionRepository(db2 as never)
      const fileSvc2 = new SessionFileService(pathProvider, nodeFs)
      const persist2 = new SessionDiskPersistenceService(repo2, fileSvc2)
      const fullAggSpy = vi.spyOn(repo2, 'getSessionAggregate')

      // Metric B1: Cold-start epoch=0 first flush after appending 1 real user message via insertMessageWithParts
      const tInsertSingleStart = performance.now()
      await repo2.insertMessageWithParts(
        { id: 'm-3603', sessionId, role: 'user', orderIndex: 3603 },
        [
          {
            id: 'p-3603-txt',
            messageId: 'm-3603',
            sessionId,
            type: 'text',
            data: { text: '冷启动后首条发送 Delta66' }
          }
        ]
      )
      const insertSingleMessageMs = performance.now() - tInsertSingleStart
      expect(repo2.getColdPrefixEpoch(sessionId)).toBe(0)

      const heapBeforeColdFlush = process.memoryUsage().heapUsed
      const tColdFlushStart = performance.now()
      await persist2.flushNow(sessionId)
      const coldStartEpoch0FlushMs = performance.now() - tColdFlushStart
      const coldFlushHeapMb = (process.memoryUsage().heapUsed - heapBeforeColdFlush) / (1024 * 1024)

      // Cold-start flush MUST skip full-table getSessionAggregate!
      expect(fullAggSpy).not.toHaveBeenCalled()

      // Metric B2: Subsequent warm hot-tail flush (append 1 assistant reply + stream replaceMessageParts)
      await repo2.insertMessageWithParts(
        { id: 'm-3604', sessionId, role: 'assistant', orderIndex: 3604 },
        [
          {
            id: 'p-3604-txt',
            messageId: 'm-3604',
            sessionId,
            type: 'text',
            data: { text: 'partial...' }
          }
        ]
      )
      await repo2.replaceMessageParts(
        'm-3604',
        sessionId,
        [
          {
            id: 'p-3604-final',
            messageId: 'm-3604',
            sessionId,
            type: 'text',
            data: { text: '冷启动后热尾流式收尾完成 Epsilon55 🎉' }
          }
        ],
        { orderIndex: 3604, providerId: 'openai', modelId: 'gpt-4o' }
      )
      expect(repo2.getColdPrefixEpoch(sessionId)).toBe(0)

      const tWarmFlushStart = performance.now()
      await persist2.flushNow(sessionId)
      const warmHotTailFlushMs = performance.now() - tWarmFlushStart
      expect(fullAggSpy).not.toHaveBeenCalled()

      // Verify ALL 8 cold shard files on disk were NEVER rewritten (exact same mtime!)
      for (const sf of shardFiles) {
        const stAfter = await fs.stat(path.join(sessionsDir, sf))
        expect(stAfter.mtimeMs).toBe(shardMtimesBefore.get(sf))
      }

      // Verify full disk rehydration matches all 3,605 messages!
      const rehydrated = await new SessionFileService(pathProvider, nodeFs).readSession(sessionId)
      expect(rehydrated.messages).toHaveLength(3_605)
      expect(rehydrated.messages[3_604].parts[0].data.text).toBe(
        '冷启动后热尾流式收尾完成 Epsilon55 🎉'
      )

      persist2.dispose()

      console.info(
        JSON.stringify({
          benchmark: '1.3M-SQLite-RealDisk-ColdShards',
          totalMessages: TOTAL_MSGS,
          coldShardsCount: shardFiles.length,
          totalUtf8Bytes,
          giantToolBytes,
          approxTokens,
          initialSeedSqliteMs: Number(initialSeedSqliteMs.toFixed(2)),
          initialFullFlushDiskMs: Number(initialFullFlushDiskMs.toFixed(2)),
          upsertTailFirstWithColdShardsMs: Number(upsertWarmMs.toFixed(2)),
          upsertTailWarmCutoffMs: Number(upsertHotCutoffMs.toFixed(2)),
          upsertTailFullDiffNoShardsMs: Number(upsertFullDiffNoShardsMs.toFixed(2)),
          insertSingleMessageMs: Number(insertSingleMessageMs.toFixed(2)),
          upsertWarmHeapDeltaMb: Number(upsertWarmHeapMb.toFixed(2)),
          coldStartEpoch0FlushMs: Number(coldStartEpoch0FlushMs.toFixed(2)),
          coldFlushHeapDeltaMb: Number(coldFlushHeapMb.toFixed(2)),
          warmHotTailFlushMs: Number(warmHotTailFlushMs.toFixed(2))
        })
      )
    } finally {
      client1?.close()
      client2?.close()
      await fs.rm(tmpRoot, { recursive: true, force: true }).catch(() => undefined)
    }
  }, 180_000)
})
