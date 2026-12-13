import { and, asc, eq, inArray, or, sql, type SQL } from 'drizzle-orm'
import type { AppDatabase } from '../types'
import { agentMessagesTable } from '../schema/agent-messages'
import { agentPartsTable } from '../schema/agent-parts'
import {
  buildSafeFts5MatchExpr,
  escapeLikePattern,
  splitSearchTerms
} from '../utils/fts5-query.util'
import { canUseRawJsonLikePreFilter } from './session.repository.sessions-search'

const UNICODE_ESCAPE_MARKER = '\\u'
const MAX_RECALL_TERMS = 8

type AgentMessageRow = typeof agentMessagesTable.$inferSelect

/**
 * 会话内 `session_recall` 关键词检索：
 * 1) 优先按拆词 FTS5 `OR` + `bm25()` 命中；
 * 2) 不足时补充多词 LIKE `OR`（覆盖附件文件名、未回填历史库与纯子串），
 *    统一使用 `isReasoning IN (0, false, 'false')`。
 */
export async function searchSessionMessagesForRecallByKeyword(params: {
  db: AppDatabase
  sessionId: string
  keyword: string
  baseFilters: SQL[]
  timeFilters: SQL[]
  startBound?: Date | 'invalid' | null
  endBound?: Date | 'invalid' | null
  limit: number
}): Promise<AgentMessageRow[]> {
  const { db, sessionId, keyword, baseFilters, timeFilters, startBound, endBound, limit } = params
  const terms = splitSearchTerms(keyword, MAX_RECALL_TERMS)
  const activeTerms = terms.length > 0 ? terms : [keyword]

  const matchedIdsOrdered: string[] = []
  const seenIds = new Set<string>()

  const ftsExpr = buildSafeFts5MatchExpr(keyword, 'OR')
  if (ftsExpr && typeof (db as { all?: unknown }).all === 'function') {
    try {
      const startSec =
        startBound && startBound !== 'invalid' ? Math.floor(startBound.getTime() / 1000) : null
      const endSec =
        endBound && endBound !== 'invalid' ? Math.floor(endBound.getTime() / 1000) : null
      const ftsRows = (await db.all(sql`
        SELECT
          fts.message_id AS message_id,
          bm25(agent_messages_fts) AS fts_rank,
          m.order_index AS order_index
        FROM agent_messages_fts fts
        CROSS JOIN agent_messages m ON m.id = fts.message_id
        WHERE agent_messages_fts MATCH ${ftsExpr}
          AND m.session_id = ${sessionId}
          AND m.is_summary = 0
          AND m.role IN ('user', 'assistant')
          ${startSec !== null ? sql`AND m.created_at >= ${startSec}` : sql``}
          ${endSec !== null ? sql`AND m.created_at <= ${endSec}` : sql``}
        ORDER BY fts_rank ASC, m.order_index ASC
        LIMIT ${limit * 4}
      `)) as Array<{ message_id?: string }>
      for (const row of ftsRows) {
        if (row.message_id && !seenIds.has(row.message_id)) {
          seenIds.add(row.message_id)
          matchedIdsOrdered.push(row.message_id)
          if (matchedIdsOrdered.length >= limit) break
        }
      }
    } catch {
      // FTS 不可用时平滑回退到多词 LIKE
    }
  }

  let hydratedFts: AgentMessageRow[] = []
  if (matchedIdsOrdered.length > 0) {
    const ftsMsgRows = await db
      .select()
      .from(agentMessagesTable)
      .where(and(...baseFilters, ...timeFilters, inArray(agentMessagesTable.id, matchedIdsOrdered)))
    const byId = new Map(ftsMsgRows.map((row) => [row.id, row]))
    hydratedFts = matchedIdsOrdered
      .map((id) => byId.get(id))
      .filter((row): row is AgentMessageRow => Boolean(row))
  }

  if (hydratedFts.length >= limit) {
    return hydratedFts.slice(0, limit)
  }

  const patterns = activeTerms.map(escapeLikePattern)
  const canPreFilter = activeTerms.every((t) => canUseRawJsonLikePreFilter(t))
  const preFilterCond = canPreFilter
    ? or(
        ...patterns.map((p) => sql`${agentPartsTable.data} LIKE ${p} ESCAPE '\\'`),
        sql`instr(${agentPartsTable.data}, ${UNICODE_ESCAPE_MARKER}) > 0`
      )
    : undefined

  const textTermCond = or(
    ...patterns.map(
      (p) => sql`json_extract(${agentPartsTable.data}, '$.text') LIKE ${p} ESCAPE '\\'`
    )
  )
  const attachTermCond = or(
    ...patterns.flatMap((p) => [
      sql`json_extract(${agentPartsTable.data}, '$.textContent') LIKE ${p} ESCAPE '\\'`,
      sql`json_extract(${agentPartsTable.data}, '$.fileName') LIKE ${p} ESCAPE '\\'`,
      sql`json_extract(${agentPartsTable.data}, '$.name') LIKE ${p} ESCAPE '\\'`
    ])
  )

  const matched = await db
    .select({ message: agentMessagesTable })
    .from(agentMessagesTable)
    .innerJoin(agentPartsTable, eq(agentMessagesTable.id, agentPartsTable.messageId))
    .where(
      and(
        ...baseFilters,
        ...timeFilters,
        ...(preFilterCond ? [preFilterCond] : []),
        or(
          and(
            eq(agentPartsTable.type, 'text'),
            sql`COALESCE(json_extract(${agentPartsTable.data}, '$.isReasoning'), 0) IN (0, false, 'false')`,
            textTermCond
          ),
          and(inArray(agentPartsTable.type, ['attachment', 'image']), attachTermCond)
        )
      )
    )
    .orderBy(asc(agentMessagesTable.orderIndex))
    .limit(limit * 4)

  const combined: AgentMessageRow[] = [...hydratedFts]
  const combinedSeen = new Set(hydratedFts.map((m) => m.id))
  for (const item of matched) {
    if (combinedSeen.has(item.message.id)) continue
    combinedSeen.add(item.message.id)
    combined.push(item.message)
    if (combined.length >= limit) break
  }

  return combined
}
