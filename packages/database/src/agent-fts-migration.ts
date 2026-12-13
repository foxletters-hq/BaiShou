import { logger } from '@baishou/shared'
import { FTS_SYNC_TRIGGER_STATEMENTS } from './schema/fts'
import { ensureSystemSettingsTable } from './migration.service.schema'
import type { MigrationSqlExecutor } from './migration.service.types'
import { notifySystemSettingsExternalMutation } from './repositories/settings.repository'
import { extractIndexableAgentPartFtsContent } from './utils/agent-messages-fts.util'

export const AGENT_FTS_ROWID_SYNC_VERSION_KEY = '__agent_fts_rowid_sync_version'
/** v3：应用层 CJK 拆字写入（覆盖 text 与 attachment.textContent），保留 AFTER DELETE 触发器 */
export const AGENT_FTS_ROWID_SYNC_VERSION = 'v3'

const AGENT_FTS_TRIGGER_NAMES = [
  'agent_parts_fts_insert',
  'agent_parts_fts_update',
  'agent_parts_fts_delete'
] as const

const BACKFILL_READ_BATCH = 500
const BACKFILL_INSERT_BATCH = 200

const INDEXABLE_AGENT_PART_PREDICATE = `
  (
    p.type = 'text'
    AND COALESCE(json_extract(p.data, '$.isReasoning'), 0) IN (0, false, 'false')
    AND LENGTH(TRIM(COALESCE(json_extract(p.data, '$.text'), ''))) > 0
  ) OR (
    p.type = 'attachment'
    AND LENGTH(TRIM(COALESCE(json_extract(p.data, '$.textContent'), ''))) > 0
  )
`

const EXPECTED_INDEXABLE_PARTS_COUNT_SQL = `
  SELECT COUNT(*) AS cnt
  FROM agent_parts p
  WHERE ${INDEXABLE_AGENT_PART_PREDICATE}
`

const HAS_ANY_INDEXABLE_PART_SQL = `
  SELECT 1 AS missing
  FROM agent_parts p
  WHERE ${INDEXABLE_AGENT_PART_PREDICATE}
  LIMIT 1
`

const HAS_INDEXABLE_PART_AFTER_ROWID_SQL = `
  SELECT 1 AS missing
  FROM agent_parts p
  WHERE p.rowid > ?
    AND (${INDEXABLE_AGENT_PART_PREDICATE})
  LIMIT 1
`

const HAS_INDEXABLE_PART_BEFORE_ROWID_SQL = `
  SELECT 1 AS missing
  FROM agent_parts p
  WHERE p.rowid < ?
    AND (${INDEXABLE_AGENT_PART_PREDICATE})
  LIMIT 1
`

async function writeAgentMessagesFtsRowidVersionStamp(
  executeSql: MigrationSqlExecutor
): Promise<void> {
  await executeSql(
    `INSERT INTO system_settings (key, value, updated_at)
     VALUES (?, ?, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
    [AGENT_FTS_ROWID_SYNC_VERSION_KEY, AGENT_FTS_ROWID_SYNC_VERSION, Math.floor(Date.now() / 1000)]
  )
}

async function runInTransaction(
  executeSql: MigrationSqlExecutor,
  fn: () => Promise<void>
): Promise<void> {
  await executeSql('BEGIN')
  try {
    await fn()
    await executeSql('COMMIT')
  } catch (txError) {
    try {
      await executeSql('ROLLBACK')
    } catch {
      // ignore rollback error
    }
    throw txError
  }
}

async function recreateAgentFtsTriggers(executeSql: MigrationSqlExecutor): Promise<void> {
  for (const triggerName of AGENT_FTS_TRIGGER_NAMES) {
    await executeSql(`DROP TRIGGER IF EXISTS ${triggerName}`)
  }
  for (const statement of FTS_SYNC_TRIGGER_STATEMENTS) {
    await executeSql(statement)
  }
}

/**
 * 分批将 `agent_parts` 经 CJK 拆字写入 `agent_messages_fts`：
 * - `fullRebuild: true`：全量扫 `agent_parts`（配合外层事务 `DELETE FROM agent_messages_fts` 重建）；
 * - `fullRebuild: false`（默认增量补齐）：按 `WHERE NOT EXISTS (SELECT 1 FROM agent_messages_fts f WHERE f.rowid = p.rowid)`
 *   填补全部缺失行，彻底根除归档导入后 `LIMIT 1` 竞态早退导致历史消息永久缺索引的问题。
 */
export async function backfillMissingAgentMessagesFts(
  executeSql: MigrationSqlExecutor,
  options?: { fullRebuild?: boolean; batchSize?: number }
): Promise<number> {
  const fullRebuild = options?.fullRebuild === true
  const readBatch = Math.max(1, Math.floor(options?.batchSize ?? BACKFILL_READ_BATCH))
  let lastRowid = 0
  let totalInserted = 0

  for (;;) {
    const missingPredicate = fullRebuild
      ? ''
      : `AND NOT EXISTS (SELECT 1 FROM agent_messages_fts f WHERE f.rowid = p.rowid)`
    const res = await executeSql(
      `SELECT p.rowid AS rowid, p.id AS id, p.message_id AS message_id,
              p.session_id AS session_id, p.type AS type, p.data AS data
       FROM agent_parts p
       WHERE p.rowid > ?
         AND p.type IN ('text', 'attachment')
         ${missingPredicate}
       ORDER BY p.rowid ASC
       LIMIT ?`,
      [lastRowid, readBatch]
    )

    const rows = res.rows
    if (rows.length === 0) break

    let maxRowid = lastRowid
    const toInsert: Array<{
      rowid: number
      partId: string
      messageId: string
      sessionId: string
      content: string
    }> = []

    for (const row of rows) {
      const rowid = Number(row.rowid)
      if (Number.isInteger(rowid) && rowid > maxRowid) {
        maxRowid = rowid
      }
      if (!Number.isInteger(rowid) || rowid <= 0) continue
      const partId = typeof row.id === 'string' ? row.id : ''
      const messageId = typeof row.message_id === 'string' ? row.message_id : ''
      const sessionId = typeof row.session_id === 'string' ? row.session_id : ''
      const partType = typeof row.type === 'string' ? row.type : ''
      if (!partId || !messageId || !sessionId) continue

      const segmented = extractIndexableAgentPartFtsContent(partType, row.data)
      if (!segmented) continue
      toInsert.push({ rowid, partId, messageId, sessionId, content: segmented })
    }

    for (let i = 0; i < toInsert.length; i += BACKFILL_INSERT_BATCH) {
      const slice = toInsert.slice(i, i + BACKFILL_INSERT_BATCH)
      const placeholders = slice.map(() => '(?, ?, ?, ?, ?)').join(', ')
      const args: unknown[] = []
      for (const item of slice) {
        args.push(item.rowid, item.partId, item.messageId, item.sessionId, item.content)
      }
      await executeSql(
        `INSERT OR REPLACE INTO agent_messages_fts(rowid, part_id, message_id, session_id, content)
         VALUES ${placeholders}`,
        args
      )
      totalInserted += slice.length
    }

    if (rows.length < readBatch || maxRowid <= lastRowid) {
      break
    }
    lastRowid = maxRowid
  }

  return totalInserted
}

export async function markAgentMessagesFtsRowidAligned(
  executeSql: MigrationSqlExecutor
): Promise<void> {
  await ensureSystemSettingsTable(executeSql)
  await writeAgentMessagesFtsRowidVersionStamp(executeSql)
  notifySystemSettingsExternalMutation(AGENT_FTS_ROWID_SYNC_VERSION_KEY)
}

/**
 * 校验 `agent_messages_fts.rowid` 与 `agent_parts.rowid` 的映射不变式与覆盖率。
 * - `sampleOnly: true`（冷启动 O(log N) 哨兵）：检查首尾 FTS 记录的 `rowid -> part_id` 映射（捕获 VACUUM 错位与孤立行），
 *   并按 `rowid` 主键索引探测首前/尾后是否存在漏建行（捕获归档导入早退与绕过应用层写入），避免冷启动全表 `json_extract` 扫描持锁；
 * - `sampleOnly: false`（默认全量校验）：核对 `COUNT` + 全表 `LEFT JOIN` 确认无任何缺行或错位行。
 */
export async function verifyAgentMessagesFtsRowidAligned(
  executeSql: MigrationSqlExecutor,
  options?: { sampleOnly?: boolean }
): Promise<boolean> {
  const ftsTable = await executeSql(
    `SELECT name FROM sqlite_master WHERE type='table' AND name='agent_messages_fts'`
  )
  if (ftsTable.rows.length === 0) return true

  const partsTable = await executeSql(
    `SELECT name FROM sqlite_master WHERE type='table' AND name='agent_parts'`
  )
  if (partsTable.rows.length === 0) return true

  if (options?.sampleOnly) {
    const first = await executeSql(
      `SELECT rowid, part_id FROM agent_messages_fts ORDER BY rowid ASC LIMIT 1`
    )
    if (first.rows.length === 0) {
      const anyIndexable = await executeSql(HAS_ANY_INDEXABLE_PART_SQL)
      return anyIndexable.rows.length === 0
    }

    const last = await executeSql(
      `SELECT rowid, part_id FROM agent_messages_fts ORDER BY rowid DESC LIMIT 1`
    )
    const firstRow = first.rows[0]
    const lastRow = last.rows[0] ?? firstRow
    const firstRowid = Number(firstRow?.rowid)
    const lastRowid = Number(lastRow?.rowid)
    const samples = firstRowid === lastRowid ? [firstRow] : [firstRow, lastRow]

    for (const row of samples) {
      const ftsRowid = Number(row?.rowid)
      const partId = typeof row?.part_id === 'string' ? row.part_id : ''
      if (!Number.isFinite(ftsRowid) || !partId) return false
      const matched = await executeSql(`SELECT id FROM agent_parts WHERE rowid = ? LIMIT 1`, [
        ftsRowid
      ])
      if (matched.rows.length === 0 || matched.rows[0]?.id !== partId) {
        return false
      }
    }

    const missingAfter = await executeSql(HAS_INDEXABLE_PART_AFTER_ROWID_SQL, [lastRowid])
    if (missingAfter.rows.length > 0) {
      return false
    }
    const missingBefore = await executeSql(HAS_INDEXABLE_PART_BEFORE_ROWID_SQL, [firstRowid])
    return missingBefore.rows.length === 0
  }

  const [ftsCountRes, expectedCountRes] = await Promise.all([
    executeSql(`SELECT COUNT(*) AS cnt FROM agent_messages_fts`),
    executeSql(EXPECTED_INDEXABLE_PARTS_COUNT_SQL)
  ])
  const ftsCount = Number(ftsCountRes.rows[0]?.cnt ?? 0)
  const expectedCount = Number(expectedCountRes.rows[0]?.cnt ?? 0)
  if (ftsCount !== expectedCount) {
    return false
  }

  const mismatch = await executeSql(
    `SELECT 1 AS mismatched
     FROM agent_messages_fts f
     LEFT JOIN agent_parts p ON p.rowid = f.rowid
     WHERE p.id IS NULL OR p.id != f.part_id
     LIMIT 1`
  )
  return mismatch.rows.length === 0
}

/**
 * 原子重建 `agent_messages_fts` 删除触发器与 `v3` CJK 拆字 `rowid` 对齐索引并刷新版本印记。
 * 供 `VACUUM` 收尾钩子或健康自愈路径直接调用。
 */
export async function rebuildAgentMessagesFtsRowidIndex(
  executeSql: MigrationSqlExecutor
): Promise<boolean> {
  const ftsTable = await executeSql(
    `SELECT name FROM sqlite_master WHERE type='table' AND name='agent_messages_fts'`
  )
  if (ftsTable.rows.length === 0) return false

  const partsTable = await executeSql(
    `SELECT name FROM sqlite_master WHERE type='table' AND name='agent_parts'`
  )
  if (partsTable.rows.length === 0) return false

  await ensureSystemSettingsTable(executeSql)
  await runInTransaction(executeSql, async () => {
    await recreateAgentFtsTriggers(executeSql)
    await executeSql('DELETE FROM agent_messages_fts')
    await backfillMissingAgentMessagesFts(executeSql, { fullRebuild: true })
    await writeAgentMessagesFtsRowidVersionStamp(executeSql)
  })
  notifySystemSettingsExternalMutation(AGENT_FTS_ROWID_SYNC_VERSION_KEY)
  return true
}

/**
 * 一次性幂等迁移与启动自愈：在单个 SQLite 事务内原子升级为 v3（应用层 CJK 拆字 + AFTER DELETE 触发器）、
 * 对齐存量 rowid 并记录版本印记；即使版本印记已匹配，仍通过 COUNT + 首尾哨兵检测缺行或 VACUUM 错位并自动重建。
 */
export async function ensureAgentMessagesFtsRowidAligned(
  executeSql: MigrationSqlExecutor,
  options?: { skipBackfill?: boolean }
): Promise<boolean> {
  try {
    const ftsTable = await executeSql(
      `SELECT name FROM sqlite_master WHERE type='table' AND name='agent_messages_fts'`
    )
    if (ftsTable.rows.length === 0) return false

    const partsTable = await executeSql(
      `SELECT name FROM sqlite_master WHERE type='table' AND name='agent_parts'`
    )
    if (partsTable.rows.length === 0) return false

    const settingsTable = await executeSql(
      `SELECT name FROM sqlite_master WHERE type='table' AND name='system_settings'`
    )
    let stampMatches = false
    if (settingsTable.rows.length > 0) {
      const stamp = await executeSql(`SELECT value FROM system_settings WHERE key = ?`, [
        AGENT_FTS_ROWID_SYNC_VERSION_KEY
      ])
      stampMatches = stamp.rows.length > 0 && stamp.rows[0]?.value === AGENT_FTS_ROWID_SYNC_VERSION
    }

    if (stampMatches) {
      const aligned = await verifyAgentMessagesFtsRowidAligned(executeSql, { sampleOnly: true })
      if (aligned) {
        return false
      }
      logger.warn(
        '[MigrationService] 检测到 agent_messages_fts 覆盖数漂移或 rowid 错位，正在自动重建…'
      )
    }

    const startMs = Date.now()
    if (options?.skipBackfill) {
      await runInTransaction(executeSql, () => recreateAgentFtsTriggers(executeSql))
      return false
    }

    await rebuildAgentMessagesFtsRowidIndex(executeSql)

    logger.info(
      `[MigrationService] Agent FTS v3（CJK 拆字 + rowid 对齐）重建完成 (elapsedMs=${Date.now() - startMs})`
    )
    return true
  } catch (e: unknown) {
    const message = e instanceof Error ? e.message : String(e)
    logger.warn('[MigrationService] Agent FTS rowid 对齐迁移失败（非阻塞）:', message)
    return false
  }
}
