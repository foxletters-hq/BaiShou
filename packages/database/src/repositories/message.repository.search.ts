import { and, asc, desc, eq, gte, inArray, lte, or, sql } from 'drizzle-orm'
import type { AppDatabase } from '../types'
import { agentMessagesTable } from '../schema/agent-messages'
import { agentPartsTable } from '../schema/agent-parts'
import { agentSessionsTable } from '../schema/agent-sessions'
import {
  buildSafeFts5MatchExpr,
  cleanSegmentedSnippet,
  escapeLikePattern,
  splitSearchTerms
} from '../utils/fts5-query.util'
import { resolveLocalCalendarDayRange } from './message.repository.date-range'
import { extractImageAttachmentFromPart, MessageRecallOps } from './message.repository.recall'
import { canUseRawJsonLikePreFilter } from './session.repository.sessions-search'

export * from './message.repository.recall'

const UNICODE_ESCAPE_MARKER = '\\u'
const MAX_SEARCH_TERMS = 8

export interface KeywordMessageSearchRow {
  messageId: string
  sessionId?: string
  orderIndex?: number
  role: string
  content: string
  sessionTitle: string
  createdAt: Date
  imageFileNames?: string[]
  /** 内部排序分（不暴露给调用方，仅多词排序阶段使用） */
  _rankScore?: number
}

/** 只把非推理、正文非空的 text part 视为可检索内容（兼容 boolean/number/string 'false'）。 */
export function isNonReasoningTextPart() {
  return and(
    eq(agentPartsTable.type, 'text'),
    sql`COALESCE(json_extract(${agentPartsTable.data}, '$.isReasoning'), 0) IN (0, false, 'false')`,
    sql`LENGTH(TRIM(COALESCE(json_extract(${agentPartsTable.data}, '$.text'), ''))) > 0`
  )
}

function countMatchedTermsInText(text: string, terms: readonly string[]): number {
  if (!text || terms.length === 0) return 0
  const lower = text.toLowerCase()
  let count = 0
  for (const term of terms) {
    if (lower.includes(term.toLowerCase())) count += 1
  }
  return count
}

export class MessageSearchOps {
  readonly recall: MessageRecallOps

  constructor(private readonly db: AppDatabase) {
    this.recall = new MessageRecallOps(db)
  }

  /**
   * 跨会话关键词搜索。必须带 vaultId（fail-closed），JOIN agent_sessions 过滤本仓。
   * 多词查询按空白拆词走 FTS5 `OR` + `bm25()`，不足时 LIKE 多词 `OR` 按命中词数降序兜底。
   */
  async searchMessagesByKeyword(
    keyword: string,
    limit: number = 10,
    vaultId?: string | null,
    options?: { startDate?: string; endDate?: string; sessionId?: string }
  ): Promise<KeywordMessageSearchRow[]> {
    const trimmed = keyword.trim()
    const scopedVaultId = String(vaultId ?? '').trim()
    const sessionId = options?.sessionId?.trim()
    if (!trimmed || !scopedVaultId) return []
    const dateRange = resolveLocalCalendarDayRange(options?.startDate, options?.endDate)
    const terms = splitSearchTerms(trimmed, MAX_SEARCH_TERMS)

    const ftsResults = await this.searchMessagesViaFts(
      trimmed,
      limit,
      scopedVaultId,
      dateRange,
      sessionId
    )
    const likeResults =
      ftsResults.length >= limit
        ? []
        : await this.searchMessagesViaLike(
            trimmed,
            limit - ftsResults.length,
            scopedVaultId,
            dateRange,
            sessionId
          )

    const seen = new Set<string>()
    const merged: KeywordMessageSearchRow[] = []

    for (const r of [...ftsResults, ...likeResults]) {
      const key = r.messageId ? String(r.messageId) : `${r.sessionTitle}_${r.role}_${r.content}`
      if (seen.has(key)) continue
      seen.add(key)
      merged.push(r)
    }

    const useRelevanceSort = terms.length > 1
    merged.sort((a, b) => {
      if (useRelevanceSort) {
        const scoreA = a._rankScore ?? 1000
        const scoreB = b._rankScore ?? 1000
        if (scoreA !== scoreB) return scoreA - scoreB
      }
      const timeA = a.createdAt instanceof Date ? a.createdAt.getTime() : Number(a.createdAt || 0)
      const timeB = b.createdAt instanceof Date ? b.createdAt.getTime() : Number(b.createdAt || 0)
      return timeB - timeA
    })

    const topHits = merged.slice(0, limit).map(({ _rankScore: _ignored, ...rest }) => rest)
    await this.attachImageFileNames(topHits)
    return topHits
  }

  private async attachImageFileNames(rows: KeywordMessageSearchRow[]): Promise<void> {
    const messageIds = rows
      .map((r) => (typeof r.messageId === 'string' ? r.messageId : ''))
      .filter(Boolean)
    if (messageIds.length === 0) return

    const attachmentParts = await this.db
      .select()
      .from(agentPartsTable)
      .where(
        and(
          inArray(agentPartsTable.messageId, messageIds),
          inArray(agentPartsTable.type, ['attachment', 'image'])
        )
      )
      .orderBy(asc(agentPartsTable.createdAt))

    const namesByMessageId = new Map<string, string[]>()
    for (const part of attachmentParts) {
      const extracted = extractImageAttachmentFromPart(part.sessionId, part.messageId, part)
      if (!extracted) continue
      const list = namesByMessageId.get(part.messageId) ?? []
      if (!list.includes(extracted.fileName)) {
        list.push(extracted.fileName)
      }
      namesByMessageId.set(part.messageId, list)
    }

    for (const row of rows) {
      const names = row.messageId ? namesByMessageId.get(row.messageId) : undefined
      if (names && names.length > 0) {
        row.imageFileNames = names
      }
    }
  }

  private async searchMessagesViaFts(
    keyword: string,
    limit: number,
    vaultId: string,
    dateRange?: { start: Date; end: Date } | null,
    sessionId?: string
  ): Promise<KeywordMessageSearchRow[]> {
    const ftsMatchExpr = buildSafeFts5MatchExpr(keyword, 'OR')
    if (!ftsMatchExpr) return []

    try {
      const ftsMatch = sql`
        SELECT
          fts.message_id as message_id,
          snippet(agent_messages_fts, 3, '', '', '...', 160) as snippet,
          bm25(agent_messages_fts) as fts_rank,
          m.session_id as session_id,
          m.order_index as order_index,
          m.role as role,
          m.created_at as created_at,
          s.title as session_title
        FROM agent_messages_fts fts
        CROSS JOIN agent_messages m ON m.id = fts.message_id
        CROSS JOIN agent_sessions s ON s.id = m.session_id
        WHERE agent_messages_fts MATCH ${ftsMatchExpr}
          AND s.vault_id = ${vaultId}
          ${sessionId ? sql`AND m.session_id = ${sessionId}` : sql``}
          ${
            dateRange
              ? sql`AND m.created_at >= ${Math.floor(dateRange.start.getTime() / 1000)}
                    AND m.created_at <= ${Math.floor(dateRange.end.getTime() / 1000)}`
              : sql``
          }
        ORDER BY fts_rank ASC, m.created_at DESC
        LIMIT ${limit * 3}
      `
      const ftsRows = (await this.db.all(ftsMatch)) as Array<{
        message_id: string
        snippet: string
        fts_rank?: number
        session_id?: string
        order_index?: number
        role?: string
        created_at?: number | Date
        session_title?: string
      }>
      if (ftsRows.length === 0) return []

      const seen = new Set<string>()
      const results: KeywordMessageSearchRow[] = []

      for (const row of ftsRows) {
        if (seen.has(row.message_id)) continue
        seen.add(row.message_id)

        if (!row.role) continue
        const rawCreated = row.created_at
        const createdNum =
          rawCreated instanceof Date ? rawCreated.getTime() : Number(rawCreated ?? 0)
        const createdMs = createdNum > 0 && createdNum < 1e12 ? createdNum * 1000 : createdNum
        if (dateRange) {
          if (createdMs < dateRange.start.getTime() || createdMs > dateRange.end.getTime()) {
            continue
          }
        }

        results.push({
          messageId: row.message_id,
          sessionId: row.session_id,
          orderIndex: typeof row.order_index === 'number' ? row.order_index : undefined,
          role: row.role,
          content: cleanSegmentedSnippet(row.snippet),
          sessionTitle: row.session_title ?? '',
          createdAt: rawCreated instanceof Date ? rawCreated : new Date(createdMs),
          _rankScore: Number(row.fts_rank ?? 0)
        })

        if (results.length >= limit) break
      }

      return results
    } catch {
      return []
    }
  }

  private async searchMessagesViaLike(
    keyword: string,
    limit: number,
    vaultId: string,
    dateRange?: { start: Date; end: Date } | null,
    sessionId?: string
  ): Promise<KeywordMessageSearchRow[]> {
    const terms = splitSearchTerms(keyword, MAX_SEARCH_TERMS)
    const activeTerms = terms.length > 0 ? terms : [keyword]
    const patterns = activeTerms.map(escapeLikePattern)

    const canPreFilter = activeTerms.every((t) => canUseRawJsonLikePreFilter(t))
    const rawPreFilter = canPreFilter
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
      ...patterns.map(
        (p) => sql`json_extract(${agentPartsTable.data}, '$.textContent') LIKE ${p} ESCAPE '\\'`
      )
    )

    const rows = await this.db
      .select({
        messageId: agentMessagesTable.id,
        sessionId: agentMessagesTable.sessionId,
        orderIndex: agentMessagesTable.orderIndex,
        role: agentMessagesTable.role,
        content: agentPartsTable.data,
        partType: agentPartsTable.type,
        createdAt: agentMessagesTable.createdAt,
        sessionTitle: agentSessionsTable.title
      })
      .from(agentMessagesTable)
      .innerJoin(agentPartsTable, eq(agentMessagesTable.id, agentPartsTable.messageId))
      .innerJoin(agentSessionsTable, eq(agentMessagesTable.sessionId, agentSessionsTable.id))
      .where(
        and(
          eq(agentSessionsTable.vaultId, vaultId),
          ...(sessionId ? [eq(agentMessagesTable.sessionId, sessionId)] : []),
          ...(dateRange
            ? [
                gte(agentMessagesTable.createdAt, dateRange.start),
                lte(agentMessagesTable.createdAt, dateRange.end)
              ]
            : []),
          ...(rawPreFilter ? [rawPreFilter] : []),
          or(
            and(
              eq(agentPartsTable.type, 'text'),
              textTermCond,
              sql`COALESCE(json_extract(${agentPartsTable.data}, '$.isReasoning'), 0) IN (0, false, 'false')`,
              sql`LENGTH(TRIM(COALESCE(json_extract(${agentPartsTable.data}, '$.text'), ''))) > 0`
            ),
            and(eq(agentPartsTable.type, 'attachment'), attachTermCond)
          )
        )
      )
      .orderBy(desc(agentMessagesTable.createdAt))
      .limit(Math.max(limit * 6, 40))

    const seen = new Set<string>()
    const results: KeywordMessageSearchRow[] = []

    for (const r of rows) {
      if (seen.has(r.messageId)) continue
      seen.add(r.messageId)

      const data = r.content as { text?: unknown; textContent?: unknown } | null
      const snippet =
        r.partType === 'attachment'
          ? typeof data?.textContent === 'string'
            ? data.textContent
            : ''
          : typeof data?.text === 'string'
            ? data.text
            : ''
      const matchedCount = countMatchedTermsInText(snippet, activeTerms)

      results.push({
        messageId: r.messageId,
        sessionId: r.sessionId,
        orderIndex: r.orderIndex,
        role: r.role,
        content: snippet,
        sessionTitle: r.sessionTitle,
        createdAt: r.createdAt,
        _rankScore: 1000 - matchedCount
      })
    }

    if (activeTerms.length > 1) {
      results.sort((a, b) => {
        const scoreDiff = (a._rankScore ?? 1000) - (b._rankScore ?? 1000)
        if (scoreDiff !== 0) return scoreDiff
        const timeA = a.createdAt instanceof Date ? a.createdAt.getTime() : Number(a.createdAt || 0)
        const timeB = b.createdAt instanceof Date ? b.createdAt.getTime() : Number(b.createdAt || 0)
        return timeB - timeA
      })
    }

    return results.slice(0, limit)
  }
}
