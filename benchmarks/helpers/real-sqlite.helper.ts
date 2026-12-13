import * as fs from 'node:fs/promises'
import * as os from 'node:os'
import * as path from 'node:path'
import { createClient, type Client } from '@libsql/client'
import { drizzle } from 'drizzle-orm/libsql'
import {
  EMBED_LEDGER_CREATE_SQL,
  EMBED_LEDGER_INDEXES_SQL,
  GRAPH_EDGES_CREATE_SQL,
  GRAPH_INDEXES_SQL,
  GRAPH_NODE_ALIASES_CREATE_SQL,
  GRAPH_NODES_CREATE_SQL,
  MEMORY_EMBEDDINGS_CREATE_SQL,
  MEMORY_EMBEDDINGS_INDEX_SQL,
  MEMORY_EMBEDDINGS_SOURCE_INDEXES_SQL,
  MEMORY_EMBEDDINGS_VAULT_DIM_SOURCE_INDEX_SQL,
  MEMORY_EMBEDDINGS_VAULT_INDEX_SQL,
  ShadowIndexConnectionManager,
  type AppDatabase
} from '@baishou/database'
import { ensureAgentMessagesFtsRowidAligned } from '../../packages/database/src/agent-fts-migration'
import { FTS_SYNC_TRIGGER_STATEMENTS } from '../../packages/database/src/schema/fts'

export interface RealAgentSqliteContext {
  tempDir: string
  dbPath: string
  client: Client
  db: AppDatabase
  executeSql: (sqlText: string, args?: unknown[]) => Promise<{ rows: Record<string, unknown>[] }>
  close: () => Promise<void>
}

export async function createRealAgentSqliteContext(
  prefix = 'baishou-real-agent-db-'
): Promise<RealAgentSqliteContext> {
  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), prefix))
  const dbPath = path.join(tempDir, 'agent.db')
  const client = createClient({ url: `file:${dbPath}` })
  const db = drizzle(client) as unknown as AppDatabase

  await client.execute('PRAGMA foreign_keys = ON')
  await client.execute('PRAGMA journal_mode = WAL')
  // 与桌面 node-sqlite.driver.ts 及移动端 expo.ts 对齐，消除 WAL+FULL 的 fsync 尾延迟噪声
  await client.execute('PRAGMA synchronous = NORMAL')

  await client.execute(`
    CREATE TABLE IF NOT EXISTS system_settings (
      key TEXT PRIMARY KEY NOT NULL,
      value TEXT NOT NULL,
      updated_at INTEGER NOT NULL
    )
  `)

  await client.execute(`
    CREATE TABLE IF NOT EXISTS agent_sessions (
      id TEXT PRIMARY KEY NOT NULL,
      title TEXT NOT NULL DEFAULT '新对话',
      vault_id TEXT NOT NULL,
      assistant_id TEXT,
      is_pinned INTEGER NOT NULL DEFAULT 0,
      system_prompt TEXT,
      mounted_notebook_ids TEXT NOT NULL DEFAULT '',
      instruction_state TEXT,
      provider_id TEXT NOT NULL DEFAULT 'demo-provider',
      model_id TEXT NOT NULL DEFAULT 'demo-model',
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
    CREATE INDEX IF NOT EXISTS idx_agent_sessions_vault_assistant_updated
    ON agent_sessions (vault_id, assistant_id, is_pinned, updated_at)
  `)
  await client.execute(`
    CREATE INDEX IF NOT EXISTS idx_agent_sessions_updated_at
    ON agent_sessions (updated_at)
  `)

  await client.execute(`
    CREATE TABLE IF NOT EXISTS agent_messages (
      id TEXT PRIMARY KEY NOT NULL,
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
  await client.execute(`
    CREATE INDEX IF NOT EXISTS idx_agent_messages_session_order
    ON agent_messages (session_id, order_index)
  `)

  await client.execute(`
    CREATE TABLE IF NOT EXISTS agent_parts (
      id TEXT PRIMARY KEY NOT NULL,
      message_id TEXT NOT NULL REFERENCES agent_messages(id) ON DELETE CASCADE,
      session_id TEXT NOT NULL,
      type TEXT NOT NULL,
      data TEXT,
      created_at INTEGER NOT NULL DEFAULT (unixepoch())
    )
  `)
  await client.execute(`
    CREATE INDEX IF NOT EXISTS idx_agent_parts_message_id
    ON agent_parts (message_id)
  `)
  await client.execute(`
    CREATE INDEX IF NOT EXISTS idx_agent_parts_session_id
    ON agent_parts (session_id)
  `)

  await client.execute(`
    CREATE TABLE IF NOT EXISTS compression_snapshots (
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
    CREATE VIRTUAL TABLE IF NOT EXISTS agent_messages_fts USING fts5(
      part_id UNINDEXED,
      message_id UNINDEXED,
      session_id UNINDEXED,
      content,
      tokenize='unicode61'
    )
  `)

  for (const triggerSql of FTS_SYNC_TRIGGER_STATEMENTS) {
    await client.execute(triggerSql)
  }

  const executeSql = async (
    sqlText: string,
    args?: unknown[]
  ): Promise<{ rows: Record<string, unknown>[] }> => {
    const res = await client.execute({
      sql: sqlText,
      args: (args ?? []) as Array<string | number | null | Uint8Array>
    })
    return { rows: res.rows as unknown as Record<string, unknown>[] }
  }

  await ensureAgentMessagesFtsRowidAligned(executeSql)

  return {
    tempDir,
    dbPath,
    client,
    db,
    executeSql,
    close: async () => {
      client.close()
      await fs.rm(tempDir, { recursive: true, force: true })
    }
  }
}

export async function initExtendedAgentTables(client: Client): Promise<void> {
  await client.execute(MEMORY_EMBEDDINGS_CREATE_SQL)
  await client.execute(MEMORY_EMBEDDINGS_INDEX_SQL)
  await client.execute(MEMORY_EMBEDDINGS_VAULT_INDEX_SQL)
  await client.execute(MEMORY_EMBEDDINGS_VAULT_DIM_SOURCE_INDEX_SQL)
  for (const idxSql of MEMORY_EMBEDDINGS_SOURCE_INDEXES_SQL) {
    await client.execute(idxSql)
  }

  await client.execute(EMBED_LEDGER_CREATE_SQL)
  for (const idxSql of EMBED_LEDGER_INDEXES_SQL) {
    await client.execute(idxSql)
  }

  await client.execute(GRAPH_NODES_CREATE_SQL)
  await client.execute(GRAPH_NODE_ALIASES_CREATE_SQL)
  await client.execute(GRAPH_EDGES_CREATE_SQL)
  for (const idxSql of GRAPH_INDEXES_SQL) {
    await client.execute(idxSql)
  }
}

export interface RealShadowSqliteContext {
  tempDir: string
  manager: ShadowIndexConnectionManager
  db: AppDatabase
  close: () => Promise<void>
}

export async function createRealShadowSqliteContext(
  prefix = 'baishou-real-shadow-db-'
): Promise<RealShadowSqliteContext> {
  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), prefix))
  const manager = new ShadowIndexConnectionManager()
  await manager.connect(tempDir)
  return {
    tempDir,
    manager,
    db: manager.getDb(),
    close: async () => {
      manager.disconnect()
      await fs.rm(tempDir, { recursive: true, force: true })
    }
  }
}
