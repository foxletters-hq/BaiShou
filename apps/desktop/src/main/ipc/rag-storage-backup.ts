import i18n from 'i18next'
import { memoryEmbeddingsTable } from '@baishou/database-desktop'
import { deriveLegacyVaultId, logger, mapMigrationBackupRow } from '@baishou/shared'
import { sql } from 'drizzle-orm'
import { getAppDb } from '../db'
import { resolveActiveVaultId } from './vault.ipc'
import {
  BACKUP_TABLE,
  ROLLBACK_TABLE,
  SAFETY_BACKUP_TABLE,
  isSafetyBackupTableName,
  parseSafetyBackupCreatedAt,
  withEmbeddingWriteLock
} from './rag-storage.util'

type CountRow = { c?: number | string }
type TableNameRow = { name?: string }
type TableInfoRow = { name?: string }
type ExportEmbeddingRow = {
  embedding_id: string
  source_type: string
  source_id: string
  group_id: string
  vault_id: string | null
  chunk_index: number
  chunk_text: string
  metadata_json: string
  dimension: number
  model_id: string
  created_at: number | string | Date
  source_created_at: number | string | Date | null
}

export interface ExportedEmbeddingEntry {
  embeddingId: string
  sourceType: string
  sourceId: string
  groupId: string
  vaultId: string
  chunkIndex: number
  chunkText: string
  metadataJson: string
  dimension: number
  modelId: string
  createdAt: number | string | Date
  sourceCreatedAt: number | string | Date | null
}

function quoteSqliteIdentifier(name: string): string {
  return `"${name.replace(/"/g, '""')}"`
}

function resolveFallbackVaultId(explicitVaultId?: string): string {
  const explicit = explicitVaultId?.trim()
  if (explicit) return explicit
  try {
    const active = resolveActiveVaultId()?.trim()
    if (active) return active
  } catch {
    /* 测试或未初始化环境兜底 */
  }
  return deriveLegacyVaultId('Personal')
}

export async function backupBeforeClear(): Promise<number> {
  const db = getAppDb()

  const countRows = (await db.all(sql`SELECT count(*) as c FROM memory_embeddings`)) as CountRow[]
  const count = Number(countRows[0]?.c ?? 0)
  if (count === 0) return 0

  const timestamp = new Date().toISOString().replace(/[:.]/g, '-')
  const backupTableName = `${SAFETY_BACKUP_TABLE}_${timestamp}`
  const quoted = quoteSqliteIdentifier(backupTableName)

  await db.run(
    sql.raw(`
      CREATE TABLE IF NOT EXISTS ${quoted} AS
      SELECT embedding_id, source_type, source_id, group_id, vault_id, chunk_index, chunk_text,
             metadata_json, embedding, dimension, model_id, created_at, source_created_at
      FROM memory_embeddings
    `)
  )

  logger.info(`[RAG] 安全备份完成: ${count} 条记录 -> ${backupTableName}`)
  return count
}

export async function listSafetyBackups(): Promise<
  Array<{ name: string; count: number; createdAt: string }>
> {
  const db = getAppDb()
  const tables = (await db.all(
    sql`SELECT name FROM sqlite_master WHERE type='table' AND name LIKE ${SAFETY_BACKUP_TABLE + '%'}`
  )) as TableNameRow[]

  const result: Array<{ name: string; count: number; createdAt: string }> = []
  for (const row of tables) {
    const tableName = String(row.name ?? '')
    if (!tableName || !isSafetyBackupTableName(tableName)) continue
    const quoted = quoteSqliteIdentifier(tableName)
    const countRows = (await db.all(sql.raw(`SELECT count(*) as c FROM ${quoted}`))) as CountRow[]
    const count = Number(countRows[0]?.c ?? 0)
    result.push({
      name: tableName,
      count,
      createdAt: parseSafetyBackupCreatedAt(tableName)
    })
  }

  return result.sort((a, b) => b.createdAt.localeCompare(a.createdAt))
}

export async function restoreFromSafetyBackup(
  backupTableName: string,
  fallbackVaultId?: string
): Promise<number> {
  if (!isSafetyBackupTableName(backupTableName)) {
    throw new Error(i18n.t('auto.apps.desktop.src.main.ipc.rag.storage.L208', '无效的备份表名'))
  }
  const db = getAppDb()

  const checkTable = await db.all(
    sql`SELECT name FROM sqlite_master WHERE type='table' AND name=${backupTableName}`
  )
  if (checkTable.length === 0) {
    throw new Error(`备份表 ${backupTableName} 不存在`)
  }

  const quoted = quoteSqliteIdentifier(backupTableName)
  const columns = (await db.all(sql.raw(`PRAGMA table_info(${quoted})`))) as TableInfoRow[]
  const hasVaultIdColumn = columns.some(
    (col) => String(col.name ?? '').toLowerCase() === 'vault_id'
  )
  const activeVaultId = resolveFallbackVaultId(fallbackVaultId)

  await db.run(sql.raw('SAVEPOINT rag_restore_safety_backup_sp'))
  try {
    await db.delete(memoryEmbeddingsTable)

    if (hasVaultIdColumn) {
      await db.run(sql`
        INSERT INTO memory_embeddings (
          embedding_id, source_type, source_id, group_id, vault_id, chunk_index,
          chunk_text, metadata_json, embedding, dimension, model_id,
          created_at, source_created_at
        )
        SELECT embedding_id, source_type, source_id, group_id,
               COALESCE(NULLIF(TRIM(vault_id), ''), ${activeVaultId}),
               chunk_index, chunk_text, metadata_json, embedding, dimension, model_id,
               created_at, source_created_at
        FROM ${sql.raw(quoted)}
      `)
    } else {
      await db.run(sql`
        INSERT INTO memory_embeddings (
          embedding_id, source_type, source_id, group_id, vault_id, chunk_index,
          chunk_text, metadata_json, embedding, dimension, model_id,
          created_at, source_created_at
        )
        SELECT embedding_id, source_type, source_id, group_id, ${activeVaultId},
               chunk_index, chunk_text, metadata_json, embedding, dimension, model_id,
               created_at, source_created_at
        FROM ${sql.raw(quoted)}
      `)
    }

    await db.run(sql.raw('RELEASE rag_restore_safety_backup_sp'))
  } catch (e) {
    try {
      await db.run(sql.raw('ROLLBACK TO rag_restore_safety_backup_sp'))
      await db.run(sql.raw('RELEASE rag_restore_safety_backup_sp'))
    } catch {
      /* ignore */
    }
    throw e
  }

  const countRows = (await db.all(sql`SELECT count(*) as c FROM memory_embeddings`)) as CountRow[]
  const count = Number(countRows[0]?.c ?? 0)
  logger.info(
    `[RAG] 从备份恢复完成: ${count} 条记录 (hasVaultIdColumn=${String(hasVaultIdColumn)})`
  )
  return count
}

export async function deleteSafetyBackup(backupTableName: string): Promise<void> {
  const db = getAppDb()
  if (!isSafetyBackupTableName(backupTableName)) {
    throw new Error(i18n.t('auto.apps.desktop.src.main.ipc.rag.storage.L208', '无效的备份表名'))
  }
  await db.run(sql.raw(`DROP TABLE IF EXISTS ${quoteSqliteIdentifier(backupTableName)}`))
}

export async function exportEmbeddings(): Promise<ExportedEmbeddingEntry[]> {
  const db = getAppDb()
  const rows = (await db.all(sql`
      SELECT embedding_id, source_type, source_id, group_id, vault_id, chunk_index, chunk_text,
             metadata_json, dimension, model_id, created_at, source_created_at
      FROM memory_embeddings
      ORDER BY created_at DESC
    `)) as ExportEmbeddingRow[]

  return rows.map((r) => ({
    embeddingId: r.embedding_id,
    sourceType: r.source_type,
    sourceId: r.source_id,
    groupId: r.group_id,
    vaultId: String(r.vault_id ?? ''),
    chunkIndex: r.chunk_index,
    chunkText: r.chunk_text,
    metadataJson: r.metadata_json,
    dimension: r.dimension,
    modelId: r.model_id,
    createdAt: r.created_at,
    sourceCreatedAt: r.source_created_at
  }))
}

export async function hasMigrationBackupTable(): Promise<boolean> {
  const db = getAppDb()
  const checkTable = await db.all(
    sql`SELECT name FROM sqlite_master WHERE type='table' AND name=${BACKUP_TABLE}`
  )
  return checkTable.length > 0
}

export async function hasMigrationRollbackTable(): Promise<boolean> {
  const db = getAppDb()
  const checkTable = await db.all(
    sql`SELECT name FROM sqlite_master WHERE type='table' AND name=${ROLLBACK_TABLE}`
  )
  return checkTable.length > 0
}

export async function hasPendingMigration(): Promise<boolean> {
  if (!(await hasMigrationBackupTable())) return false

  const db = getAppDb()
  const countRows = (await db.all(
    sql.raw(`SELECT count(*) as c FROM ${BACKUP_TABLE} WHERE is_migrated = 0`)
  )) as CountRow[]
  return Number(countRows[0]?.c ?? 0) > 0
}

export async function createRollbackSnapshot(): Promise<number> {
  const db = getAppDb()
  const countRows = (await db.all(sql`SELECT count(*) as c FROM memory_embeddings`)) as CountRow[]
  const count = Number(countRows[0]?.c ?? 0)
  if (count === 0) return 0

  await db.run(sql.raw(`DROP TABLE IF EXISTS ${ROLLBACK_TABLE}`))
  await db.run(
    sql.raw(`
      CREATE TABLE ${ROLLBACK_TABLE} AS
      SELECT embedding_id, source_type, source_id, group_id, vault_id, chunk_index, chunk_text,
             metadata_json, embedding, dimension, model_id, created_at, source_created_at
      FROM memory_embeddings
    `)
  )
  logger.info(`[RAG] Migration rollback snapshot created: ${count} rows`)
  return count
}

export async function restoreRollbackSnapshot(): Promise<number> {
  const db = getAppDb()
  const checkTable = await db.all(
    sql`SELECT name FROM sqlite_master WHERE type='table' AND name=${ROLLBACK_TABLE}`
  )
  if (checkTable.length === 0) {
    throw new Error(`Rollback snapshot table ${ROLLBACK_TABLE} does not exist`)
  }

  await db.delete(memoryEmbeddingsTable)
  await db.run(
    sql.raw(`
      INSERT INTO memory_embeddings (embedding_id, source_type, source_id, group_id, vault_id, chunk_index,
                                     chunk_text, metadata_json, embedding, dimension, model_id,
                                     created_at, source_created_at)
      SELECT embedding_id, source_type, source_id, group_id, vault_id, chunk_index, chunk_text,
             metadata_json, embedding, dimension, model_id, created_at, source_created_at
      FROM ${ROLLBACK_TABLE}
    `)
  )

  const restoredRows = (await db.all(
    sql`SELECT count(*) as c FROM memory_embeddings`
  )) as CountRow[]
  const count = Number(restoredRows[0]?.c ?? 0)
  logger.info(`[RAG] Migration rollback snapshot restored: ${count} rows`)
  return count
}

export async function dropRollbackSnapshot(): Promise<void> {
  const db = getAppDb()
  await db.run(sql.raw(`DROP TABLE IF EXISTS ${ROLLBACK_TABLE}`))
}

export async function hasRollbackSnapshot(): Promise<boolean> {
  const db = getAppDb()
  const checkTable = await db.all(
    sql`SELECT name FROM sqlite_master WHERE type='table' AND name=${ROLLBACK_TABLE}`
  )
  if (checkTable.length === 0) return false

  const countRows = (await db.all(
    sql.raw(`SELECT count(*) as c FROM ${ROLLBACK_TABLE}`)
  )) as CountRow[]
  return Number(countRows[0]?.c ?? 0) > 0
}

export async function createMigrationBackup(): Promise<number> {
  return withEmbeddingWriteLock(async () => {
    const db = getAppDb()
    await db.run(sql.raw(`DROP TABLE IF EXISTS ${BACKUP_TABLE}`))
    await db.run(
      sql.raw(`
      CREATE TABLE ${BACKUP_TABLE} AS
      SELECT embedding_id, source_type, source_id, group_id, vault_id, chunk_index, chunk_text,
             metadata_json, source_created_at, 0 as is_migrated
      FROM memory_embeddings
    `)
    )
    await db.run(
      sql.raw(`CREATE INDEX IF NOT EXISTS idx_backup_migrated ON ${BACKUP_TABLE}(is_migrated)`)
    )
    const countRows = (await db.all(
      sql.raw(`SELECT count(*) as c FROM ${BACKUP_TABLE}`)
    )) as CountRow[]
    return Number(countRows[0]?.c ?? 0)
  })
}

export async function dropMigrationBackup(): Promise<void> {
  await withEmbeddingWriteLock(async () => {
    const db = getAppDb()
    await db.run(sql.raw(`DROP TABLE IF EXISTS ${BACKUP_TABLE}`))
  })
}

export async function getUnmigratedCount(): Promise<number> {
  try {
    const db = getAppDb()
    const countRows = (await db.all(
      sql.raw(`SELECT count(*) as c FROM ${BACKUP_TABLE} WHERE is_migrated = 0`)
    )) as CountRow[]
    return Number(countRows[0]?.c ?? 0)
  } catch {
    return 0
  }
}

export async function getUnmigratedBackupChunks(): Promise<
  Array<ReturnType<typeof mapMigrationBackupRow>>
> {
  try {
    const db = getAppDb()
    const rows = await db.all(
      sql.raw(`
        SELECT embedding_id, source_type as sourceType, source_id as sourceId, group_id as groupId,
               vault_id as vaultId, chunk_index as chunkIndex, chunk_text as chunkText,
               metadata_json as metadataJson, source_created_at as sourceCreatedAt
        FROM ${BACKUP_TABLE}
        WHERE is_migrated = 0
        LIMIT 50
      `)
    )
    return (rows as Record<string, unknown>[]).map(mapMigrationBackupRow)
  } catch {
    return []
  }
}

export async function markBackupChunkMigrated(embeddingId: string): Promise<void> {
  await withEmbeddingWriteLock(async () => {
    if (!(await hasMigrationBackupTable())) {
      throw new Error(`Migration backup table ${BACKUP_TABLE} is missing`)
    }
    const db = getAppDb()
    await db.run(
      sql`UPDATE ${sql.raw(BACKUP_TABLE)} SET is_migrated = 1 WHERE embedding_id = ${embeddingId}`
    )
  })
}
