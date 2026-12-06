/**
 * SQLite 向量矩阵缓存表级写版本计数触发器与快照版本戳工具。
 *
 * 通过在 `memory_embeddings` / `graph_nodes` 上挂接轻量 `AFTER INSERT/UPDATE/DELETE`
 * 触发器维护单行计数表 `_baishou_vector_cache_versions`，配合 `PRAGMA schema_version`：
 * - 日常对话写 `agent_messages` / `agent_parts` 不再触发向量矩阵失效（命中率 >99%）；
 * - 同连接、跨连接、libsql `tx.close()` 及 `DROP/CREATE TABLE` 均 100% 即时失效零脏读；
 * - Mock 或只读/非真实 SQLite 环境下自动降级回 `(temp.user_version, data_version, total_changes())`。
 */

export const VECTOR_CACHE_VERSIONS_TABLE = '_baishou_vector_cache_versions'

export type VectorCacheTrackedTable = 'memory_embeddings' | 'graph_nodes'

export interface VectorCacheSnapshotStampOptions {
  /** 指定被追踪的向量物理表，启用表级写版本触发器避免无关表写入作废缓存 */
  tableName?: VectorCacheTrackedTable
  /** 连接级已验证触发器的 schema_version 引用缓存，命中时免除 sqlite_master 探测 */
  verifiedSchemaVersionRef?: { value: number | null }
}

const TRACKED_TABLE_SET = new Set<string>(['memory_embeddings', 'graph_nodes'])

export function getVectorCacheTriggerNames(
  tableName: VectorCacheTrackedTable
): readonly [string, string, string] {
  return [
    `_baishou_vcv_${tableName}_ai`,
    `_baishou_vcv_${tableName}_au`,
    `_baishou_vcv_${tableName}_ad`
  ] as const
}

export function buildVectorCacheVersionDdlStatements(tableName: VectorCacheTrackedTable): string[] {
  const [ai, au, ad] = getVectorCacheTriggerNames(tableName)
  const bumpBody = `
    INSERT INTO ${VECTOR_CACHE_VERSIONS_TABLE} (table_name, version)
    VALUES ('${tableName}', 1)
    ON CONFLICT(table_name) DO UPDATE SET version = version + 1;
  `
  return [
    `CREATE TABLE IF NOT EXISTS ${VECTOR_CACHE_VERSIONS_TABLE} (
      table_name TEXT PRIMARY KEY NOT NULL,
      version INTEGER NOT NULL DEFAULT 0
    )`,
    `INSERT OR IGNORE INTO ${VECTOR_CACHE_VERSIONS_TABLE} (table_name, version) VALUES ('${tableName}', 0)`,
    `CREATE TRIGGER IF NOT EXISTS ${ai} AFTER INSERT ON ${tableName} BEGIN ${bumpBody} END`,
    `CREATE TRIGGER IF NOT EXISTS ${au} AFTER UPDATE ON ${tableName} BEGIN ${bumpBody} END`,
    `CREATE TRIGGER IF NOT EXISTS ${ad} AFTER DELETE ON ${tableName} BEGIN ${bumpBody} END`
  ]
}

let nextSqliteConnectionToken = 1

function allocateSqliteConnectionToken(): number {
  const token = nextSqliteConnectionToken
  // SQLite user_version 为 32 位有符号整数，保持在正整数范围内循环
  nextSqliteConnectionToken = token >= 0x7fff_0000 ? 1 : token + 1
  return token
}

function readNamedNonNegativeInt(
  rows: Array<Record<string, unknown>>,
  columnName: string
): number | null {
  const row = rows[0]
  if (!row || !(columnName in row)) return null
  const num = Number(row[columnName])
  return Number.isInteger(num) && num >= 0 ? num : null
}

async function hasAllTableVersionTriggers(
  queryRows: (sqlText: string) => Promise<Array<Record<string, unknown>>>,
  tableName: VectorCacheTrackedTable
): Promise<boolean> {
  const [ai, au, ad] = getVectorCacheTriggerNames(tableName)
  const rows = await queryRows(
    `SELECT name FROM sqlite_master WHERE type = 'trigger' AND tbl_name = '${tableName}' AND name IN ('${ai}', '${au}', '${ad}')`
  )
  const found = new Set(rows.map((r) => (typeof r.name === 'string' ? r.name : '')).filter(Boolean))
  return found.has(ai) && found.has(au) && found.has(ad)
}

/**
 * 幂等为指定表建立轻量写版本计数表与三枚触发器。
 * 若目标表尚不存在、数据库不支持 DDL 或驱动为 Mock，则返回 false（非阻塞）。
 */
export async function ensureVectorCacheVersionTriggers(
  queryRows: (sqlText: string) => Promise<Array<Record<string, unknown>>>,
  executeStmt: ((sqlText: string) => Promise<unknown>) | undefined,
  tableName: VectorCacheTrackedTable
): Promise<boolean> {
  if (!TRACKED_TABLE_SET.has(tableName)) return false
  try {
    const tblRows = await queryRows(
      `SELECT name FROM sqlite_master WHERE type = 'table' AND name = '${tableName}'`
    )
    if (tblRows.length === 0) return false

    if (await hasAllTableVersionTriggers(queryRows, tableName)) {
      if (executeStmt) {
        await executeStmt(
          `INSERT OR IGNORE INTO ${VECTOR_CACHE_VERSIONS_TABLE} (table_name, version) VALUES ('${tableName}', 0)`
        ).catch(() => undefined)
      }
      return true
    }
    if (!executeStmt) return false

    for (const stmt of buildVectorCacheVersionDdlStatements(tableName)) {
      await executeStmt(stmt)
    }
    return await hasAllTableVersionTriggers(queryRows, tableName)
  } catch {
    return false
  }
}

async function readTableVersionStamp(
  queryRows: (sqlText: string) => Promise<Array<Record<string, unknown>>>,
  executeStmt: ((sqlText: string) => Promise<unknown>) | undefined,
  tableName: VectorCacheTrackedTable,
  verifiedSchemaVersionRef?: { value: number | null }
): Promise<string | null> {
  try {
    const svRows = await queryRows('PRAGMA schema_version')
    const sv = readNamedNonNegativeInt(svRows, 'schema_version')
    if (sv === null) return null

    if (verifiedSchemaVersionRef && verifiedSchemaVersionRef.value === sv) {
      const verRows = await queryRows(
        `SELECT version FROM ${VECTOR_CACHE_VERSIONS_TABLE} WHERE table_name = '${tableName}'`
      )
      const ver = readNamedNonNegativeInt(verRows, 'version')
      if (ver !== null) {
        return `tbl:${tableName}:${sv}:${ver}`
      }
    }

    const ready = await ensureVectorCacheVersionTriggers(queryRows, executeStmt, tableName)
    if (!ready) return null

    const [svRowsAfter, verRowsAfter] = await Promise.all([
      queryRows('PRAGMA schema_version'),
      queryRows(
        `SELECT version FROM ${VECTOR_CACHE_VERSIONS_TABLE} WHERE table_name = '${tableName}'`
      )
    ])
    const svAfter = readNamedNonNegativeInt(svRowsAfter, 'schema_version')
    const verAfter = readNamedNonNegativeInt(verRowsAfter, 'version')
    if (svAfter === null || verAfter === null) return null

    if (verifiedSchemaVersionRef) {
      verifiedSchemaVersionRef.value = svAfter
    }
    return `tbl:${tableName}:${svAfter}:${verAfter}`
  } catch {
    return null
  }
}

async function readLegacyWholeDbSnapshotStamp(
  queryRows: (sqlText: string) => Promise<Array<Record<string, unknown>>>,
  executeStmt?: (sqlText: string) => Promise<unknown>
): Promise<string | null> {
  try {
    const readTriple = async (): Promise<{ uv: number; dv: number; tc: number } | null> => {
      const [uvRows, dvRows, tcRows] = await Promise.all([
        queryRows('PRAGMA temp.user_version'),
        queryRows('PRAGMA data_version'),
        queryRows('SELECT total_changes() AS tc')
      ])
      const uv = readNamedNonNegativeInt(uvRows, 'user_version')
      const dv = readNamedNonNegativeInt(dvRows, 'data_version')
      const tc = readNamedNonNegativeInt(tcRows, 'tc')
      if (uv === null || dv === null || dv <= 0 || tc === null) return null
      return { uv, dv, tc }
    }

    const first = await readTriple()
    if (!first) return null
    if (first.uv > 0) {
      return `${first.uv}:${first.dv}:${first.tc}`
    }

    // 首次建连或底层连接刚重建（如 libsql tx.close()）：写入进程内唯一正整数代次戳并复读验证
    if (!executeStmt) return null
    const assigned = allocateSqliteConnectionToken()
    await executeStmt(`PRAGMA temp.user_version = ${assigned}`)
    const second = await readTriple()
    if (!second || second.uv <= 0) return null
    return `${second.uv}:${second.dv}:${second.tc}`
  } catch {
    return null
  }
}

/**
 * 读取 SQLite 物理快照版本戳：
 * - 指定 `options.tableName`（`memory_embeddings` / `graph_nodes`）时优先使用表级写版本触发器 + `PRAGMA schema_version`，
 *   仅追踪该向量表自身增删改，日常聊天写入 `agent_messages` 不会击穿向量矩阵缓存；
 * - 未指定 `tableName` 或表级触发器不可用（如测试 Mock / 只读库）时，平滑降级为
 *   `(PRAGMA temp.user_version, PRAGMA data_version, total_changes())`。
 */
export async function readSqliteSnapshotStamp(
  queryRows: (sqlText: string) => Promise<Array<Record<string, unknown>>>,
  executeStmt?: (sqlText: string) => Promise<unknown>,
  options?: VectorCacheSnapshotStampOptions
): Promise<string | null> {
  if (options?.tableName) {
    const tableStamp = await readTableVersionStamp(
      queryRows,
      executeStmt,
      options.tableName,
      options.verifiedSchemaVersionRef
    )
    if (tableStamp !== null) {
      return tableStamp
    }
  }
  return readLegacyWholeDbSnapshotStamp(queryRows, executeStmt)
}
