import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { sql } from 'drizzle-orm'
import * as fs from 'node:fs/promises'
import * as os from 'node:os'
import * as path from 'node:path'
import { DatabaseConnectionManager } from '../connection.manager'
import {
  AGENT_SCHEMA_COMPAT_VERSION,
  AGENT_SCHEMA_COMPAT_VERSION_KEY,
  MigrationService
} from '../migration.service'
import { ShadowIndexConnectionManager } from '../shadow-index.connection.manager'

describe('SQLite v4 composite & single-column index compat backfill', () => {
  let tempDir: string

  beforeEach(async () => {
    tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'baishou-idx-v4-'))
  })

  afterEach(async () => {
    vi.restoreAllMocks()
    await fs.rm(tempDir, { recursive: true, force: true }).catch(() => undefined)
  })

  it('upgrades a v3 agent.db to v4 and creates all composite indexes idempotently', async () => {
    const dbPath = path.join(tempDir, 'agent.db')
    const manager = new DatabaseConnectionManager()
    await manager.connect(dbPath)

    try {
      const db = manager.getDb()
      await db.run(sql`
        CREATE TABLE __drizzle_migrations (
          version INTEGER PRIMARY KEY NOT NULL,
          tag TEXT NOT NULL,
          executed_at INTEGER NOT NULL
        );
      `)
      await db.run(sql`
        INSERT INTO __drizzle_migrations (version, tag, executed_at)
        VALUES (0, '0000_init', 1700000000);
      `)
      await db.run(sql`
        CREATE TABLE system_settings (
          key TEXT PRIMARY KEY NOT NULL,
          value TEXT NOT NULL,
          updated_at INTEGER NOT NULL
        );
      `)
      await db.run(sql`
        INSERT INTO system_settings (key, value, updated_at)
        VALUES (${AGENT_SCHEMA_COMPAT_VERSION_KEY}, 'v3', 1700000000);
      `)
      await db.run(sql`
        CREATE TABLE agent_sessions (
          id TEXT PRIMARY KEY NOT NULL,
          vault_id TEXT NOT NULL DEFAULT '',
          title TEXT NOT NULL DEFAULT '',
          is_pinned INTEGER NOT NULL DEFAULT 0,
          created_at INTEGER NOT NULL,
          updated_at INTEGER NOT NULL
        );
      `)
      await db.run(sql`
        CREATE TABLE agent_messages (
          id TEXT PRIMARY KEY NOT NULL,
          session_id TEXT NOT NULL,
          role TEXT NOT NULL,
          order_index INTEGER NOT NULL DEFAULT 0,
          created_at INTEGER NOT NULL
        );
      `)
      await db.run(sql`
        CREATE TABLE agent_parts (
          id TEXT PRIMARY KEY NOT NULL,
          message_id TEXT NOT NULL,
          type TEXT NOT NULL,
          order_index INTEGER NOT NULL DEFAULT 0,
          created_at INTEGER NOT NULL
        );
      `)
      await db.run(sql`
        CREATE TABLE compression_snapshots (
          id TEXT PRIMARY KEY NOT NULL,
          session_id TEXT NOT NULL,
          summary_text TEXT NOT NULL,
          covered_up_to_order_index INTEGER NOT NULL DEFAULT 0,
          created_at INTEGER NOT NULL
        );
      `)
      await db.run(sql`
        CREATE TABLE summaries (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          type TEXT NOT NULL,
          start_date INTEGER NOT NULL,
          end_date INTEGER NOT NULL,
          content TEXT NOT NULL,
          vault_id TEXT NOT NULL DEFAULT '',
          generated_at INTEGER NOT NULL,
          updated_at INTEGER NOT NULL
        );
      `)
      await db.run(sql`
        CREATE TABLE memory_embeddings (
          id TEXT PRIMARY KEY NOT NULL,
          source_type TEXT NOT NULL,
          source_id TEXT NOT NULL,
          vault_id TEXT NOT NULL DEFAULT '',
          group_id TEXT,
          model_id TEXT NOT NULL DEFAULT '',
          dimension INTEGER NOT NULL,
          chunk_text TEXT NOT NULL DEFAULT '',
          embedding BLOB NOT NULL,
          created_at INTEGER NOT NULL
        );
      `)

      const service = new MigrationService(
        db,
        (manager as unknown as { _sqliteDb: unknown })._sqliteDb as never,
        path.join(tempDir, 'migrations')
      )
      vi.spyOn(
        service as unknown as { readMigrationJournal: () => Promise<unknown> },
        'readMigrationJournal'
      ).mockResolvedValue({
        version: '7',
        dialect: 'sqlite',
        entries: [{ idx: 0, version: '7', when: 1700000000, tag: '0000_init', breakpoints: true }]
      })

      await service.runMigrations()
      // Second run verifies idempotency and v4 fast-path
      await service.runMigrations()

      const rawClient = (manager as unknown as { _sqliteDb: { execute: Function } })._sqliteDb
      const idxResult = await rawClient.execute(
        `SELECT name FROM sqlite_master WHERE type = 'index'`
      )
      const names = new Set(
        (idxResult.rows as Array<{ name?: string }>).map((r) => String(r.name ?? ''))
      )

      for (const expected of [
        'idx_agent_sessions_vault_pinned_updated',
        'idx_agent_sessions_updated_at',
        'idx_agent_messages_session_created_at',
        'idx_agent_messages_created_at',
        'idx_agent_parts_message_type',
        'idx_compression_snapshots_session_created',
        'idx_summaries_vault_type_start',
        'idx_summaries_vault_start',
        'memory_embeddings_model_source',
        'memory_embeddings_vault_group',
        'embed_ledger_type_source_idx',
        'graph_nodes_vault_review_updated',
        'graph_nodes_vault_shard_month',
        'graph_edges_vault_current_from',
        'graph_edges_vault_current_to',
        'graph_edges_vault_review_updated'
      ]) {
        expect(names.has(expected), `missing index: ${expected}`).toBe(true)
      }

      const ver = await rawClient.execute({
        sql: `SELECT value FROM system_settings WHERE key = ?`,
        args: [AGENT_SCHEMA_COMPAT_VERSION_KEY]
      })
      expect(String((ver.rows[0] as { value?: string })?.value ?? '')).toBe(
        AGENT_SCHEMA_COMPAT_VERSION
      )
    } finally {
      await manager.disconnect()
    }
  })

  it('creates composite indexes on shadow_index_v2.db idempotently', async () => {
    const shadowManager = new ShadowIndexConnectionManager()
    await shadowManager.connect(tempDir)
    try {
      const shadowClient = (
        shadowManager as unknown as { _client: { execute: (sql: string) => Promise<any> } }
      )._client
      const shadowIdx = await shadowClient.execute(
        `SELECT name FROM sqlite_master WHERE type = 'index'`
      )
      const shadowNames = new Set(
        (shadowIdx.rows as Array<{ name?: string }>).map((r) => String(r.name ?? ''))
      )
      expect(shadowNames.has('journals_index_vault_id_fav_date_idx')).toBe(true)
      expect(shadowNames.has('journals_index_vault_id_updated_idx')).toBe(true)
    } finally {
      await shadowManager.disconnect()
    }
  })
})
