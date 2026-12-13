import { expandMoodFilterValues, expandWeatherFilterValues } from '@baishou/shared'
import { and, eq, gte, inArray, lt, lte, notInArray, or, sql, type SQL } from 'drizzle-orm'
import { shadowJournalIndexTable } from '../schema/shadow-index'
import {
  buildSafeFts5MatchExpr,
  cleanSegmentedSnippet,
  escapeLikePattern,
  splitSearchTerms
} from './shadow-index.repository.text'
import type {
  ShadowFTSResult,
  ShadowFTSSearchOptions,
  ShadowJournalRow
} from './shadow-index.repository.types'
import type { ShadowIndexQueryContext } from './shadow-index.repository.query-context'

export class ShadowIndexSearchOps {
  constructor(private readonly ctx: ShadowIndexQueryContext) {}

  private buildRawSqlFilterClauses(options?: ShadowFTSSearchOptions): SQL {
    const parts: SQL[] = [sql`i.vault_id = ${this.ctx.vaultId}`]

    const startDate = options?.startDate?.trim()
    if (startDate) {
      parts.push(sql`i.date >= ${startDate}`)
    }
    const endDate = options?.endDate?.trim()
    if (endDate) {
      // 兼容历史 ISO 字符串（如 2026-04-06T23:59:59.999Z <= 2026-04-06T99）
      parts.push(sql`i.date <= ${`${endDate}T99`}`)
    }
    if (options?.year != null && options?.month != null) {
      const monthStr = String(options.month).padStart(2, '0')
      const prefix = `${options.year}-${monthStr}`
      parts.push(sql`i.date >= ${prefix} AND i.date < ${`${prefix}\uffff`}`)
    }
    if (options?.favorite) {
      parts.push(sql`i.is_favorite = 1`)
    }
    if (options?.weathers && options.weathers.length > 0) {
      const expanded = expandWeatherFilterValues(options.weathers)
      if (expanded.length > 0) {
        parts.push(
          sql`i.weather IN (${sql.join(
            expanded.map((v) => sql`${v}`),
            sql`, `
          )})`
        )
      }
    }
    if (options?.moods && options.moods.length > 0) {
      const expanded = expandMoodFilterValues(options.moods)
      if (expanded.length > 0) {
        parts.push(
          sql`i.mood IN (${sql.join(
            expanded.map((v) => sql`${v}`),
            sql`, `
          )})`
        )
      }
    }

    return sql.join(parts, sql` AND `)
  }

  private buildDrizzleFilterClauses(options?: ShadowFTSSearchOptions): SQL[] {
    const clauses: SQL[] = []
    const startDate = options?.startDate?.trim()
    if (startDate) {
      clauses.push(gte(shadowJournalIndexTable.date, startDate))
    }
    const endDate = options?.endDate?.trim()
    if (endDate) {
      clauses.push(lte(shadowJournalIndexTable.date, `${endDate}T99`))
    }
    if (options?.year != null && options?.month != null) {
      const monthStr = String(options.month).padStart(2, '0')
      const prefix = `${options.year}-${monthStr}`
      clauses.push(
        gte(shadowJournalIndexTable.date, prefix),
        lt(shadowJournalIndexTable.date, `${prefix}\uffff`)
      )
    }
    if (options?.favorite) {
      clauses.push(eq(shadowJournalIndexTable.isFavorite, true))
    }
    if (options?.weathers && options.weathers.length > 0) {
      const expanded = expandWeatherFilterValues(options.weathers)
      if (expanded.length > 0) {
        clauses.push(inArray(shadowJournalIndexTable.weather, expanded))
      }
    }
    if (options?.moods && options.moods.length > 0) {
      const expanded = expandMoodFilterValues(options.moods)
      if (expanded.length > 0) {
        clauses.push(inArray(shadowJournalIndexTable.mood, expanded))
      }
    }
    return clauses
  }

  private buildLikeTermCondition(rawTerms: string[], operator: 'OR' | 'AND'): SQL | undefined {
    const termPredicates = rawTerms.map((term) => {
      const escaped = escapeLikePattern(term)
      return sql`(title LIKE ${escaped} ESCAPE '\\' OR raw_content LIKE ${escaped} ESCAPE '\\' OR tags LIKE ${escaped} ESCAPE '\\')`
    })
    if (termPredicates.length === 0) return undefined
    if (termPredicates.length === 1) return termPredicates[0]
    return operator === 'OR' ? or(...termPredicates) : and(...termPredicates)
  }

  private async countSearchFtsOnly(
    ftsMatchExpr: string,
    options?: ShadowFTSSearchOptions
  ): Promise<number> {
    const filterSql = this.buildRawSqlFilterClauses(options)
    const rows = (await this.ctx.database.all(
      sql`
        SELECT COUNT(*) as cnt
        FROM journals_fts
        CROSS JOIN journals_index i ON i.id = journals_fts.rowid
        WHERE journals_fts MATCH ${ftsMatchExpr}
          AND ${filterSql}
      `
    )) as Array<{ cnt: number }>
    return Number(rows[0]?.cnt ?? 0)
  }

  /** FTS 命中总数（支持日期与 UI 筛选条件 SQL 下推，无 FTS 命中时回退 LIKE 计数） */
  async countSearchFTS(query: string, options?: ShadowFTSSearchOptions): Promise<number> {
    const rawTerms = splitSearchTerms(query)
    if (rawTerms.length === 0) return 0

    const operator = options?.operator ?? 'AND'
    const ftsMatchExpr = buildSafeFts5MatchExpr(query, operator)

    if (ftsMatchExpr) {
      try {
        const ftsCount = await this.countSearchFtsOnly(ftsMatchExpr, options)
        if (ftsCount > 0) return ftsCount
      } catch (e: unknown) {
        const msg = e instanceof Error ? e.message : String(e)
        console.warn('[ShadowIndex] FTS 计数失败 (非阻塞):', msg)
      }
    }

    try {
      const likeCond = this.buildLikeTermCondition(rawTerms, operator)
      if (!likeCond) return 0
      const extraClauses = this.buildDrizzleFilterClauses(options)
      const res = await this.ctx.database
        .select({ cnt: sql<number>`count(*)` })
        .from(shadowJournalIndexTable)
        .where(this.ctx.withVault(likeCond, ...extraClauses))
      return Number(res[0]?.cnt ?? 0)
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : String(e)
      console.warn('[ShadowIndex] LIKE 计数失败 (非阻塞):', msg)
      return 0
    }
  }

  async searchFTS(
    query: string,
    limit: number = 20,
    offset: number = 0,
    options?: ShadowFTSSearchOptions
  ): Promise<ShadowFTSResult[]> {
    const rawTerms = splitSearchTerms(query)
    if (rawTerms.length === 0) return []

    const safeLimit = Math.max(1, Math.floor(limit))
    const safeOffset = Math.max(0, Math.floor(offset))
    const operator = options?.operator ?? 'AND'
    const sortBy = options?.sortBy ?? 'date'
    const ftsMatchExpr = buildSafeFts5MatchExpr(query, operator)
    const filterSql = this.buildRawSqlFilterClauses(options)
    const orderBySql =
      sortBy === 'relevance'
        ? sql`fts_rank ASC, i.date DESC, journals_fts.rowid DESC`
        : sql`i.date DESC, journals_fts.rowid DESC`

    let ftsResults: ShadowFTSResult[] = []
    if (ftsMatchExpr) {
      try {
        // 原生 SQL LIMIT/OFFSET 下推，根除深分页时把 offset 行整批拉入 JS 内存的问题
        const rawResults = (await this.ctx.database.all(
          sql`
            SELECT
              journals_fts.rowid,
              i.vault_id,
              i.file_path,
              i.date,
              i.created_at,
              i.updated_at,
              i.content_hash,
              i.file_mtime_ms,
              i.file_size,
              i.title,
              i.weather,
              i.mood,
              i.location,
              i.location_detail,
              i.is_favorite,
              i.has_media,
              i.raw_content,
              i.tags,
              i.tag_colors,
              snippet(journals_fts, 0, '<b>', '</b>', '...', 64) as content_snippet,
              bm25(journals_fts, 1.0, 2.0) as fts_rank
            FROM journals_fts
            CROSS JOIN journals_index i ON i.id = journals_fts.rowid
            WHERE journals_fts MATCH ${ftsMatchExpr}
              AND ${filterSql}
            ORDER BY ${orderBySql}
            LIMIT ${safeLimit} OFFSET ${safeOffset}
          `
        )) as Array<Record<string, unknown>>

        ftsResults = rawResults.map((row) => ({
          rowid: Number(row.rowid),
          contentSnippet: cleanSegmentedSnippet(row.content_snippet as string | null),
          // i.tags 来自 journals_index 原表（未经拆字），不得调用 cleanSegmentedSnippet 压扁空格
          tags: typeof row.tags === 'string' ? row.tags : '',
          rankScore: Number(row.fts_rank ?? 0),
          indexRow: this.ctx.mapSqlRowToIndexRow(row)
        }))
      } catch (e: unknown) {
        const msg = e instanceof Error ? e.message : String(e)
        console.warn('[ShadowIndex] FTS 搜索失败 (非阻塞):', msg)
      }
    }

    // FTS 已用原生 LIMIT/OFFSET 凑满整页时直接返回，免除 LIKE 全表扫描
    if (ftsResults.length >= safeLimit) {
      return ftsResults.slice(0, safeLimit)
    }

    // FTS 不足一页时补充 LIKE 兜底（同条件 SQL 下推，避免子串/纯符号搜索漏召回）
    let likeRows: ShadowJournalRow[] = []
    try {
      const likeCond = this.buildLikeTermCondition(rawTerms, operator)
      if (likeCond) {
        const extraClauses = this.buildDrizzleFilterClauses(options)
        const likeConditions: SQL[] = [likeCond, ...extraClauses]
        const seenFtsIds = ftsResults.map((r) => r.rowid)
        if (seenFtsIds.length > 0 && seenFtsIds.length <= 350) {
          likeConditions.push(notInArray(shadowJournalIndexTable.id, seenFtsIds))
        }

        const remaining = safeLimit - ftsResults.length
        let likeOffset = 0
        if (safeOffset > 0 && ftsMatchExpr && ftsResults.length === 0) {
          const ftsTotal = await this.countSearchFtsOnly(ftsMatchExpr, options).catch(() => 0)
          likeOffset = Math.max(0, safeOffset - ftsTotal)
        }

        const rows = (await this.ctx.database
          .select()
          .from(shadowJournalIndexTable)
          .where(this.ctx.withVault(...likeConditions))
          .orderBy(sql`${shadowJournalIndexTable.date} DESC`)
          .limit(remaining + (safeOffset > 0 && likeOffset === 0 ? safeOffset : 0))
          .offset(likeOffset)) as ShadowJournalRow[]

        if (rows) {
          likeRows = rows
        }
      }
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : String(e)
      console.warn('[ShadowIndex] LIKE 搜索失败 (非阻塞):', msg)
    }

    const mergedResults: ShadowFTSResult[] = [...ftsResults]
    const seenIds = new Set(ftsResults.map((r) => r.rowid))

    for (const row of likeRows) {
      if (seenIds.has(row.id)) continue
      seenIds.add(row.id)
      const matchedTerms = countMatchedTerms(
        row.title || '',
        row.rawContent || '',
        row.tags || '',
        rawTerms
      )

      mergedResults.push({
        rowid: row.id,
        contentSnippet: generateLikeSnippet(row.rawContent || '', rawTerms),
        tags: generateLikeTagsSnippet(row.tags || '', rawTerms),
        rankScore: 1000 - matchedTerms,
        indexRow: row
      })
    }

    if (sortBy === 'relevance') {
      mergedResults.sort((a, b) => {
        if (a.rankScore !== b.rankScore) return a.rankScore - b.rankScore
        const dateA = a.indexRow?.date ?? ''
        const dateB = b.indexRow?.date ?? ''
        if (dateA === dateB) return b.rowid - a.rowid
        return dateB.localeCompare(dateA)
      })
    } else {
      mergedResults.sort((a, b) => {
        const dateA = a.indexRow?.date ?? ''
        const dateB = b.indexRow?.date ?? ''
        if (dateA === dateB) return b.rowid - a.rowid
        return dateB.localeCompare(dateA)
      })
    }

    return mergedResults.slice(0, safeLimit)
  }
}

function countMatchedTerms(title: string, content: string, tags: string, terms: string[]): number {
  const haystack = `${title}\n${content}\n${tags}`.toLowerCase()
  let count = 0
  for (const term of terms) {
    if (haystack.includes(term.toLowerCase())) count += 1
  }
  return count
}

function generateLikeSnippet(content: string, terms: string[]): string {
  if (!content) return ''
  const lowerContent = content.toLowerCase()
  let matchIndex = -1
  let matchTerm = ''

  for (const term of terms) {
    const lowerTerm = term.toLowerCase()
    const idx = lowerContent.indexOf(lowerTerm)
    if (idx !== -1) {
      if (matchIndex === -1 || idx < matchIndex) {
        matchIndex = idx
        matchTerm = term
      }
    }
  }

  if (matchIndex === -1) {
    return content.length > 64 ? content.substring(0, 64) + '...' : content
  }

  const start = Math.max(0, matchIndex - 30)
  const end = Math.min(content.length, matchIndex + matchTerm.length + 30)
  const snippet = content.substring(start, end)
  const prefix = start > 0 ? '...' : ''
  const suffix = end < content.length ? '...' : ''

  const snippetMatchIndex = matchIndex - start
  const termLen = matchTerm.length

  const partBefore = snippet.substring(0, snippetMatchIndex)
  const partMatched = snippet.substring(snippetMatchIndex, snippetMatchIndex + termLen)
  const partAfter = snippet.substring(snippetMatchIndex + termLen)

  return prefix + partBefore + '<b>' + partMatched + '</b>' + partAfter + suffix
}

function generateLikeTagsSnippet(tagsStr: string, terms: string[]): string {
  if (!tagsStr) return ''
  let highlighted = tagsStr
  for (const term of terms) {
    try {
      const regex = new RegExp(`(${term.replace(/[-/\\^$*+?.()|[\]{}]/g, '\\$&')})`, 'gi')
      highlighted = highlighted.replace(regex, '<b>$1</b>')
    } catch {
      // ignore invalid regex
    }
  }
  return highlighted
}
