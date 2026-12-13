import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { sql } from 'drizzle-orm'
import * as fs from 'node:fs/promises'
import * as path from 'node:path'
import * as os from 'node:os'
import { MigrationService } from '../migration.service'
import { DatabaseConnectionManager } from '../connection.manager'
import {
  AGENT_FTS_ROWID_SYNC_VERSION,
  AGENT_FTS_ROWID_SYNC_VERSION_KEY,
  backfillMissingAgentMessagesFts,
  ensureAgentMessagesFtsRowidAligned,
  verifyAgentMessagesFtsRowidAligned
} from '../agent-fts-migration'
import { SettingsRepository } from '../repositories/settings.repository'
import { segmentCJK } from '../utils/fts5-query.util'
import type { MigrationSqlExecutor } from '../migration.service.types'

interface InternalMigrationService {
  _ensureSystemSettingsTable: () => Promise<void>
  _isSchemaCompatCurrent: () => Promise<boolean>
  _markSchemaCompatCurrent: () => Promise<void>
  _ensureMemoryEmbeddingsTable: () => Promise<void>
  _ensureCompatSchema: () => Promise<void>
  sqlExec: () => MigrationSqlExecutor
}

describe('MigrationService - FTS v3 & Schema Compat', () => {
  let dbManager: DatabaseConnectionManager
  let tempDir: string
  let service: InternalMigrationService

  beforeEach(async () => {
    tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'baishou-migration-fts-'))
    const dbPath = path.join(tempDir, 'agent.db')
    dbManager = new DatabaseConnectionManager()
    await dbManager.connect(dbPath)
    const sqliteClient = (dbManager as unknown as { _sqliteDb: unknown })._sqliteDb
    service = new MigrationService(
      dbManager.getDb(),
      sqliteClient,
      path.join(tempDir, 'dummy')
    ) as unknown as InternalMigrationService
  })

  afterEach(async () => {
    await dbManager.disconnect()
    await fs
      .rm(tempDir, { recursive: true, force: true, maxRetries: 6, retryDelay: 50 })
      .catch(() => {})
    vi.clearAllMocks()
  })

  it('_ensureSystemSettingsTable creates missing settings table on legacy agent db', async () => {
    const db = dbManager.getDb()
    await db.run(sql`
      CREATE TABLE agent_sessions (
        id TEXT PRIMARY KEY NOT NULL,
        title TEXT NOT NULL DEFAULT '新对话',
        vault_id TEXT NOT NULL,
        provider_id TEXT NOT NULL,
        model_id TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );
    `)

    await service._ensureSystemSettingsTable()
    const tables = await db.all(
      sql`SELECT name FROM sqlite_master WHERE type='table' AND name='system_settings'`
    )
    expect(tables).toHaveLength(1)
  })

  it('detects schema compat stamp and marks current', async () => {
    const db = dbManager.getDb()
    await db.run(sql`
      CREATE VIRTUAL TABLE agent_messages_fts USING fts5(
        part_id UNINDEXED,
        message_id UNINDEXED,
        session_id UNINDEXED,
        content,
        tokenize='unicode61'
      );
    `)
    expect(await service._isSchemaCompatCurrent()).toBe(false)
    await service._markSchemaCompatCurrent()
    expect(await service._isSchemaCompatCurrent()).toBe(true)
  })

  it('_ensureCompatSchema normalizes legacy diary/memory group_ids and deduplicates bare diary chunks', async () => {
    const db = dbManager.getDb()
    await service._ensureMemoryEmbeddingsTable()
    await db.run(sql`
      INSERT INTO memory_embeddings (
        embedding_id, source_type, source_id, group_id, vault_id,
        chunk_index, chunk_text, metadata_json, embedding, dimension, model_id, created_at
      ) VALUES
        ('e-1', 'diary', 'Personal#1', 'diary:Personal', 'vlt_personal', 0, 'chunk1', '{}', X'00', 3, 'm', 1),
        ('e-2', 'memory', 'mem-1', 'memory:Personal', 'vlt_personal', 0, 'chunk2', '{}', X'00', 3, 'm', 1),
        ('dup-old-bare', 'diary', '10', 'diary_batch', 'vlt_personal', 0, '[2026-10-28 日记:]\n第一段', '{}', X'00', 3, 'm', 1),
        ('dup-new-scoped', 'diary', 'vlt_personal#510', 'diary', 'vlt_personal', 0, '[2026-10-28 日记:]\n第一段', '{"date":"2026-10-28"}', X'00', 3, 'm', 2),
        ('dup-new-scoped-c1', 'diary', 'vlt_personal#510', 'diary', 'vlt_personal', 1, '[2026-10-28 日记:]\n第二段', '{"date":"2026-10-28"}', X'00', 3, 'm', 2)
    `)

    await service._ensureCompatSchema()

    const rows = (await db.all(
      sql`SELECT embedding_id, source_id, group_id, chunk_index FROM memory_embeddings ORDER BY embedding_id`
    )) as Array<{ embedding_id: string; source_id: string; group_id: string; chunk_index: number }>

    expect(rows.find((r) => r.embedding_id === 'e-1')?.group_id).toBe('diary')
    expect(rows.find((r) => r.embedding_id === 'e-2')?.group_id).toBe('memory')
    expect(rows.some((r) => r.embedding_id === 'dup-old-bare')).toBe(false)
    expect(rows.filter((r) => r.source_id === 'vlt_personal#510')).toHaveLength(2)
  })

  it('_ensureCompatSchema migrates legacy default assistant_id in agent_sessions to latte', async () => {
    const db = dbManager.getDb()
    await db.run(sql`
      CREATE TABLE agent_assistants (
        id TEXT NOT NULL,
        vault_id TEXT NOT NULL,
        name TEXT NOT NULL,
        created_at INTEGER NOT NULL DEFAULT 1,
        updated_at INTEGER NOT NULL DEFAULT 1,
        PRIMARY KEY (id, vault_id)
      )
    `)
    await db.run(
      sql`INSERT INTO agent_assistants (id, vault_id, name) VALUES ('latte', 'vlt_personal', 'Latte')`
    )
    await db.run(sql`
      CREATE TABLE agent_sessions (
        id TEXT PRIMARY KEY NOT NULL,
        title TEXT NOT NULL DEFAULT '新对话',
        vault_id TEXT NOT NULL,
        assistant_id TEXT,
        provider_id TEXT NOT NULL DEFAULT 'default',
        model_id TEXT NOT NULL DEFAULT 'default',
        created_at INTEGER NOT NULL DEFAULT 1,
        updated_at INTEGER NOT NULL DEFAULT 1
      )
    `)
    await db.run(sql`
      INSERT INTO agent_sessions (id, title, vault_id, assistant_id)
      VALUES ('s-default', 'Latte Chat', 'vlt_personal', 'default'),
             ('s-custom', 'Custom Chat', 'vlt_personal', 'ast_custom')
    `)

    await service._ensureCompatSchema()

    const rows = (await db.all(
      sql`SELECT id, assistant_id FROM agent_sessions ORDER BY id`
    )) as Array<{ id: string; assistant_id: string }>

    expect(rows).toEqual([
      { id: 's-custom', assistant_id: 'ast_custom' },
      { id: 's-default', assistant_id: 'latte' }
    ])
  })

  it('ensureAgentMessagesFtsRowidAligned rebuilds with v3 CJK segmentation, keeps delete trigger, and skips redundant runs', async () => {
    const db = dbManager.getDb()
    await db.run(sql`
      CREATE TABLE agent_parts (
        id TEXT PRIMARY KEY,
        message_id TEXT NOT NULL,
        session_id TEXT NOT NULL,
        type TEXT NOT NULL,
        data TEXT,
        created_at INTEGER NOT NULL
      );
    `)
    await db.run(sql`
      CREATE VIRTUAL TABLE agent_messages_fts USING fts5(
        part_id UNINDEXED,
        message_id UNINDEXED,
        session_id UNINDEXED,
        content,
        tokenize='unicode61'
      );
    `)
    await db.run(sql`
      INSERT INTO agent_parts(rowid, id, message_id, session_id, type, data, created_at)
      VALUES
        (10, 'p-keep', 'm-1', 's-1', 'text', '{"text":"保留搜索词alpha"}', 1),
        (20, 'p-del', 'm-2', 's-1', 'text', '{"text":"待删除搜索词beta"}', 2),
        (30, 'p-att', 'm-3', 's-1', 'attachment', '{"textContent":"附件里的中文关键词"}', 3)
    `)
    await db.run(sql`
      INSERT INTO agent_messages_fts(rowid, part_id, message_id, session_id, content)
      VALUES
        (1, 'p-keep', 'm-1', 's-1', '保留搜索词alpha'),
        (2, 'p-del', 'm-2', 's-1', '待删除搜索词beta')
    `)

    const exec = service.sqlExec()
    expect(await ensureAgentMessagesFtsRowidAligned(exec)).toBe(true)
    expect(await ensureAgentMessagesFtsRowidAligned(exec)).toBe(false)

    const alignedRows = (await db.all(
      sql`SELECT rowid, part_id, content FROM agent_messages_fts ORDER BY rowid`
    )) as Array<{ rowid: number; part_id: string; content: string }>
    expect(alignedRows).toEqual([
      { rowid: 10, part_id: 'p-keep', content: segmentCJK('保留搜索词alpha') },
      { rowid: 20, part_id: 'p-del', content: segmentCJK('待删除搜索词beta') },
      { rowid: 30, part_id: 'p-att', content: segmentCJK('附件里的中文关键词') }
    ])

    // AFTER DELETE trigger cleans up deleted text & attachment parts by rowid O(log N)
    await db.run(sql`DELETE FROM agent_parts WHERE id IN ('p-del', 'p-att')`)
    const remaining = (await db.all(
      sql`SELECT part_id FROM agent_messages_fts ORDER BY part_id`
    )) as Array<{ part_id: string }>
    expect(remaining).toEqual([{ part_id: 'p-keep' }])

    // v3 drops SQL INSERT/UPDATE triggers (handled by app layer with CJK segmentation)
    const triggers = (await db.all(
      sql`SELECT name FROM sqlite_master WHERE type='trigger' AND name LIKE 'agent_parts_fts_%' ORDER BY name`
    )) as Array<{ name: string }>
    expect(triggers.map((t) => t.name)).toEqual(['agent_parts_fts_delete'])
  })

  it('atomically rolls back triggers, FTS rows, and version stamp on mid-migration failure', async () => {
    const db = dbManager.getDb()
    await db.run(sql`
      CREATE TABLE agent_parts (
        id TEXT PRIMARY KEY,
        message_id TEXT NOT NULL,
        session_id TEXT NOT NULL,
        type TEXT NOT NULL,
        data TEXT,
        created_at INTEGER NOT NULL
      );
    `)
    await db.run(sql`
      CREATE VIRTUAL TABLE agent_messages_fts USING fts5(
        part_id UNINDEXED,
        message_id UNINDEXED,
        session_id UNINDEXED,
        content,
        tokenize='unicode61'
      );
    `)
    await db.run(sql`
      CREATE TRIGGER agent_parts_fts_delete AFTER DELETE ON agent_parts
      BEGIN
        DELETE FROM agent_messages_fts WHERE part_id = OLD.id;
      END;
    `)
    await db.run(sql`
      INSERT INTO agent_parts(rowid, id, message_id, session_id, type, data, created_at)
      VALUES (10, 'p-keep', 'm-1', 's-1', 'text', '{"text":"保留内容"}', 1)
    `)
    await db.run(sql`
      INSERT INTO agent_messages_fts(rowid, part_id, message_id, session_id, content)
      VALUES (1, 'p-keep', 'm-1', 's-1', '保留内容')
    `)

    const rawExec = service.sqlExec()
    const failingExec: MigrationSqlExecutor = async (statement, args) => {
      if (statement.includes('INSERT OR REPLACE INTO agent_messages_fts')) {
        throw new Error('simulated mid-migration crash')
      }
      return rawExec(statement, args)
    }

    expect(await ensureAgentMessagesFtsRowidAligned(failingExec)).toBe(false)

    const triggers = (await db.all(
      sql`SELECT name, sql FROM sqlite_master WHERE type='trigger' AND name='agent_parts_fts_delete'`
    )) as Array<{ name: string; sql: string }>
    expect(triggers).toHaveLength(1)
    expect(triggers[0]?.sql).toContain('WHERE part_id = OLD.id')

    const ftsRows = (await db.all(
      sql`SELECT rowid, part_id, content FROM agent_messages_fts`
    )) as Array<{ rowid: number; part_id: string; content: string }>
    expect(ftsRows).toEqual([{ rowid: 1, part_id: 'p-keep', content: '保留内容' }])

    const stamps = (await db.all(
      sql`SELECT value FROM system_settings WHERE key = ${AGENT_FTS_ROWID_SYNC_VERSION_KEY}`
    )) as Array<{ value: string }>
    expect(stamps).toEqual([])
  })

  it('detects rowid & count drift, backfills missing rows via NOT EXISTS, and notifies SettingsRepository', async () => {
    const db = dbManager.getDb()
    await db.run(sql`
      CREATE TABLE system_settings (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL,
        updated_at INTEGER NOT NULL
      );
    `)
    await db.run(sql`
      CREATE TABLE agent_parts (
        id TEXT PRIMARY KEY,
        message_id TEXT NOT NULL,
        session_id TEXT NOT NULL,
        type TEXT NOT NULL,
        data TEXT,
        created_at INTEGER NOT NULL
      );
    `)
    await db.run(sql`
      CREATE VIRTUAL TABLE agent_messages_fts USING fts5(
        part_id UNINDEXED,
        message_id UNINDEXED,
        session_id UNINDEXED,
        content,
        tokenize='unicode61'
      );
    `)

    const settingsRepo = new SettingsRepository(db)
    await settingsRepo.set(AGENT_FTS_ROWID_SYNC_VERSION_KEY, 'v0-stale')

    await db.run(sql`
      INSERT INTO agent_parts(rowid, id, message_id, session_id, type, data, created_at)
      VALUES
        (10, 'p-str-false', 'm-1', 's-1', 'text', '{"text":"字符串false应索引","isReasoning":"false"}', 1),
        (20, 'p-reasoning', 'm-2', 's-1', 'text', '{"text":"思考过程应忽略","isReasoning":true}', 2),
        (30, 'p-normal', 'm-3', 's-1', 'text', '{"text":"正常正文gamma"}', 3)
    `)

    const rawExec = service.sqlExec()
    expect(await ensureAgentMessagesFtsRowidAligned(rawExec)).toBe(true)

    const selectSpy = vi.spyOn(db, 'select')
    expect(await settingsRepo.get(AGENT_FTS_ROWID_SYNC_VERSION_KEY)).not.toBe('v0-stale')
    expect(selectSpy).toHaveBeenCalledTimes(1)
    selectSpy.mockRestore()

    const metaRows = (await db.all(
      sql`SELECT value FROM system_settings WHERE key = ${AGENT_FTS_ROWID_SYNC_VERSION_KEY}`
    )) as Array<{ value: string }>
    expect(metaRows[0]?.value).toBe(AGENT_FTS_ROWID_SYNC_VERSION)

    expect(await verifyAgentMessagesFtsRowidAligned(rawExec, { sampleOnly: true })).toBe(true)

    // Raw insert bypasses app layer -> COUNT check detects missing row & NOT EXISTS backfill fills only missing
    await db.run(sql`
      INSERT INTO agent_parts(rowid, id, message_id, session_id, type, data, created_at)
      VALUES (40, 'p-missing', 'm-4', 's-1', 'text', '{"text":"差集补齐验证","isReasoning":"false"}', 4)
    `)
    expect(await verifyAgentMessagesFtsRowidAligned(rawExec, { sampleOnly: true })).toBe(false)

    await backfillMissingAgentMessagesFts(rawExec)
    expect(await verifyAgentMessagesFtsRowidAligned(rawExec, { sampleOnly: false })).toBe(true)

    // Simulate VACUUM rowid compaction drift
    await db.run(sql`
      CREATE TABLE agent_parts_rebuilt (
        id TEXT PRIMARY KEY,
        message_id TEXT NOT NULL,
        session_id TEXT NOT NULL,
        type TEXT NOT NULL,
        data TEXT,
        created_at INTEGER NOT NULL
      );
    `)
    await db.run(sql`
      INSERT INTO agent_parts_rebuilt (id, message_id, session_id, type, data, created_at)
      SELECT id, message_id, session_id, type, data, created_at FROM agent_parts ORDER BY rowid ASC
    `)
    await db.run(sql`DROP TABLE agent_parts`)
    await db.run(sql`ALTER TABLE agent_parts_rebuilt RENAME TO agent_parts`)

    expect(await verifyAgentMessagesFtsRowidAligned(rawExec, { sampleOnly: true })).toBe(false)
    expect(await ensureAgentMessagesFtsRowidAligned(rawExec)).toBe(true)
    expect(await verifyAgentMessagesFtsRowidAligned(rawExec, { sampleOnly: false })).toBe(true)
  })

  it('verifyAgentMessagesFtsRowidAligned({ sampleOnly: true }) skips full-table COUNT scan while catching head gaps and empty FTS', async () => {
    const db = dbManager.getDb()
    await db.run(sql`
      CREATE TABLE system_settings (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL,
        updated_at INTEGER NOT NULL
      );
    `)
    await db.run(sql`
      CREATE TABLE agent_parts (
        id TEXT PRIMARY KEY,
        message_id TEXT NOT NULL,
        session_id TEXT NOT NULL,
        type TEXT NOT NULL,
        data TEXT,
        created_at INTEGER NOT NULL
      );
    `)
    await db.run(sql`
      CREATE VIRTUAL TABLE agent_messages_fts USING fts5(
        part_id UNINDEXED,
        message_id UNINDEXED,
        session_id UNINDEXED,
        content,
        tokenize='unicode61'
      );
    `)
    await db.run(sql`
      INSERT INTO agent_parts(rowid, id, message_id, session_id, type, data, created_at)
      VALUES
        (10, 'p-1', 'm-1', 's-1', 'text', '{"text":"第一条正文"}', 1),
        (20, 'p-2', 'm-2', 's-1', 'text', '{"text":"第二条正文"}', 2)
    `)

    const rawExec = service.sqlExec()
    expect(await ensureAgentMessagesFtsRowidAligned(rawExec)).toBe(true)

    const executedSqls: string[] = []
    const spyExec: MigrationSqlExecutor = async (statement, args) => {
      executedSqls.push(statement)
      return rawExec(statement, args)
    }

    expect(await verifyAgentMessagesFtsRowidAligned(spyExec, { sampleOnly: true })).toBe(true)
    expect(executedSqls.some((stmt) => /COUNT\s*\(\s*\*\s*\)/i.test(stmt))).toBe(false)

    // Unindexed historical row before first FTS rowid is caught by sampleOnly probe
    await db.run(sql`
      INSERT INTO agent_parts(rowid, id, message_id, session_id, type, data, created_at)
      VALUES (5, 'p-early-missing', 'm-0', 's-1', 'text', '{"text":"早于首条的漏建正文"}', 0)
    `)
    expect(await verifyAgentMessagesFtsRowidAligned(rawExec, { sampleOnly: true })).toBe(false)

    await backfillMissingAgentMessagesFts(rawExec)
    expect(await verifyAgentMessagesFtsRowidAligned(rawExec, { sampleOnly: true })).toBe(true)

    // Empty FTS with indexable rows in agent_parts is caught without COUNT(*)
    await db.run(sql`DELETE FROM agent_messages_fts`)
    executedSqls.length = 0
    expect(await verifyAgentMessagesFtsRowidAligned(spyExec, { sampleOnly: true })).toBe(false)
    expect(executedSqls.some((stmt) => /COUNT\s*\(\s*\*\s*\)/i.test(stmt))).toBe(false)
  })
})
