import { sql } from 'drizzle-orm'
import { resolveSqlExecutorRawClient } from '../sql-executor.factory'
import { segmentCJK } from './fts5-query.util'

export interface AgentPartFtsInput {
  id: string
  type: string
  data: unknown
}

export interface RawSqlStatement {
  sql: string
  args: unknown[]
}

export const FTS_VALUES_BATCH_SIZE = 200
/** 单条 FTS5 批量 INSERT 累计分词正文上限（约 1MB），防止单条 SQL 绑定参数撑爆移动端 JNI/SQLite */
export const FTS_VALUES_MAX_CHARS_PER_BATCH = 1_000_000
const FTS_DELETE_IN_CHUNK = 350

/** 记录已知存在 `agent_messages_fts` 表的底层连接，避免每次写消息都查 sqlite_master */
const knownFtsAvailableByClient = new WeakMap<object, boolean>()

export function markAgentMessagesFtsAvailable(dbOrClient: unknown, available = true): void {
  const key = resolveSqlExecutorRawClient(dbOrClient)
  if (key) {
    if (available) {
      knownFtsAvailableByClient.set(key, true)
    } else {
      knownFtsAvailableByClient.delete(key)
    }
  }
}

/**
 * 探测底层数据库是否存在 `agent_messages_fts` 表（仅在首次发现存在时缓存 `true`，
 * 允许测试或最小化 schema 跳过 FTS 同步，也允许后续建表后立即生效）。
 */
export async function hasAgentMessagesFtsTable(db: unknown): Promise<boolean> {
  const key = resolveSqlExecutorRawClient(db)
  if (key && knownFtsAvailableByClient.get(key) === true) {
    return true
  }

  try {
    const anyDb = db as {
      all?: (query: ReturnType<typeof sql>) => Promise<Array<Record<string, unknown>>>
      $client?: {
        execute?: (stmt: string) => Promise<{ rows?: Array<Record<string, unknown>> }>
        prepare?: (sqlText: string) => { all: () => Array<Record<string, unknown>> }
        getAllAsync?: (sqlText: string) => Promise<Array<Record<string, unknown>>>
      }
      session?: {
        client?: {
          execute?: (stmt: string) => Promise<{ rows?: Array<Record<string, unknown>> }>
          prepare?: (sqlText: string) => { all: () => Array<Record<string, unknown>> }
          getAllAsync?: (sqlText: string) => Promise<Array<Record<string, unknown>>>
        }
      }
    }
    const checkSql = `SELECT name FROM sqlite_master WHERE type='table' AND name='agent_messages_fts'`
    let rows: Array<Record<string, unknown>> = []

    const rawClient = anyDb?.$client ?? anyDb?.session?.client
    if (rawClient && typeof rawClient.prepare === 'function') {
      rows = rawClient.prepare(checkSql).all()
    } else if (rawClient && typeof rawClient.execute === 'function') {
      const res = await rawClient.execute(checkSql)
      rows = Array.from(res?.rows ?? [])
    } else if (rawClient && typeof rawClient.getAllAsync === 'function') {
      rows = await rawClient.getAllAsync(checkSql)
    } else if (typeof anyDb?.all === 'function') {
      rows = await anyDb.all(sql.raw(checkSql))
    }

    const exists = rows.length > 0
    if (exists && key) {
      knownFtsAvailableByClient.set(key, true)
    }
    return exists
  } catch {
    return false
  }
}

function parsePartDataObject(rawData: unknown): Record<string, unknown> | null {
  if (!rawData) return null
  if (typeof rawData === 'string') {
    const trimmed = rawData.trim()
    if (!trimmed) return null
    try {
      const parsed: unknown = JSON.parse(trimmed)
      return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
        ? (parsed as Record<string, unknown>)
        : null
    } catch {
      return null
    }
  }
  if (typeof rawData === 'object' && !Array.isArray(rawData)) {
    return rawData as Record<string, unknown>
  }
  return null
}

function isReasoningFlagTrue(value: unknown): boolean {
  return value === true || value === 1 || value === 'true' || value === '1'
}

/**
 * 从 `agent_parts` 记录中提取需写入 `agent_messages_fts` 的 CJK 拆字正文：
 * - `type === 'text'`：排除 `isReasoning` 为真值的思考块，取非空 `$.text`；
 * - `type === 'attachment'`：取非空 `$.textContent`，使附件文本解析内容同样命中 FTS5。
 */
export function extractIndexableAgentPartFtsContent(
  partType: string,
  rawData: unknown
): string | null {
  if (partType !== 'text' && partType !== 'attachment') return null
  const data = parsePartDataObject(rawData)
  if (!data) return null

  if (partType === 'text') {
    if (isReasoningFlagTrue(data.isReasoning)) return null
    const text = typeof data.text === 'string' ? data.text.trim() : ''
    if (!text) return null
    const segmented = segmentCJK(text)
    return segmented || null
  }

  const textContent = typeof data.textContent === 'string' ? data.textContent.trim() : ''
  if (!textContent) return null
  const segmented = segmentCJK(textContent)
  return segmented || null
}

/**
 * 为批量插入的 `agent_parts` 生成原子 `rowid` 对齐的 FTS5 写入 SQL：
 * 同时施加条数上限（200 条/批）与估算正文字符上限（1MB/批），单条超大文本独立成单条 SQL，
 * 流式消费输入避免一次性把整场会话的 CJK 分词正文全部攒进内存数组。
 */
export function buildAgentPartsFtsUpsertStatements(
  parts: Iterable<AgentPartFtsInput>
): RawSqlStatement[] {
  const stmts: RawSqlStatement[] = []
  let batchCount = 0
  let batchChars = 0
  let batchArgs: unknown[] = []

  const flushBatch = () => {
    if (batchCount === 0) return
    const tuples = Array.from({ length: batchCount }, () => '(?, ?)').join(', ')
    stmts.push({
      sql: `WITH v(part_id, seg) AS (VALUES ${tuples})
            INSERT OR REPLACE INTO agent_messages_fts(rowid, part_id, message_id, session_id, content)
            SELECT p.rowid, p.id, p.message_id, p.session_id, v.seg
            FROM v
            INNER JOIN agent_parts p ON p.id = v.part_id`,
      args: batchArgs
    })
    batchCount = 0
    batchChars = 0
    batchArgs = []
  }

  for (const part of parts) {
    if (!part.id) continue
    const segmented = extractIndexableAgentPartFtsContent(part.type, part.data)
    if (!segmented) continue

    const segLen = segmented.length
    if (
      batchCount > 0 &&
      (batchCount >= FTS_VALUES_BATCH_SIZE || batchChars + segLen > FTS_VALUES_MAX_CHARS_PER_BATCH)
    ) {
      flushBatch()
    }

    batchArgs.push(part.id, segmented)
    batchCount += 1
    batchChars += segLen

    if (batchCount >= FTS_VALUES_BATCH_SIZE || batchChars >= FTS_VALUES_MAX_CHARS_PER_BATCH) {
      flushBatch()
    }
  }

  flushBatch()
  return stmts
}

/** 在同步事务（better-sqlite3 / expo-sync）内同步写入/更新 `agent_messages_fts` */
export function syncAgentPartsFtsSync(
  tx: { run: (query: ReturnType<typeof sql>) => void },
  parts: readonly AgentPartFtsInput[],
  options?: { deleteExistingIds?: readonly string[] }
): void {
  const deleteIds = options?.deleteExistingIds ?? []
  for (let i = 0; i < deleteIds.length; i += FTS_DELETE_IN_CHUNK) {
    const chunk = deleteIds.slice(i, i + FTS_DELETE_IN_CHUNK)
    const idSql = sql.join(
      chunk.map((id) => sql`${id}`),
      sql`, `
    )
    tx.run(
      sql`DELETE FROM agent_messages_fts WHERE rowid IN (SELECT rowid FROM agent_parts WHERE id IN (${idSql}))`
    )
  }

  for (const part of parts) {
    if (!part.id) continue
    const segmented = extractIndexableAgentPartFtsContent(part.type, part.data)
    if (!segmented) continue
    tx.run(
      sql`INSERT OR REPLACE INTO agent_messages_fts(rowid, part_id, message_id, session_id, content)
          SELECT rowid, id, message_id, session_id, ${segmented}
          FROM agent_parts
          WHERE id = ${part.id}`
    )
  }
}

/** 在异步事务（libsql / expo async）或 Drizzle 实例上同步写入/更新 `agent_messages_fts` */
export async function syncAgentPartsFtsAsync(
  tx: { run: (query: ReturnType<typeof sql>) => Promise<unknown> | unknown },
  parts: readonly AgentPartFtsInput[],
  options?: { deleteExistingIds?: readonly string[] }
): Promise<void> {
  const deleteIds = options?.deleteExistingIds ?? []
  for (let i = 0; i < deleteIds.length; i += FTS_DELETE_IN_CHUNK) {
    const chunk = deleteIds.slice(i, i + FTS_DELETE_IN_CHUNK)
    const idSql = sql.join(
      chunk.map((id) => sql`${id}`),
      sql`, `
    )
    await tx.run(
      sql`DELETE FROM agent_messages_fts WHERE rowid IN (SELECT rowid FROM agent_parts WHERE id IN (${idSql}))`
    )
  }

  for (const part of parts) {
    if (!part.id) continue
    const segmented = extractIndexableAgentPartFtsContent(part.type, part.data)
    if (!segmented) continue
    await tx.run(
      sql`INSERT OR REPLACE INTO agent_messages_fts(rowid, part_id, message_id, session_id, content)
          SELECT rowid, id, message_id, session_id, ${segmented}
          FROM agent_parts
          WHERE id = ${part.id}`
    )
  }
}

/** 插入单条 part 并同事务写入 CJK 拆字 FTS5 索引（供 MessageRepository.createPart 复用） */
export async function insertSingleAgentPartWithFts<TRow>(params: {
  db: {
    insert: (table: unknown) => { values: (val: unknown) => { returning: () => unknown } }
    transaction?: (fn: (tx: unknown) => unknown) => Promise<unknown>
    run: (query: ReturnType<typeof sql>) => Promise<unknown> | unknown
  }
  table: unknown
  rowValues: { id: string; messageId: string; sessionId: string; type: string; data: unknown }
  isSyncTx: boolean
}): Promise<TRow | undefined> {
  const { db, table, rowValues, isSyncTx } = params
  const hasFts = await hasAgentMessagesFtsTable(db)
  const ftsInput: AgentPartFtsInput = {
    id: rowValues.id,
    type: rowValues.type,
    data: rowValues.data
  }

  if (hasFts && isSyncTx && typeof db.transaction === 'function') {
    let inserted: TRow | undefined
    await db.transaction((rawTx) => {
      const tx = rawTx as {
        insert: typeof db.insert
        run: (query: ReturnType<typeof sql>) => void
      }
      const rows = (tx.insert(table).values(rowValues).returning() as { all: () => TRow[] }).all()
      inserted = rows[0]
      syncAgentPartsFtsSync(tx, [ftsInput])
    })
    return inserted
  }

  if (hasFts && typeof db.transaction === 'function') {
    return (await db.transaction(async (rawTx) => {
      const tx = rawTx as {
        insert: typeof db.insert
        run: (query: ReturnType<typeof sql>) => Promise<unknown>
      }
      const rows = await (tx.insert(table).values(rowValues).returning() as Promise<TRow[]>)
      if (rows[0]) {
        await syncAgentPartsFtsAsync(tx, [ftsInput])
      }
      return rows[0]
    })) as TRow | undefined
  }

  const rows = await (db.insert(table).values(rowValues).returning() as Promise<TRow[]>)
  if (rows[0] && hasFts) {
    await syncAgentPartsFtsAsync(db, [ftsInput])
  }
  return rows[0]
}
