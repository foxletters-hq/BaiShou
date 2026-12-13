import {
  expandMoodFilterValues,
  expandWeatherFilterValues,
  isJournalPathUnderSkippedDir
} from '@baishou/shared'
import { eq, sql, and, inArray, desc, asc, gte, lte, lt } from 'drizzle-orm'
import { shadowJournalIndexTable } from '../schema/shadow-index'
import type {
  DiaryListFilterOptions,
  ShadowEmbedDetectionRow,
  ShadowJournalRecord,
  ShadowJournalRow
} from './shadow-index.repository.types'
import type { ShadowIndexQueryContext } from './shadow-index.repository.query-context'

/**
 * 列表查询单篇正文 SQL 保护上限（256K 字符）：
 * - 完整覆盖任何正常长日记（十余万字零截断），保证卡片字数、全天时间段与内嵌媒体数精确；
 * - 拦截旧备份中夹带数 MB~数十 MB 内嵌 Base64 图片的畸形记录一次性跨 JSI 桥涌入移动端 JS 堆引发 OOM。
 */
const LIST_RAW_CONTENT_SAFE_MAX_CHARS = 262_144
/** 旧库升级按主键分块回表取 raw_content 的单批上限，防止移动端一次把几百篇全文拉入堆 */
const EMBED_DETECTION_RAW_BATCH_SIZE = 50

export class ShadowIndexListOps {
  constructor(private readonly ctx: ShadowIndexQueryContext) {}

  private buildListFilterWhere(options: DiaryListFilterOptions) {
    const conditions: any[] = [this.ctx.vaultFilter()]

    if (options.year != null && options.month != null) {
      const monthStr = String(options.month).padStart(2, '0')
      const prefix = `${options.year}-${monthStr}`
      conditions.push(
        gte(shadowJournalIndexTable.date, prefix),
        lt(shadowJournalIndexTable.date, `${prefix}\uffff`)
      )
    }

    if (options.favorite) {
      conditions.push(eq(shadowJournalIndexTable.isFavorite, true))
    }

    if (options.weathers && options.weathers.length > 0) {
      const expanded = expandWeatherFilterValues(options.weathers)
      conditions.push(inArray(shadowJournalIndexTable.weather, expanded))
    }

    if (options.moods && options.moods.length > 0) {
      const expanded = expandMoodFilterValues(options.moods)
      conditions.push(inArray(shadowJournalIndexTable.mood, expanded))
    }

    return and(...conditions)
  }

  async listFiltered(options: DiaryListFilterOptions = {}): Promise<ShadowJournalRow[]> {
    /** 分页列表查询：返回完整 raw_content，确保长日记卡片字数、全天时间段与内嵌媒体数量零截断 */
    const where = this.buildListFilterWhere(options)
    const orderFn =
      options.orderBy === 'asc'
        ? asc(shadowJournalIndexTable.date)
        : desc(shadowJournalIndexTable.date)

    let query = this.ctx.database
      .select({
        id: shadowJournalIndexTable.id,
        vaultId: shadowJournalIndexTable.vaultId,
        filePath: shadowJournalIndexTable.filePath,
        date: shadowJournalIndexTable.date,
        createdAt: shadowJournalIndexTable.createdAt,
        updatedAt: shadowJournalIndexTable.updatedAt,
        contentHash: shadowJournalIndexTable.contentHash,
        fileMtimeMs: shadowJournalIndexTable.fileMtimeMs,
        fileSize: shadowJournalIndexTable.fileSize,
        title: shadowJournalIndexTable.title,
        weather: shadowJournalIndexTable.weather,
        mood: shadowJournalIndexTable.mood,
        location: shadowJournalIndexTable.location,
        locationDetail: shadowJournalIndexTable.locationDetail,
        isFavorite: shadowJournalIndexTable.isFavorite,
        hasMedia: shadowJournalIndexTable.hasMedia,
        tags: shadowJournalIndexTable.tags,
        tagColors: shadowJournalIndexTable.tagColors,
        rawContent: sql<string | null>`CASE
          WHEN length(${shadowJournalIndexTable.rawContent}) > ${LIST_RAW_CONTENT_SAFE_MAX_CHARS}
          THEN substr(${shadowJournalIndexTable.rawContent}, 1, ${LIST_RAW_CONTENT_SAFE_MAX_CHARS})
          ELSE ${shadowJournalIndexTable.rawContent}
        END`.as('raw_content')
      })
      .from(shadowJournalIndexTable)
      .where(where)
      .orderBy(orderFn)
    if (options.limit != null && options.limit > 0) {
      query = query.limit(options.limit) as typeof query
    }
    if (options.offset != null && options.offset > 0) {
      query = query.offset(options.offset) as typeof query
    }

    return (await query) as ShadowJournalRow[]
  }

  async countFiltered(
    options: Omit<DiaryListFilterOptions, 'limit' | 'offset'> = {}
  ): Promise<number> {
    const where = this.buildListFilterWhere(options)
    const result = await this.ctx.database
      .select({ count: sql<number>`count(*)` })
      .from(shadowJournalIndexTable)
      .where(where)
    return result[0]?.count || 0
  }

  async listAllWithFTS(options?: {
    limit?: number
    offset?: number
    orderBy?: 'asc' | 'desc'
  }): Promise<(ShadowJournalRecord & { rawContent: string; tagsStr: string })[]> {
    const direction = options?.orderBy === 'asc' ? sql.raw('ASC') : sql.raw('DESC')
    const limit = Math.max(0, Math.floor(options?.limit ?? 0))
    const offset = Math.max(0, Math.floor(options?.offset ?? 0))

    let queryStr = sql`
      SELECT
        i.id,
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
        CASE
          WHEN length(i.raw_content) > ${LIST_RAW_CONTENT_SAFE_MAX_CHARS}
          THEN substr(i.raw_content, 1, ${LIST_RAW_CONTENT_SAFE_MAX_CHARS})
          ELSE i.raw_content
        END as rawContent,
        i.tags as rawTags
      FROM journals_index i
      WHERE i.vault_id = ${this.ctx.vaultId}
      ORDER BY i.date ${direction}
    `
    if (limit > 0) queryStr = sql`${queryStr} LIMIT ${limit}`
    if (offset > 0) queryStr = sql`${queryStr} OFFSET ${offset}`

    try {
      interface RawFTSRow {
        id: number
        vault_id: string
        file_path: string
        date: string
        created_at: string
        updated_at: string
        content_hash: string
        file_mtime_ms?: number | null
        file_size?: number | null
        title?: string | null
        weather: string | null
        mood: string | null
        location: string | null
        location_detail: string | null
        is_favorite: number
        has_media: number
        rawContent: string | null
        rawTags: string | null
      }
      const rawResults = (await this.ctx.database.all(queryStr)) as RawFTSRow[]
      return rawResults.map((row) => ({
        id: row.id,
        vaultId: row.vault_id,
        filePath: row.file_path,
        date: row.date,
        createdAt: row.created_at,
        updatedAt: row.updated_at,
        contentHash: row.content_hash,
        fileMtimeMs: row.file_mtime_ms ?? null,
        fileSize: row.file_size ?? null,
        title: row.title ?? null,
        weather: row.weather,
        mood: row.mood,
        location: row.location,
        locationDetail: row.location_detail,
        isFavorite: Boolean(row.is_favorite),
        hasMedia: Boolean(row.has_media),
        rawContent: row.rawContent || '',
        tagsStr: row.rawTags || ''
      }))
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : String(e)
      console.warn('[ShadowIndex] listAllWithFTS error:', msg)
      return []
    }
  }

  /**
   * 待嵌入检测瘦查询：只取 id / date / updated_at / embed_content_hash / raw_content，无 LIMIT，不读文件级 content_hash。
   * 当 omitRawContentWhenHashed 为 true 时走两阶段覆盖索引查询：
   * 1) 先仅读覆盖索引列（零回表、零 raw_content 溢出页 IO）；
   * 2) 仅对尚未回填 embed_content_hash 的少数行按主键分块回表取 raw_content。
   * 与日记统计一致，排除 Archives 等总结目录里误入影子索引的记录。
   */
  async listForEmbedDetection(options?: {
    omitRawContentWhenHashed?: boolean
  }): Promise<ShadowEmbedDetectionRow[]> {
    if (options?.omitRawContentWhenHashed) {
      if (typeof (this.ctx.database as { all?: unknown }).all === 'function') {
        // 裸 SQL 走覆盖索引 journals_index_vault_embed_scan_idx（零回表、零 4x NOT LIKE、零 Drizzle 行映射开销）
        const rawMeta = (await this.ctx.database.all(sql`
          SELECT id, date, updated_at, embed_content_hash, file_path
          FROM journals_index
          WHERE vault_id = ${this.ctx.vaultId}
          ORDER BY date ASC
        `)) as Array<{
          id: number
          date: string
          updated_at: string
          embed_content_hash: string | null
          file_path: string | null
        }>

        const out: ShadowEmbedDetectionRow[] = []
        const missingIdxById = new Map<number, number>()
        const missingRawIds: number[] = []

        for (let i = 0; i < rawMeta.length; i += 1) {
          const row = rawMeta[i]!
          const fp = row.file_path ?? ''
          if (fp && isJournalPathUnderSkippedDir(fp)) {
            continue
          }
          const hash = row.embed_content_hash || null
          const outIdx = out.length
          out.push({
            id: Number(row.id),
            date: String(row.date),
            updatedAt: String(row.updated_at),
            rawContent: '',
            embedContentHash: hash
          })
          if (!hash) {
            const numId = Number(row.id)
            missingRawIds.push(numId)
            missingIdxById.set(numId, outIdx)
          }
        }

        if (missingRawIds.length > 0) {
          for (let i = 0; i < missingRawIds.length; i += EMBED_DETECTION_RAW_BATCH_SIZE) {
            const chunk = missingRawIds.slice(i, i + EMBED_DETECTION_RAW_BATCH_SIZE)
            const idList = sql.join(
              chunk.map((id) => sql`${id}`),
              sql`, `
            )
            const rawRows = (await this.ctx.database.all(sql`
              SELECT id, raw_content
              FROM journals_index
              WHERE vault_id = ${this.ctx.vaultId} AND id IN (${idList})
            `)) as Array<{ id: number; raw_content: string | null }>
            for (const rawRow of rawRows) {
              const targetIdx = missingIdxById.get(Number(rawRow.id))
              if (targetIdx !== undefined) {
                out[targetIdx]!.rawContent = rawRow.raw_content ?? ''
              }
            }
            if (i + EMBED_DETECTION_RAW_BATCH_SIZE < missingRawIds.length) {
              await new Promise((resolve) => setTimeout(resolve, 0))
            }
          }
        }
        return out
      }

      const metaRows = await this.ctx.database
        .select({
          id: shadowJournalIndexTable.id,
          date: shadowJournalIndexTable.date,
          updatedAt: shadowJournalIndexTable.updatedAt,
          embedContentHash: shadowJournalIndexTable.embedContentHash
        })
        .from(shadowJournalIndexTable)
        .where(this.ctx.withVault(this.ctx.journalPathNotUnderSkippedDirs()))
        .orderBy(sql`${shadowJournalIndexTable.date} ASC`)

      const missingRawIds: number[] = []
      for (const row of metaRows) {
        if (!row.embedContentHash) {
          missingRawIds.push(row.id)
        }
      }

      const rawById = new Map<number, string>()
      if (missingRawIds.length > 0) {
        for (let i = 0; i < missingRawIds.length; i += EMBED_DETECTION_RAW_BATCH_SIZE) {
          const chunk = missingRawIds.slice(i, i + EMBED_DETECTION_RAW_BATCH_SIZE)
          const rawRows = await this.ctx.database
            .select({
              id: shadowJournalIndexTable.id,
              rawContent: shadowJournalIndexTable.rawContent
            })
            .from(shadowJournalIndexTable)
            .where(this.ctx.withVault(inArray(shadowJournalIndexTable.id, chunk)))
          for (const rawRow of rawRows) {
            rawById.set(rawRow.id, rawRow.rawContent ?? '')
          }
          if (i + EMBED_DETECTION_RAW_BATCH_SIZE < missingRawIds.length) {
            await new Promise((resolve) => setTimeout(resolve, 0))
          }
        }
      }

      return metaRows.map((row) => ({
        id: row.id,
        date: row.date,
        updatedAt: row.updatedAt,
        rawContent: row.embedContentHash ? '' : (rawById.get(row.id) ?? ''),
        embedContentHash: row.embedContentHash ?? null
      }))
    }

    const rows = await this.ctx.database
      .select({
        id: shadowJournalIndexTable.id,
        date: shadowJournalIndexTable.date,
        updatedAt: shadowJournalIndexTable.updatedAt,
        rawContent: shadowJournalIndexTable.rawContent,
        embedContentHash: shadowJournalIndexTable.embedContentHash
      })
      .from(shadowJournalIndexTable)
      .where(this.ctx.withVault(this.ctx.journalPathNotUnderSkippedDirs()))
      .orderBy(sql`${shadowJournalIndexTable.date} ASC`)

    return rows.map((row) => ({
      id: row.id,
      date: row.date,
      updatedAt: row.updatedAt,
      rawContent: row.rawContent ?? '',
      embedContentHash: row.embedContentHash ?? null
    }))
  }

  async listAll(options?: {
    limit?: number
    offset?: number
    orderBy?: 'asc' | 'desc'
  }): Promise<ShadowJournalRecord[]> {
    const orderFn =
      options?.orderBy === 'asc'
        ? sql`${shadowJournalIndexTable.date} ASC`
        : sql`${shadowJournalIndexTable.date} DESC`

    let query = this.ctx.database
      .select()
      .from(shadowJournalIndexTable)
      .where(this.ctx.vaultFilter())
      .orderBy(orderFn)

    if (options?.limit) query = query.limit(options.limit) as any
    if (options?.offset) query = query.offset(options.offset) as any

    return await query
  }

  async count(): Promise<number> {
    const result = await this.ctx.database
      .select({ count: sql<number>`count(*)` })
      .from(shadowJournalIndexTable)
      .where(this.ctx.withVault(this.ctx.journalPathNotUnderSkippedDirs()))
    return result[0]?.count || 0
  }

  async getActivityData(year?: number): Promise<{ date: string; count: number }[]> {
    try {
      const rows = await this.ctx.database
        .select({
          date: shadowJournalIndexTable.date,
          count: sql<number>`1`
        })
        .from(shadowJournalIndexTable)
        .where(
          year != null
            ? this.ctx.withVault(
                this.ctx.journalPathNotUnderSkippedDirs(),
                gte(shadowJournalIndexTable.date, `${year}-01-01`),
                lte(shadowJournalIndexTable.date, `${year}-12-31`)
              )
            : this.ctx.withVault(this.ctx.journalPathNotUnderSkippedDirs())
        )
        .orderBy(sql`${shadowJournalIndexTable.date} ASC`)
      return rows.map((row) => ({
        date: row.date,
        count: Number(row.count) || 1
      }))
    } catch (e: any) {
      console.warn('[ShadowIndex] getActivityData error:', e.message)
      return []
    }
  }
}
