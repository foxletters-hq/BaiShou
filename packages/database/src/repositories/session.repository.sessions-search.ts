import { eq, or, sql, and, inArray, notInArray, isNull, type SQL } from 'drizzle-orm'
import {
  DEFAULT_LATTE_ASSISTANT_ID,
  SYSTEM_LATTE_ASSISTANT_ID,
  deriveLegacyVaultId,
  isVaultId
} from '@baishou/shared'
import type { AppDatabase } from '../types'
import { agentSessionsTable } from '../schema/agent-sessions'
import {
  buildSafeFts5MatchExpr,
  escapeLikePattern,
  splitSearchTerms
} from '../utils/fts5-query.util'
import { ensureAgentSessionIndexes } from './session.repository.types'
import type { AgentSessionRow } from './session.repository.sessions'

const MAX_SESSION_SEARCH_TERMS = 8

export function collapsePreviewWhitespace(raw: string, maxChars: number): string {
  const cleaned = raw.replace(/\s+/g, ' ').trim()
  if (!cleaned) return ''
  if (cleaned.length <= maxChars) return cleaned
  return `${cleaned.slice(0, maxChars)}…`
}

export function extractAroundSearchKeyword(raw: string, query: string, maxChars: number): string {
  const cleaned = raw.replace(/\s+/g, ' ').trim()
  if (!cleaned) return ''
  const lowerCleaned = cleaned.toLowerCase()
  const terms = splitSearchTerms(query, MAX_SESSION_SEARCH_TERMS)
  const candidates = terms.length > 0 ? [query.trim(), ...terms] : [query.trim()]

  let bestIdx = -1
  let bestLen = 0
  for (const candidate of candidates) {
    const needle = candidate.toLowerCase()
    if (!needle) continue
    const idx = lowerCleaned.indexOf(needle)
    if (idx !== -1 && (bestIdx === -1 || idx < bestIdx)) {
      bestIdx = idx
      bestLen = needle.length
    }
  }

  if (bestIdx === -1 || cleaned.length <= maxChars) {
    return collapsePreviewWhitespace(cleaned, maxChars)
  }
  const half = Math.max(4, Math.floor((maxChars - bestLen) / 2))
  const start = Math.max(0, bestIdx - half)
  const end = Math.min(cleaned.length, start + maxChars)
  const prefix = start > 0 ? '…' : ''
  const suffix = end < cleaned.length ? '…' : ''
  return `${prefix}${cleaned.slice(start, end)}${suffix}`
}

export function normalizeSessionAssistantId(raw: string | null | undefined): string | undefined {
  const trimmed = raw?.trim()
  if (!trimmed) return undefined
  return trimmed === DEFAULT_LATTE_ASSISTANT_ID ? SYSTEM_LATTE_ASSISTANT_ID : trimmed
}

export function normalizeSessionRow<
  T extends { mountedNotebookIds?: unknown; assistantId?: string | null }
>(row: T): Omit<T, 'mountedNotebookIds'> {
  const { mountedNotebookIds: _ignored, ...rest } = row
  const normalizedAssistantId =
    rest.assistantId != null
      ? (normalizeSessionAssistantId(rest.assistantId) ?? rest.assistantId)
      : rest.assistantId
  return {
    ...rest,
    ...(normalizedAssistantId !== undefined ? { assistantId: normalizedAssistantId } : {})
  }
}

/**
 * 当搜索词不含 JSON 需转义字符（`"`、`\`、ASCII 控制字符）时，
 * 任意满足 `json_extract(data, '$.text') LIKE pattern` 的记录必然满足
 * `data LIKE pattern` 或包含 `\u` 转义；前置短路可对未命中行免除 JSON 解析且保持 100% 语义等价。
 */
export function canUseRawJsonLikePreFilter(query: string): boolean {
  if (!query) return false
  for (let i = 0; i < query.length; i += 1) {
    const code = query.charCodeAt(i)
    if (code < 0x20 || code === 0x22 || code === 0x5c) return false
  }
  return true
}

const UNICODE_ESCAPE_MARKER = '\\u'

export function resolveInsertVaultId(raw: string | undefined): string {
  const value = raw || 'default'
  return isVaultId(value) ? value : deriveLegacyVaultId(value)
}

export async function enrichSessionsWithSnippetsDb(
  db: AppDatabase,
  sessions: AgentSessionRow[],
  searchQuery?: string
): Promise<void> {
  if (sessions.length === 0 || typeof (db as { all?: unknown }).all !== 'function') return

  const sessionIds = sessions.map((s) => s.id).filter(Boolean)
  if (sessionIds.length === 0) return

  const idListSql = sql.join(
    sessionIds.map((id) => sql`${id}`),
    sql`, `
  )
  const trimmedQuery = searchQuery?.trim() || ''

  type SnippetRow = {
    sessionId?: string
    messageId?: string
    orderIndex?: number
    text?: string
  }

  const latestBySession = new Map<string, { messageId: string; text: string }>()
  const matchedBySession = new Map<string, { messageId: string; text: string }>()

  try {
    await ensureAgentSessionIndexes(db)

    const latestRows = (await db.all(sql`
      WITH latest_msg AS (
        SELECT session_id, MAX(order_index) AS max_order
        FROM agent_messages
        WHERE session_id IN (${idListSql})
          AND role IN ('user', 'assistant')
        GROUP BY session_id
      )
      SELECT
        m.session_id as sessionId,
        m.id as messageId,
        m.order_index as orderIndex,
        SUBSTR(json_extract(p.data, '$.text'), 1, 200) as text
      FROM latest_msg lm
      INNER JOIN agent_messages m
        ON m.session_id = lm.session_id AND m.order_index = lm.max_order
      INNER JOIN agent_parts p
        ON p.message_id = m.id
      WHERE p.type = 'text'
        AND COALESCE(json_extract(p.data, '$.isReasoning'), 0) IN (0, false, 'false')
        AND LENGTH(TRIM(COALESCE(json_extract(p.data, '$.text'), ''))) > 0
      ORDER BY m.order_index DESC, p.created_at DESC
    `)) as SnippetRow[]

    for (const row of latestRows ?? []) {
      if (!row?.sessionId || !row.text || latestBySession.has(row.sessionId)) continue
      latestBySession.set(row.sessionId, {
        messageId: String(row.messageId ?? ''),
        text: String(row.text)
      })
    }

    const missingIds = sessionIds.filter((id) => !latestBySession.has(id))
    if (missingIds.length > 0) {
      const missingSql = sql.join(
        missingIds.map((id) => sql`${id}`),
        sql`, `
      )
      const fallbackRows = (await db.all(sql`
        SELECT sessionId, messageId, orderIndex, text
        FROM (
          SELECT
            m.session_id as sessionId,
            m.id as messageId,
            m.order_index as orderIndex,
            SUBSTR(json_extract(p.data, '$.text'), 1, 200) as text,
            ROW_NUMBER() OVER (
              PARTITION BY m.session_id
              ORDER BY m.order_index DESC, p.created_at DESC
            ) as rn
          FROM agent_messages m
          INNER JOIN agent_parts p ON p.message_id = m.id
          WHERE m.session_id IN (${missingSql})
            AND m.role IN ('user', 'assistant')
            AND p.type = 'text'
            AND COALESCE(json_extract(p.data, '$.isReasoning'), 0) IN (0, false, 'false')
            AND LENGTH(TRIM(COALESCE(json_extract(p.data, '$.text'), ''))) > 0
        )
        WHERE rn = 1
      `)) as SnippetRow[]

      for (const row of fallbackRows ?? []) {
        if (!row?.sessionId || !row.text || latestBySession.has(row.sessionId)) continue
        latestBySession.set(row.sessionId, {
          messageId: String(row.messageId ?? ''),
          text: String(row.text)
        })
      }
    }

    if (trimmedQuery) {
      const terms = splitSearchTerms(trimmedQuery, MAX_SESSION_SEARCH_TERMS)
      const activeTerms = terms.length > 0 ? terms : [trimmedQuery]
      const patterns = activeTerms.map(escapeLikePattern)
      const canPreFilter = activeTerms.every((t) => canUseRawJsonLikePreFilter(t))
      const rawPreFilter = canPreFilter
        ? sql`AND (${sql.join(
            patterns.map((p) => sql`p.data LIKE ${p} ESCAPE '\\'`),
            sql` OR `
          )} OR instr(p.data, ${UNICODE_ESCAPE_MARKER}) > 0)`
        : sql``
      const textMatchClause = sql`(${sql.join(
        patterns.map((p) => sql`json_extract(p.data, '$.text') LIKE ${p} ESCAPE '\\'`),
        sql` OR `
      )})`

      const matchedRows = (await db.all(sql`
        SELECT sessionId, messageId, orderIndex, text
        FROM (
          SELECT
            m.session_id as sessionId,
            m.id as messageId,
            m.order_index as orderIndex,
            json_extract(p.data, '$.text') as text,
            ROW_NUMBER() OVER (
              PARTITION BY m.session_id
              ORDER BY m.order_index DESC, p.created_at DESC
            ) as rn
          FROM agent_messages m
          INNER JOIN agent_parts p ON p.message_id = m.id
          WHERE m.session_id IN (${idListSql})
            AND p.type = 'text'
            ${rawPreFilter}
            AND COALESCE(json_extract(p.data, '$.isReasoning'), 0) IN (0, false, 'false')
            AND ${textMatchClause}
        )
        WHERE rn = 1
      `)) as SnippetRow[]

      for (const row of matchedRows ?? []) {
        if (!row?.sessionId || !row.text || matchedBySession.has(row.sessionId)) continue
        matchedBySession.set(row.sessionId, {
          messageId: String(row.messageId ?? ''),
          text: String(row.text)
        })
      }
    }
  } catch (e) {
    console.warn('[SessionRepo] enrichSessionsWithSnippets failed:', e)
    return
  }

  for (const session of sessions) {
    const latest = latestBySession.get(session.id)
    const matched = trimmedQuery ? matchedBySession.get(session.id) : undefined

    if (matched) {
      const matchedPreview = extractAroundSearchKeyword(matched.text, trimmedQuery, 30)
      if (latest && latest.messageId !== matched.messageId) {
        const latestPreview = collapsePreviewWhitespace(latest.text, 24)
        if (latestPreview && latestPreview !== matchedPreview) {
          session.snippet = `${matchedPreview} · 最新: ${latestPreview}`
          continue
        }
      }
      session.snippet = extractAroundSearchKeyword(matched.text, trimmedQuery, 48)
    } else if (latest) {
      session.snippet = collapsePreviewWhitespace(latest.text, 48)
    }
  }
}

export async function findSessionIdsMatchingMessageContentDb(
  db: AppDatabase,
  searchQuery: string,
  vaultIds: string[] | null,
  assistantId?: string
): Promise<string[]> {
  const trimmed = searchQuery.trim()
  if (!trimmed) return []

  const terms = splitSearchTerms(trimmed, MAX_SESSION_SEARCH_TERMS)
  const activeTerms = terms.length > 0 ? terms : [trimmed]
  const ftsExpr = buildSafeFts5MatchExpr(trimmed, 'OR')
  const sessionIdsSet = new Set<string>()
  const normalizedAssistantId = assistantId?.trim()
  const isLatteAssistant =
    normalizedAssistantId === SYSTEM_LATTE_ASSISTANT_ID ||
    normalizedAssistantId === DEFAULT_LATTE_ASSISTANT_ID

  const vaultSqlCondition =
    vaultIds && vaultIds.length > 0
      ? sql`AND s.vault_id IN (${sql.join(
          vaultIds.map((v) => sql`${v}`),
          sql`, `
        )})`
      : sql``

  const assistantSqlCondition = isLatteAssistant
    ? sql`AND (s.assistant_id IN (${SYSTEM_LATTE_ASSISTANT_ID}, ${DEFAULT_LATTE_ASSISTANT_ID}) OR s.assistant_id IS NULL OR s.assistant_id = '')`
    : normalizedAssistantId
      ? sql`AND s.assistant_id = ${normalizedAssistantId}`
      : sql``

  let ftsSucceeded = false
  if (ftsExpr) {
    try {
      const ftsRows = await db.all(sql`
        SELECT f.session_id as sessionId, MIN(bm25(agent_messages_fts)) as bestRank
        FROM agent_messages_fts f
        CROSS JOIN agent_sessions s ON s.id = f.session_id
        WHERE agent_messages_fts MATCH ${ftsExpr}
          ${vaultSqlCondition}
          ${assistantSqlCondition}
        GROUP BY f.session_id
        ORDER BY bestRank ASC
      `)
      for (const row of ftsRows) {
        const id = (row as { sessionId?: string }).sessionId
        if (id) sessionIdsSet.add(id)
      }
      ftsSucceeded = true
    } catch (e) {
      console.warn('[SessionRepo] FTS search failed:', e)
    }
  }

  // FTS5 中文拆字已就绪且有命中时，跳过全表 EXISTS + json_extract 扫描（仅在 FTS 失败、无命中或含引号/反斜杠等特殊符号时兜底）
  const hasQuoteOrEscape = !canUseRawJsonLikePreFilter(trimmed)
  if (ftsSucceeded && sessionIdsSet.size > 0 && !hasQuoteOrEscape) {
    return Array.from(sessionIdsSet)
  }

  try {
    await ensureAgentSessionIndexes(db)
    const patterns = activeTerms.map(escapeLikePattern)
    const canPreFilter = activeTerms.every((t) => canUseRawJsonLikePreFilter(t))
    const preFilterClause = canPreFilter
      ? sql`AND (${sql.join(
          patterns.map((p) => sql`p.data LIKE ${p} ESCAPE '\\'`),
          sql` OR `
        )} OR instr(p.data, ${UNICODE_ESCAPE_MARKER}) > 0)`
      : sql``
    const textMatchClause = sql`(${sql.join(
      patterns.map((p) => sql`json_extract(p.data, '$.text') LIKE ${p} ESCAPE '\\'`),
      sql` OR `
    )})`
    const attachMatchClause = sql`(${sql.join(
      patterns.map((p) => sql`json_extract(p.data, '$.textContent') LIKE ${p} ESCAPE '\\'`),
      sql` OR `
    )})`

    const scope: Array<SQL | undefined> = [
      sql`EXISTS (
        SELECT 1 FROM agent_parts p
        WHERE p.session_id = ${agentSessionsTable.id}
          ${preFilterClause}
          AND (
            (p.type = 'text'
              AND ${textMatchClause}
              AND COALESCE(json_extract(p.data, '$.isReasoning'), 0) IN (0, false, 'false'))
            OR (p.type = 'attachment' AND ${attachMatchClause})
          )
      )`
    ]
    if (sessionIdsSet.size > 0 && sessionIdsSet.size <= 350) {
      scope.push(notInArray(agentSessionsTable.id, Array.from(sessionIdsSet)))
    }
    if (vaultIds && vaultIds.length > 0) {
      if (vaultIds.length === 1) {
        const vaultId = vaultIds[0]!
        scope.push(eq(agentSessionsTable.vaultId, vaultId))
      } else {
        scope.push(inArray(agentSessionsTable.vaultId, vaultIds))
      }
    }
    if (normalizedAssistantId) {
      if (isLatteAssistant) {
        scope.push(
          or(
            inArray(agentSessionsTable.assistantId, [
              SYSTEM_LATTE_ASSISTANT_ID,
              DEFAULT_LATTE_ASSISTANT_ID
            ]),
            isNull(agentSessionsTable.assistantId),
            eq(agentSessionsTable.assistantId, '')
          )
        )
      } else {
        scope.push(eq(agentSessionsTable.assistantId, normalizedAssistantId))
      }
    }
    const likeRows = await db
      .select({ sessionId: agentSessionsTable.id })
      .from(agentSessionsTable)
      .where(and(...scope))
    for (const row of likeRows) {
      if (row.sessionId) sessionIdsSet.add(row.sessionId)
    }
  } catch (e) {
    console.error('[SessionRepo] LIKE message search failed:', e)
  }

  return Array.from(sessionIdsSet)
}
