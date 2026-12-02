import {
  Summary,
  CreateSummaryInput,
  UpdateSummaryInput,
  SummaryType,
  formatLocalDate,
  deriveLegacyVaultId,
  isVaultId
} from '@baishou/shared'
import { eq, and, gte, sql } from 'drizzle-orm'
import {
  SummaryRepository,
  type SummaryFtsSearchHit,
  type SummaryFtsSearchOptions
} from './summary.repository'
import { summariesTable } from '../schema/summaries'
import { AppDatabase } from '../types'
import { withExpoAgentDatabaseLockAndBusyRetry } from '../expo-agent-db.lock'
import { executeRawSql } from '../raw-sql.executor'
import { buildSafeFts5MatchExpr, cleanSegmentedSnippet, segmentCJK } from '../utils/fts5-query.util'
import { normalizeEpochToMillis } from '../v5-fts-ms-migration'

type VaultIdResolver = () => string | null | undefined

function normalizeVaultId(raw: string | null | undefined): string | null {
  const value = String(raw ?? '').trim()
  if (!value) return null
  return isVaultId(value) ? value : deriveLegacyVaultId(value)
}

function hasRawSqlClient(db: unknown): boolean {
  const root = db as { session?: { client?: unknown }; $client?: unknown } | null | undefined
  const raw = (root?.session?.client ?? root?.$client ?? db) as Record<string, unknown> | undefined
  if (!raw || (typeof raw !== 'object' && typeof raw !== 'function')) return false
  return (
    typeof raw.prepare === 'function' ||
    typeof raw.execute === 'function' ||
    (typeof raw.getAllAsync === 'function' && typeof raw.runAsync === 'function')
  )
}

function isMissingSummariesFtsError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err)
  return /no such table:\s*summaries_fts/i.test(msg)
}

const MAX_REASONABLE_EPOCH_MS = 4_102_444_800_000 // 2100-01-01T00:00:00.000Z

/**
 * 兜底修复历史 SQLite DDL 默认值写入毫秒 epoch 后被 Drizzle `mode: 'timestamp'` 再次 ×1000 读成 58885 年的异常日期。
 */
function normalizeSummaryTimestamp(value: unknown): Date | undefined {
  if (value == null) return undefined
  const ms =
    value instanceof Date
      ? value.getTime()
      : typeof value === 'number'
        ? value
        : Date.parse(String(value))
  if (!Number.isFinite(ms)) return undefined
  if (ms > MAX_REASONABLE_EPOCH_MS) {
    return new Date(Math.trunc(ms / 1000))
  }
  return value instanceof Date ? value : new Date(ms)
}

function normalizeSummaryRow<T extends Summary | null | undefined>(row: T): T {
  if (!row) return row
  const generatedAt = normalizeSummaryTimestamp(row.generatedAt)
  const updatedAt = normalizeSummaryTimestamp(row.updatedAt)
  if (generatedAt === row.generatedAt && updatedAt === row.updatedAt) return row
  return {
    ...row,
    ...(generatedAt !== undefined ? { generatedAt } : {}),
    ...(row.updatedAt != null && updatedAt !== undefined ? { updatedAt } : {})
  }
}

export class SummaryRepositoryImpl implements SummaryRepository {
  private savepointSeq = 0

  constructor(
    private readonly db: AppDatabase,
    /** 活跃仓库 ID；查询/写入缺省 vaultId 时使用 */
    private readonly resolveVaultId?: VaultIdResolver
  ) {}

  private run<T>(fn: () => Promise<T>): Promise<T> {
    return withExpoAgentDatabaseLockAndBusyRetry(this.db, fn, 'high', 'SummaryRepo')
  }

  private async runWithSavepoint<T>(fn: () => Promise<T>): Promise<T> {
    if (!hasRawSqlClient(this.db)) {
      return fn()
    }
    const spName = `sp_summary_${++this.savepointSeq}`
    await executeRawSql(this.db, `SAVEPOINT ${spName}`)
    try {
      const value = await fn()
      await executeRawSql(this.db, `RELEASE SAVEPOINT ${spName}`)
      return value
    } catch (err) {
      await executeRawSql(this.db, `ROLLBACK TO SAVEPOINT ${spName}`).catch(() => {})
      await executeRawSql(this.db, `RELEASE SAVEPOINT ${spName}`).catch(() => {})
      throw err
    }
  }

  private async syncSummaryFtsRow(row: Summary | undefined): Promise<void> {
    if (!row || !Number.isInteger(row.id) || !hasRawSqlClient(this.db)) return
    const startMs = normalizeEpochToMillis(row.startDate, 0)
    const endMs = normalizeEpochToMillis(row.endDate, startMs)
    const segmented = segmentCJK(row.content ?? '')
    try {
      await executeRawSql(this.db, `DELETE FROM summaries_fts WHERE rowid = ?`, [row.id])
      await executeRawSql(
        this.db,
        `INSERT INTO summaries_fts (rowid, vault_id, summary_type, start_date, end_date, content)
         VALUES (?, ?, ?, ?, ?, ?)`,
        [row.id, row.vaultId, row.type, startMs, endMs, segmented]
      )
    } catch (err) {
      if (isMissingSummariesFtsError(err)) return
      throw err
    }
  }

  private async deleteSummaryFtsRow(id: number): Promise<void> {
    if (!hasRawSqlClient(this.db)) return
    try {
      await executeRawSql(this.db, `DELETE FROM summaries_fts WHERE rowid = ?`, [id])
    } catch (err) {
      if (isMissingSummariesFtsError(err)) return
      throw err
    }
  }

  private async deleteSummaryFtsByVault(vaultId: string): Promise<void> {
    if (!hasRawSqlClient(this.db)) return
    try {
      await executeRawSql(this.db, `DELETE FROM summaries_fts WHERE vault_id = ?`, [vaultId])
    } catch (err) {
      if (isMissingSummariesFtsError(err)) return
      throw err
    }
  }

  private requireVaultId(override?: string | null): string {
    const id = normalizeVaultId(override) ?? normalizeVaultId(this.resolveVaultId?.())
    if (!id) {
      throw new Error('SummaryRepository: vault_id is required')
    }
    return id
  }

  /** 无活跃 vault 时 fail-closed：读接口返回空而非全表 */
  private tryVaultId(override?: string | null): string | null {
    return normalizeVaultId(override) ?? normalizeVaultId(this.resolveVaultId?.())
  }

  async save(summary: CreateSummaryInput): Promise<Summary> {
    return this.run(() =>
      this.runWithSavepoint(async () => {
        const vaultId = this.requireVaultId(summary.vaultId)
        const result = await this.db
          .insert(summariesTable)
          .values({
            vaultId,
            type: summary.type,
            startDate: summary.startDate,
            endDate: summary.endDate,
            content: summary.content,
            sourceIds: summary.sourceIds ?? null,
            generatedAt: new Date()
          })
          .returning()

        const saved = normalizeSummaryRow(result[0] as unknown as Summary)
        await this.syncSummaryFtsRow(saved)
        return saved
      })
    )
  }

  async upsert(summary: CreateSummaryInput): Promise<Summary> {
    return this.run(() =>
      this.runWithSavepoint(async () => {
        const vaultId = this.requireVaultId(summary.vaultId)
        const result = await this.db
          .insert(summariesTable)
          .values({
            vaultId,
            type: summary.type,
            startDate: summary.startDate,
            endDate: summary.endDate,
            content: summary.content,
            sourceIds: summary.sourceIds ?? null,
            generatedAt: new Date()
          })
          .onConflictDoUpdate({
            target: [
              summariesTable.vaultId,
              summariesTable.type,
              summariesTable.startDate,
              summariesTable.endDate
            ],
            set: { content: summary.content, sourceIds: summary.sourceIds ?? null }
          })
          .returning()
        const saved = normalizeSummaryRow(result[0] as unknown as Summary)
        await this.syncSummaryFtsRow(saved)
        return saved
      })
    )
  }

  async update(id: number, summary: UpdateSummaryInput): Promise<Summary> {
    return this.run(() =>
      this.runWithSavepoint(async () => {
        const { vaultId: _ignored, ...patch } = summary as UpdateSummaryInput & {
          vaultId?: string
        }
        const result = await this.db
          .update(summariesTable)
          .set({
            ...patch
          })
          .where(eq(summariesTable.id, id))
          .returning()

        if (!result.length) {
          throw new Error(`Summary with id ${id} not found.`)
        }

        const updated = normalizeSummaryRow(result[0] as unknown as Summary)
        await this.syncSummaryFtsRow(updated)
        return updated
      })
    )
  }

  async getByDateRange(
    type: SummaryType,
    start: Date,
    end: Date,
    vaultId?: string | null
  ): Promise<Summary | null> {
    return this.run(async () => {
      const scoped = this.tryVaultId(vaultId)
      if (!scoped) return null

      const result = await this.db
        .select()
        .from(summariesTable)
        .where(
          and(
            eq(summariesTable.vaultId, scoped),
            eq(summariesTable.type, type),
            eq(summariesTable.startDate, start),
            eq(summariesTable.endDate, end)
          )
        )
        .limit(1)

      return normalizeSummaryRow((result[0] as unknown as Summary) ?? null)
    })
  }

  async findAllByTypeAndStartDay(
    type: SummaryType,
    startDate: Date,
    vaultId?: string | null
  ): Promise<Summary[]> {
    return this.run(async () => {
      const scoped = this.tryVaultId(vaultId)
      if (!scoped) return []

      const dayKey = formatLocalDate(startDate)
      const rows = await this.db
        .select()
        .from(summariesTable)
        .where(and(eq(summariesTable.vaultId, scoped), eq(summariesTable.type, type)))
      return (rows as unknown as Summary[])
        .map((row) => normalizeSummaryRow(row))
        .filter((row) => {
          const start = row.startDate instanceof Date ? row.startDate : new Date(row.startDate)
          return formatLocalDate(start) === dayKey
        })
    })
  }

  async getSummaries(options?: { start?: Date; vaultId?: string | null }): Promise<Summary[]> {
    return this.run(async () => {
      const scoped = this.tryVaultId(options?.vaultId)
      if (!scoped) return []

      const conditions = [eq(summariesTable.vaultId, scoped)]
      if (options?.start) {
        conditions.push(gte(summariesTable.startDate, options.start))
      }

      const rows = await this.db
        .select()
        .from(summariesTable)
        .where(and(...conditions))
      return (rows as unknown as Summary[]).map((row) => normalizeSummaryRow(row))
    })
  }

  async searchFTS(
    query: string,
    options?: SummaryFtsSearchOptions
  ): Promise<SummaryFtsSearchHit[]> {
    return this.run(async () => {
      const scoped = this.tryVaultId(options?.vaultId)
      if (!scoped || !hasRawSqlClient(this.db)) return []

      const matchExpr = buildSafeFts5MatchExpr(query, options?.operator ?? 'OR')
      if (!matchExpr) return []

      const limit = Math.max(1, Math.min(200, Math.floor(options?.limit ?? 20)))
      const conditions = ['summaries_fts MATCH ?', 'summaries_fts.vault_id = ?']
      const args: Array<string | number> = [matchExpr, scoped]

      const types = options?.types?.filter(Boolean)
      if (types && types.length > 0) {
        conditions.push(`summaries_fts.summary_type IN (${types.map(() => '?').join(', ')})`)
        args.push(...types)
      }
      if (options?.startMs != null && Number.isFinite(options.startMs)) {
        conditions.push(
          'COALESCE(NULLIF(CAST(summaries_fts.end_date AS INTEGER), 0), CAST(summaries_fts.start_date AS INTEGER)) >= ?'
        )
        args.push(Math.trunc(options.startMs))
      }
      if (options?.endMs != null && Number.isFinite(options.endMs)) {
        conditions.push('CAST(summaries_fts.start_date AS INTEGER) <= ?')
        args.push(Math.trunc(options.endMs))
      }
      args.push(limit)

      try {
        const res = await executeRawSql(
          this.db,
          `SELECT summaries_fts.rowid AS id,
                  summaries_fts.vault_id AS vault_id,
                  summaries_fts.summary_type AS summary_type,
                  summaries_fts.start_date AS start_date,
                  summaries_fts.end_date AS end_date,
                  s.content AS raw_content,
                  bm25(summaries_fts) AS rank_score,
                  snippet(summaries_fts, 4, '', '', '...', 48) AS snip
           FROM summaries_fts
           LEFT JOIN summaries s ON s.id = summaries_fts.rowid
           WHERE ${conditions.join(' AND ')}
           ORDER BY rank_score ASC, CAST(summaries_fts.start_date AS INTEGER) DESC
           LIMIT ?`,
          args
        )

        return res.rows.map((rawRow) => {
          const row = rawRow as Record<string, unknown>
          const startMs = normalizeEpochToMillis(row.start_date as number | string | null, 0)
          const endMs = normalizeEpochToMillis(row.end_date as number | string | null, startMs)
          const rawContent = typeof row.raw_content === 'string' ? row.raw_content : ''
          const cleanedSnippet = cleanSegmentedSnippet(String(row.snip ?? ''))
          return {
            id: Number(row.id),
            vaultId: String(row.vault_id ?? scoped),
            type: String(row.summary_type ?? 'weekly') as SummaryType,
            startDate: new Date(startMs),
            endDate: new Date(endMs),
            snippet: cleanedSnippet || rawContent.slice(0, 240),
            content: rawContent || cleanedSnippet,
            rankScore: Number(row.rank_score ?? 0)
          }
        })
      } catch (err) {
        if (isMissingSummariesFtsError(err)) return []
        throw err
      }
    })
  }

  async countByType(vaultId?: string | null): Promise<Partial<Record<SummaryType, number>>> {
    return this.run(async () => {
      const scoped = this.tryVaultId(vaultId)
      if (!scoped) return {}

      const rows = await this.db
        .select({
          type: summariesTable.type,
          count: sql<number>`count(*)`
        })
        .from(summariesTable)
        .where(eq(summariesTable.vaultId, scoped))
        .groupBy(summariesTable.type)

      const result: Partial<Record<SummaryType, number>> = {}
      for (const row of rows) {
        result[row.type as SummaryType] = Number(row.count) || 0
      }
      return result
    })
  }

  async delete(id: number): Promise<void> {
    return this.run(() =>
      this.runWithSavepoint(async () => {
        await this.db.delete(summariesTable).where(eq(summariesTable.id, id))
        await this.deleteSummaryFtsRow(id)
      })
    )
  }

  async deleteAll(vaultId?: string | null): Promise<void> {
    return this.run(() =>
      this.runWithSavepoint(async () => {
        const scoped = this.tryVaultId(vaultId)
        if (!scoped) {
          // fail-closed：无 vault 不整表清空
          return
        }
        await this.db.delete(summariesTable).where(eq(summariesTable.vaultId, scoped))
        await this.deleteSummaryFtsByVault(scoped)
      })
    )
  }
}
