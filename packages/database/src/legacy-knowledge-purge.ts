import { sql } from 'drizzle-orm'
import type { ISqlExecutor } from '@baishou/shared'
import type { AppDatabase } from './types'
import { notifySystemSettingsExternalMutation } from './repositories/settings.repository'

export const KNOWLEDGE_DB_FILENAME = 'knowledge.db'

type LegacyPurgeDbHandle =
  | ISqlExecutor
  | AppDatabase
  | {
      execute?: (stmt: { sql: string; args?: Array<string | number | null> }) => Promise<unknown>
      runAsync?: (query: string, params: Array<string | number | null>) => Promise<unknown>
      run?: (query: unknown) => unknown
    }

async function execParameterized(
  db: LegacyPurgeDbHandle,
  statement: string,
  args: Array<string | number> = []
): Promise<void> {
  const handle = db as {
    execute?: (stmt: { sql: string; args?: Array<string | number> }) => Promise<unknown>
    runAsync?: (query: string, params?: Array<string | number>) => Promise<unknown>
    run?: (query: unknown) => unknown
  }
  if (typeof handle.execute === 'function') {
    await handle.execute({ sql: statement, args })
    return
  }
  if (typeof handle.runAsync === 'function') {
    await handle.runAsync(statement, args)
    return
  }
  if (typeof handle.run === 'function') {
    if (args.length === 0) {
      await handle.run(sql.raw(statement))
      return
    }
    const parts = statement.split('?')
    const chunks = [sql.raw(parts[0] ?? '')]
    for (let i = 0; i < args.length; i += 1) {
      chunks.push(sql`${args[i]}`)
      chunks.push(sql.raw(parts[i + 1] ?? ''))
    }
    await handle.run(sql.join(chunks))
  }
}

const LEGACY_KNOWLEDGE_VAULT_TABLES = [
  'notebook_graph_edges',
  'notebook_graph_aliases',
  'notebook_graph_nodes',
  'knowledge_ingest_jobs',
  'knowledge_chunks',
  'knowledge_embed_ledger',
  'knowledge_sources',
  'notebooks'
] as const

/**
 * Tier 3 轻量兼容清理壳：幂等清理主库与历史 knowledge.db 中遗留配置与索引记录。
 */
export async function purgeLegacyKnowledgeVaultRows(
  db: LegacyPurgeDbHandle,
  vaultId?: string
): Promise<void> {
  if (!db || typeof db !== 'object') return
  const trimmedVaultId = vaultId?.trim()

  const runIgnoreMissingTable = async (statement: string, args: Array<string | number> = []) => {
    try {
      await execParameterized(db, statement, args)
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      if (/no such table/i.test(msg)) return
      throw err
    }
  }

  await runIgnoreMissingTable(
    `DELETE FROM system_settings WHERE key = 'knowledge_config' OR key LIKE 'knowledge_%'`
  )
  notifySystemSettingsExternalMutation()

  if (trimmedVaultId) {
    await runIgnoreMissingTable(
      `DELETE FROM embed_ledger WHERE source_type = 'knowledge' AND vault_id = ?`,
      [trimmedVaultId]
    )
    await runIgnoreMissingTable(
      `DELETE FROM memory_embeddings WHERE source_type = 'knowledge' AND vault_id = ?`,
      [trimmedVaultId]
    )
    for (const table of LEGACY_KNOWLEDGE_VAULT_TABLES) {
      await runIgnoreMissingTable(`DELETE FROM "${table}" WHERE vault_id = ?`, [trimmedVaultId])
    }
  } else {
    await runIgnoreMissingTable(`DELETE FROM embed_ledger WHERE source_type = 'knowledge'`)
    await runIgnoreMissingTable(`DELETE FROM memory_embeddings WHERE source_type = 'knowledge'`)
    for (const table of LEGACY_KNOWLEDGE_VAULT_TABLES) {
      await runIgnoreMissingTable(`DELETE FROM "${table}"`)
    }
  }
}
