import { hashEmbedSourceContent } from '@baishou/shared'
import { sql, type SQL } from 'drizzle-orm'
import type { AppDatabase } from '../types'
import { buildJournalFtsContent, segmentChinese } from './shadow-index.repository.text'
import type { UpsertShadowIndexPayload } from './shadow-index.repository.types'
import {
  normalizeDayKey,
  normalizeShadowFilePath,
  syncFtsRowAsync,
  trackAssignedId,
  type IdPathMaps
} from './shadow-index.repository.upsert-helpers'

export interface LibsqlBatchClient {
  batch: (
    stmts: Array<{ sql: string; args?: unknown[] }>,
    mode?: 'write' | 'read' | 'deferred'
  ) => Promise<Array<{ rows: Array<Record<string, unknown>> }>>
}

export function extractLibsqlBatchClient(database: AppDatabase): LibsqlBatchClient | null {
  const client = (database as any).$client || (database as any).session?.client
  return client && typeof client.batch === 'function' ? (client as LibsqlBatchClient) : null
}

/**
 * 针对 @libsql/client 的批量 upsert 快路径：
 * 当批次内所有 normalizedPath 与非空 requestedId 均互异时，
 * 将整批 UPDATE / INSERT...RETURNING id 打包为单次 `client.batch(..., 'write')` 往返，
 * 避免 200+ 次逐条异步 Drizzle 跨界开销；存在同批重复路径/ID 时返回 null 回退逐条事务。
 */
export async function tryBatchUpsertViaLibsqlBatch(
  client: LibsqlBatchClient,
  payloads: UpsertShadowIndexPayload[],
  defaultVaultId: string,
  resolveVaultId: (payload: UpsertShadowIndexPayload) => string,
  maps: IdPathMaps
): Promise<number[] | null> {
  const seenPaths = new Set<string>()
  const seenRequestedIds = new Set<number>()
  for (const payload of payloads) {
    const itemVault = resolveVaultId(payload)
    if (itemVault !== defaultVaultId) return null
    const normPath = normalizeShadowFilePath(payload.filePath)
    if (seenPaths.has(normPath)) return null
    seenPaths.add(normPath)
    if (payload.id != null && payload.id > 0) {
      const numId = Number(payload.id)
      if (seenRequestedIds.has(numId)) return null
      seenRequestedIds.add(numId)
    }
  }

  const stmts: Array<{ sql: string; args: unknown[] }> = []
  const knownIds: Array<number | null> = new Array(payloads.length)

  for (let i = 0; i < payloads.length; i += 1) {
    const payload = payloads[i]!
    const itemVault = resolveVaultId(payload)
    const filePath = normalizeShadowFilePath(payload.filePath)
    const dayKey = normalizeDayKey(payload.date)
    const serializedTagColors = payload.tagColors ?? null
    const embedContentHash =
      payload.embedContentHash?.trim() || hashEmbedSourceContent(payload.rawContent)
    const isFavoriteInt = payload.isFavorite ? 1 : 0
    const hasMediaInt = payload.hasMedia ? 1 : 0

    const existingId = maps.idByPath.get(filePath)
    if (existingId != null) {
      knownIds[i] = existingId
      stmts.push({
        sql: `UPDATE journals_index SET
          vault_id = ?, file_path = ?, date = ?, created_at = ?, updated_at = ?,
          content_hash = ?, file_mtime_ms = ?, file_size = ?, title = ?, weather = ?, mood = ?,
          location = ?, location_detail = ?, is_favorite = ?, has_media = ?,
          raw_content = ?, embed_content_hash = ?, tags = ?, tag_colors = ?
          WHERE id = ? AND vault_id = ?`,
        args: [
          itemVault,
          filePath,
          payload.date,
          payload.createdAt,
          payload.updatedAt,
          payload.contentHash,
          payload.fileMtimeMs ?? null,
          payload.fileSize ?? null,
          payload.title ?? null,
          payload.weather ?? null,
          payload.mood ?? null,
          payload.location ?? null,
          payload.locationDetail ?? null,
          isFavoriteInt,
          hasMediaInt,
          payload.rawContent,
          embedContentHash,
          payload.tags,
          serializedTagColors,
          existingId,
          itemVault
        ]
      })
      continue
    }

    let insertId: number | undefined
    if (payload.id != null && payload.id > 0) {
      const numRequestedId = Number(payload.id)
      const ownerPath = maps.pathById.get(numRequestedId)
      const ownerDay = maps.dateById.get(numRequestedId)
      if (
        !maps.foreignVaultIds.has(numRequestedId) &&
        (ownerPath == null || ownerPath === filePath || ownerDay === dayKey)
      ) {
        insertId = numRequestedId
      }
    }

    knownIds[i] = null
    const baseCols = [
      itemVault,
      filePath,
      payload.date,
      payload.createdAt,
      payload.updatedAt,
      payload.contentHash,
      payload.fileMtimeMs ?? null,
      payload.fileSize ?? null,
      payload.title ?? null,
      payload.weather ?? null,
      payload.mood ?? null,
      payload.location ?? null,
      payload.locationDetail ?? null,
      isFavoriteInt,
      hasMediaInt,
      payload.rawContent,
      embedContentHash,
      payload.tags,
      serializedTagColors
    ]

    if (insertId != null) {
      stmts.push({
        sql: `INSERT INTO journals_index
          (id, vault_id, file_path, date, created_at, updated_at, content_hash,
           file_mtime_ms, file_size, title, weather, mood, location, location_detail,
           is_favorite, has_media, raw_content, embed_content_hash, tags, tag_colors)
          VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
          ON CONFLICT(id) DO UPDATE SET
            vault_id = excluded.vault_id,
            file_path = excluded.file_path,
            date = excluded.date,
            created_at = excluded.created_at,
            updated_at = excluded.updated_at,
            content_hash = excluded.content_hash,
            file_mtime_ms = excluded.file_mtime_ms,
            file_size = excluded.file_size,
            title = excluded.title,
            weather = excluded.weather,
            mood = excluded.mood,
            location = excluded.location,
            location_detail = excluded.location_detail,
            is_favorite = excluded.is_favorite,
            has_media = excluded.has_media,
            raw_content = excluded.raw_content,
            embed_content_hash = excluded.embed_content_hash,
            tags = excluded.tags,
            tag_colors = excluded.tag_colors
          RETURNING id`,
        args: [insertId, ...baseCols]
      })
    } else {
      stmts.push({
        sql: `INSERT INTO journals_index
          (vault_id, file_path, date, created_at, updated_at, content_hash,
           file_mtime_ms, file_size, title, weather, mood, location, location_detail,
           is_favorite, has_media, raw_content, embed_content_hash, tags, tag_colors)
          VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
          ON CONFLICT(vault_id, file_path) DO UPDATE SET
            date = excluded.date,
            created_at = excluded.created_at,
            updated_at = excluded.updated_at,
            content_hash = excluded.content_hash,
            file_mtime_ms = excluded.file_mtime_ms,
            file_size = excluded.file_size,
            title = excluded.title,
            weather = excluded.weather,
            mood = excluded.mood,
            location = excluded.location,
            location_detail = excluded.location_detail,
            is_favorite = excluded.is_favorite,
            has_media = excluded.has_media,
            raw_content = excluded.raw_content,
            embed_content_hash = excluded.embed_content_hash,
            tags = excluded.tags,
            tag_colors = excluded.tag_colors
          RETURNING id`,
        args: baseCols
      })
    }
  }

  for (let i = 0; i < payloads.length; i += 1) {
    const payload = payloads[i]!
    const itemVault = resolveVaultId(payload)
    const filePath = normalizeShadowFilePath(payload.filePath)
    const segmentedContent = segmentChinese(
      buildJournalFtsContent(payload.title, payload.rawContent)
    )
    const segmentedTags = segmentChinese(payload.tags)
    const known = knownIds[i]
    if (known != null) {
      stmts.push({
        sql: `DELETE FROM journals_fts WHERE rowid = ?`,
        args: [known]
      })
      stmts.push({
        sql: `INSERT INTO journals_fts(rowid, content, tags) VALUES (?, ?, ?)`,
        args: [known, segmentedContent, segmentedTags]
      })
    } else {
      stmts.push({
        sql: `DELETE FROM journals_fts WHERE rowid = (SELECT id FROM journals_index WHERE vault_id = ? AND file_path = ?)`,
        args: [itemVault, filePath]
      })
      stmts.push({
        sql: `INSERT INTO journals_fts(rowid, content, tags)
              SELECT id, ?, ? FROM journals_index WHERE vault_id = ? AND file_path = ?`,
        args: [segmentedContent, segmentedTags, itemVault, filePath]
      })
    }
  }

  const results = await client.batch(stmts, 'write')
  const rowIds: number[] = new Array(payloads.length)
  for (let i = 0; i < payloads.length; i += 1) {
    const known = knownIds[i]
    if (known != null) {
      rowIds[i] = known
    } else {
      const returnedId = results[i]?.rows?.[0]?.id
      if (returnedId == null) {
        throw new Error('[ShadowIndex] batch insert 返回了空 ID')
      }
      rowIds[i] = Number(returnedId)
    }
    const payload = payloads[i]!
    trackAssignedId(maps, payload.filePath, payload.date, rowIds[i]!)
  }
  return rowIds
}

export async function syncFtsBatchViaLibsqlBatch(
  client: LibsqlBatchClient,
  rowIds: readonly number[],
  payloads: readonly UpsertShadowIndexPayload[]
): Promise<void> {
  const stmts: Array<{ sql: string; args: unknown[] }> = []
  const DELETE_CHUNK = 350
  for (let i = 0; i < rowIds.length; i += DELETE_CHUNK) {
    const chunk = rowIds.slice(i, i + DELETE_CHUNK)
    stmts.push({
      sql: `DELETE FROM journals_fts WHERE rowid IN (${chunk.map(() => '?').join(', ')})`,
      args: [...chunk]
    })
  }
  const INSERT_CHUNK = 100
  for (let i = 0; i < payloads.length; i += INSERT_CHUNK) {
    const end = Math.min(payloads.length, i + INSERT_CHUNK)
    const placeholders: string[] = []
    const args: unknown[] = []
    for (let j = i; j < end; j += 1) {
      placeholders.push('(?, ?, ?)')
      args.push(
        rowIds[j]!,
        segmentChinese(buildJournalFtsContent(payloads[j]!.title, payloads[j]!.rawContent)),
        segmentChinese(payloads[j]!.tags)
      )
    }
    stmts.push({
      sql: `INSERT INTO journals_fts(rowid, content, tags) VALUES ${placeholders.join(', ')}`,
      args
    })
  }
  if (stmts.length > 0) {
    await client.batch(stmts, 'write')
  }
}

/** 异步驱动批量同步 FTS5（优先 libsql batch，其次单事务分块写入，失败时降级逐条非阻塞同步） */
export async function syncFtsBatchAsyncWithFallback(
  database: AppDatabase,
  batchClient: LibsqlBatchClient | null,
  rowIds: readonly number[],
  payloads: readonly UpsertShadowIndexPayload[]
): Promise<void> {
  try {
    if (batchClient) {
      await syncFtsBatchViaLibsqlBatch(batchClient, rowIds, payloads)
      return
    }
    await database.transaction(async (tx) => {
      const DELETE_CHUNK = 350
      for (let i = 0; i < rowIds.length; i += DELETE_CHUNK) {
        const idChunk = rowIds.slice(i, i + DELETE_CHUNK)
        await tx.run(
          sql`DELETE FROM journals_fts WHERE rowid IN (${sql.join(
            idChunk.map((id) => sql`${id}`),
            sql`, `
          )})`
        )
      }
      const FTS_INSERT_BATCH = 100
      for (let i = 0; i < payloads.length; i += FTS_INSERT_BATCH) {
        const end = Math.min(payloads.length, i + FTS_INSERT_BATCH)
        const valueTuples: SQL[] = []
        for (let j = i; j < end; j += 1) {
          valueTuples.push(
            sql`(${rowIds[j]!}, ${segmentChinese(buildJournalFtsContent(payloads[j]!.title, payloads[j]!.rawContent))}, ${segmentChinese(payloads[j]!.tags)})`
          )
        }
        await tx.run(
          sql`INSERT INTO journals_fts(rowid, content, tags) VALUES ${sql.join(valueTuples, sql`, `)}`
        )
      }
    })
  } catch {
    for (let i = 0; i < payloads.length; i += 1) {
      await syncFtsRowAsync(
        database,
        rowIds[i]!,
        payloads[i]!.rawContent,
        payloads[i]!.tags,
        `[ShadowIndex] 批量 FTS 同步失败 (非阻塞) [ID=${rowIds[i]!}]`,
        payloads[i]!.title
      )
    }
  }
}
