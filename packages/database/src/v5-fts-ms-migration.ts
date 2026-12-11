import { logger } from '@baishou/shared'
import type { MigrationSqlExecutor } from './migration.service.types'
import {
  MEMORIES_FTS_CREATE_SQL,
  SUMMARIES_FTS_CREATE_SQL,
  SUMMARIES_FTS_DELETE_TRIGGER_SQL
} from './schema/fts'
import { segmentCJK } from './utils/fts5-query.util'

/** 10^11 毫秒约对应 1973-03-03；小于该值的正时间戳视为历史秒级 Unix 时间戳 */
export const EPOCH_SECONDS_THRESHOLD = 100_000_000_000

const BACKFILL_BATCH_SIZE = 500

export const MEMORY_EMBEDDINGS_VAULT_CREATED_AT_INDEX_SQL =
  'CREATE INDEX IF NOT EXISTS memory_embeddings_vault_created_at ON memory_embeddings(vault_id, source_created_at DESC)'

/** 将任意 Date / 秒级 / 毫秒级时间戳归一化为整数毫秒 */
export function normalizeEpochToMillis(
  value: number | Date | string | null | undefined,
  fallbackMs: number = Date.now()
): number {
  if (value instanceof Date) {
    const ms = value.getTime()
    return Number.isFinite(ms) ? Math.trunc(ms) : Math.trunc(fallbackMs)
  }
  if (typeof value === 'number' && Number.isFinite(value)) {
    if (value <= 0) return Math.trunc(fallbackMs)
    return value < EPOCH_SECONDS_THRESHOLD ? Math.trunc(value * 1000) : Math.trunc(value)
  }
  if (typeof value === 'string' && value.trim()) {
    const asNum = Number(value)
    if (Number.isFinite(asNum) && asNum > 0) {
      return asNum < EPOCH_SECONDS_THRESHOLD ? Math.trunc(asNum * 1000) : Math.trunc(asNum)
    }
    const parsed = Date.parse(value)
    if (Number.isFinite(parsed)) {
      return Math.trunc(parsed)
    }
  }
  return Math.trunc(fallbackMs)
}

async function tableExists(executeSql: MigrationSqlExecutor, tableName: string): Promise<boolean> {
  const res = await executeSql(
    `SELECT name FROM sqlite_master WHERE type='table' AND name=? LIMIT 1`,
    [tableName]
  )
  return res.rows.length > 0
}

/**
 * v5：幂等建表 `summaries_fts` + 删除触发器，并按 `WHERE NOT EXISTS` 差集回填已有周期总结。
 */
export async function ensureSummariesFts(executeSql: MigrationSqlExecutor): Promise<void> {
  try {
    if (!(await tableExists(executeSql, 'summaries'))) return

    await executeSql(SUMMARIES_FTS_CREATE_SQL)
    await executeSql(`DROP TRIGGER IF EXISTS summaries_fts_delete`)
    await executeSql(SUMMARIES_FTS_DELETE_TRIGGER_SQL)

    let lastId = 0
    for (;;) {
      const batch = await executeSql(
        `SELECT s.id, s.vault_id, s.type, s.start_date, s.end_date, s.content
         FROM summaries s
         WHERE s.id > ?
           AND NOT EXISTS (SELECT 1 FROM summaries_fts f WHERE f.rowid = s.id)
         ORDER BY s.id ASC
         LIMIT ?`,
        [lastId, BACKFILL_BATCH_SIZE]
      )
      if (batch.rows.length === 0) break

      await executeSql('BEGIN')
      try {
        for (const rawRow of batch.rows) {
          const row = rawRow as {
            id?: unknown
            vault_id?: unknown
            type?: unknown
            start_date?: unknown
            end_date?: unknown
            content?: unknown
          }
          const id = Number(row.id)
          if (!Number.isInteger(id)) continue
          if (id > lastId) lastId = id

          const vaultId = String(row.vault_id ?? '').trim()
          const summaryType = String(row.type ?? '').trim()
          const startMs = normalizeEpochToMillis(row.start_date as number | string | null, 0)
          const endMs = normalizeEpochToMillis(row.end_date as number | string | null, startMs)
          const content = String(row.content ?? '')

          await executeSql(
            `INSERT INTO summaries_fts (rowid, vault_id, summary_type, start_date, end_date, content)
             VALUES (?, ?, ?, ?, ?, ?)`,
            [id, vaultId, summaryType, startMs, endMs, segmentCJK(content)]
          )
        }
        await executeSql('COMMIT')
      } catch (txErr) {
        await executeSql('ROLLBACK').catch(() => {})
        throw txErr
      }

      if (batch.rows.length < BACKFILL_BATCH_SIZE) break
    }
  } catch (e: unknown) {
    const msg = e instanceof Error ? e.message : String(e)
    logger.warn('[MigrationService] summaries_fts 初始化/回填失败（非阻塞）:', msg)
  }
}

/**
 * v5：幂等建表 `memories_fts`，并按 `WHERE NOT EXISTS` 差集从 `memory_embeddings` 回填长期记忆。
 */
export async function ensureMemoriesFts(executeSql: MigrationSqlExecutor): Promise<void> {
  try {
    await executeSql(MEMORIES_FTS_CREATE_SQL)
    if (!(await tableExists(executeSql, 'memory_embeddings'))) return

    for (;;) {
      const missingPairs = await executeSql(
        `SELECT DISTINCT m.vault_id, m.source_id
         FROM memory_embeddings m
         WHERE m.source_type IN ('memory', 'manual')
           AND m.vault_id IS NOT NULL AND m.vault_id != ''
           AND m.source_id IS NOT NULL AND m.source_id != ''
           AND NOT EXISTS (
             SELECT 1 FROM memories_fts f
             WHERE f.memory_id = m.source_id AND f.vault_id = m.vault_id
           )
         LIMIT ?`,
        [BACKFILL_BATCH_SIZE]
      )
      if (missingPairs.rows.length === 0) break

      await executeSql('BEGIN')
      try {
        for (const rawPair of missingPairs.rows) {
          const pair = rawPair as { vault_id?: unknown; source_id?: unknown }
          const vaultId = String(pair.vault_id ?? '').trim()
          const sourceId = String(pair.source_id ?? '').trim()
          if (!vaultId || !sourceId) continue

          const chunksRes = await executeSql(
            `SELECT source_type, chunk_text, COALESCE(source_created_at, created_at) AS ts
             FROM memory_embeddings
             WHERE vault_id = ? AND source_id = ? AND source_type IN ('memory', 'manual')
             ORDER BY chunk_index ASC, id ASC`,
            [vaultId, sourceId]
          )
          if (chunksRes.rows.length === 0) continue

          const first = chunksRes.rows[0] as { source_type?: unknown; ts?: unknown }
          const sourceType = String(first.source_type ?? 'memory').trim() || 'memory'
          const createdAtMs = normalizeEpochToMillis(first.ts as number | string | null)
          const rawText = (chunksRes.rows as Array<Record<string, unknown>>)
            .map((r) => String(r.chunk_text ?? ''))
            .filter((t) => t.length > 0)
            .join('\n')

          await executeSql(
            `INSERT INTO memories_fts (memory_id, vault_id, source_type, created_at, raw_text, content)
             VALUES (?, ?, ?, ?, ?, ?)`,
            [sourceId, vaultId, sourceType, createdAtMs, rawText, segmentCJK(rawText)]
          )
        }
        await executeSql('COMMIT')
      } catch (txErr) {
        await executeSql('ROLLBACK').catch(() => {})
        throw txErr
      }

      if (missingPairs.rows.length < BACKFILL_BATCH_SIZE) break
    }
  } catch (e: unknown) {
    const msg = e instanceof Error ? e.message : String(e)
    logger.warn('[MigrationService] memories_fts 初始化/回填失败（非阻塞）:', msg)
  }
}

/**
 * v5（P2-3）：幂等将 `memory_embeddings` 存量秒级时间戳升级为毫秒级，
 * 并补建 `(vault_id, source_created_at DESC)` 覆盖索引，让范围查询与排序直接命中索引。
 */
export async function ensureMemoryEmbeddingsMillisTimestamps(
  executeSql: MigrationSqlExecutor
): Promise<void> {
  try {
    if (!(await tableExists(executeSql, 'memory_embeddings'))) return

    await executeSql(
      `UPDATE memory_embeddings
       SET source_created_at = source_created_at * 1000
       WHERE source_created_at IS NOT NULL
         AND source_created_at > 0
         AND source_created_at < ?`,
      [EPOCH_SECONDS_THRESHOLD]
    )
    await executeSql(
      `UPDATE memory_embeddings
       SET created_at = created_at * 1000
       WHERE created_at IS NOT NULL
         AND created_at > 0
         AND created_at < ?`,
      [EPOCH_SECONDS_THRESHOLD]
    )
    await executeSql(MEMORY_EMBEDDINGS_VAULT_CREATED_AT_INDEX_SQL)
  } catch (e: unknown) {
    const msg = e instanceof Error ? e.message : String(e)
    logger.warn('[MigrationService] memory_embeddings 毫秒时间戳升级/建索引失败（非阻塞）:', msg)
  }
}

/** v5 兼容性基础设施入口（严格幂等，可重复执行） */
export async function ensureV5FtsAndMsTimestamps(executeSql: MigrationSqlExecutor): Promise<void> {
  await ensureMemoryEmbeddingsMillisTimestamps(executeSql)
  await ensureSummariesFts(executeSql)
  await ensureMemoriesFts(executeSql)
}
