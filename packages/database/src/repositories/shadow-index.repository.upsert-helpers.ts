import { hashEmbedSourceContent } from '@baishou/shared'
import { eq, sql, and, or, gte, lt, inArray } from 'drizzle-orm'
import { shadowJournalIndexTable } from '../schema/shadow-index'
import type { AppDatabase } from '../types'
import type { UpsertShadowIndexPayload } from './shadow-index.repository.types'
import { buildJournalFtsContent, segmentChinese } from './shadow-index.repository.text'

export type IdPathMaps = {
  idByPath: Map<string, number>
  pathById: Map<number, string>
  idByDate: Map<string, number>
  dateById: Map<number, string>
  foreignVaultIds: Set<number>
}

export type UpsertDb = Pick<AppDatabase, 'insert' | 'update' | 'select' | 'run' | 'transaction'>

export type SqliteDriverKind = 'better-sqlite' | 'expo-sync' | 'async'

export function detectSqliteDriver(database: AppDatabase): SqliteDriverKind {
  const client = (database as any).session?.client
  if (client?.prepare !== undefined) return 'better-sqlite'
  if (client?.prepareSync !== undefined) return 'expo-sync'
  return 'async'
}

export function normalizeShadowFilePath(filePath: string): string {
  return filePath.replace(/\\/g, '/').replace(/^\/+/, '').replace(/\/+/g, '/')
}

export function normalizeDayKey(dateStr: string): string {
  return String(dateStr).split('T')[0] ?? String(dateStr)
}

function buildMapsFromRows(
  rows: Array<{ id: number; vaultId?: string; filePath: string; date?: string }>,
  vaultId: string
): IdPathMaps {
  const idByPath = new Map<string, number>()
  const pathById = new Map<number, string>()
  const idByDate = new Map<string, number>()
  const dateById = new Map<number, string>()
  const foreignVaultIds = new Set<number>()
  for (const row of rows) {
    const numId = Number(row.id)
    if (row.vaultId !== undefined && row.vaultId !== vaultId) {
      foreignVaultIds.add(numId)
      continue
    }
    const normalized = normalizeShadowFilePath(row.filePath)
    idByPath.set(normalized, numId)
    pathById.set(numId, normalized)
    if (row.date) {
      const dayKey = normalizeDayKey(row.date)
      idByDate.set(dayKey, numId)
      dateById.set(numId, dayKey)
    }
  }
  return { idByPath, pathById, idByDate, dateById, foreignVaultIds }
}

export function trackAssignedId(
  maps: IdPathMaps,
  filePath: string,
  dateStr: string,
  rowId: number
): void {
  const normalizedPath = normalizeShadowFilePath(filePath)
  const previousPath = maps.pathById.get(rowId)
  if (previousPath != null && previousPath !== normalizedPath) {
    maps.idByPath.delete(previousPath)
  }
  maps.idByPath.set(normalizedPath, rowId)
  maps.pathById.set(rowId, normalizedPath)
  const dayKey = normalizeDayKey(dateStr)
  const previousDay = maps.dateById.get(rowId)
  if (previousDay != null && previousDay !== dayKey) {
    maps.idByDate.delete(previousDay)
  }
  maps.idByDate.set(dayKey, rowId)
  maps.dateById.set(rowId, dayKey)
}

export async function loadIdPathMaps(
  database: UpsertDb,
  vaultId: string,
  payloads: UpsertShadowIndexPayload[] = []
): Promise<IdPathMaps> {
  const vaultIds = [
    ...new Set([
      vaultId,
      ...payloads.map((p) => p.vaultId?.trim()).filter((v): v is string => Boolean(v))
    ])
  ]
  const vaultCond =
    vaultIds.length === 1
      ? eq(shadowJournalIndexTable.vaultId, vaultIds[0]!)
      : inArray(shadowJournalIndexTable.vaultId, vaultIds)
  const existing = await database
    .select({
      id: shadowJournalIndexTable.id,
      vaultId: shadowJournalIndexTable.vaultId,
      filePath: shadowJournalIndexTable.filePath,
      date: shadowJournalIndexTable.date
    })
    .from(shadowJournalIndexTable)
    .where(vaultCond)

  const maps = buildMapsFromRows(existing, vaultId)
  const unresolvedIds = [
    ...new Set(
      payloads
        .map((p) => (p.id != null && p.id > 0 ? Number(p.id) : 0))
        .filter((id) => id > 0 && !maps.pathById.has(id) && !maps.foreignVaultIds.has(id))
    )
  ]
  const CHUNK = 400
  for (let i = 0; i < unresolvedIds.length; i += CHUNK) {
    const chunk = unresolvedIds.slice(i, i + CHUNK)
    const foreignRows = await database
      .select({
        id: shadowJournalIndexTable.id,
        vaultId: shadowJournalIndexTable.vaultId
      })
      .from(shadowJournalIndexTable)
      .where(inArray(shadowJournalIndexTable.id, chunk))
    for (const row of foreignRows) {
      if (row.vaultId !== vaultId) {
        maps.foreignVaultIds.add(Number(row.id))
      }
    }
  }
  return maps
}

export async function loadIdPathMapsForSingle(
  database: UpsertDb,
  vaultId: string,
  payload: UpsertShadowIndexPayload
): Promise<IdPathMaps> {
  const normalizedPath = normalizeShadowFilePath(payload.filePath)
  const dayKey = normalizeDayKey(payload.date)
  const sameVaultCondition = and(
    eq(shadowJournalIndexTable.vaultId, vaultId),
    or(
      eq(shadowJournalIndexTable.filePath, normalizedPath),
      eq(shadowJournalIndexTable.filePath, payload.filePath),
      and(
        gte(shadowJournalIndexTable.date, dayKey),
        lt(shadowJournalIndexTable.date, `${dayKey}\uffff`)
      )
    )
  )
  const targetCondition =
    payload.id !== undefined
      ? or(sameVaultCondition, eq(shadowJournalIndexTable.id, payload.id))
      : sameVaultCondition
  const existing = await database
    .select({
      id: shadowJournalIndexTable.id,
      vaultId: shadowJournalIndexTable.vaultId,
      filePath: shadowJournalIndexTable.filePath,
      date: shadowJournalIndexTable.date
    })
    .from(shadowJournalIndexTable)
    .where(targetCondition)

  return buildMapsFromRows(existing, vaultId)
}

function buildUpsertSet(
  indexData: Omit<
    UpsertShadowIndexPayload,
    'rawContent' | 'tags' | 'tagColors' | 'id' | 'filePath' | 'vaultId'
  >,
  vaultId: string,
  filePath: string,
  rawContent: string,
  tags: string,
  tagColors: string | null
) {
  const embedContentHash = indexData.embedContentHash?.trim() || hashEmbedSourceContent(rawContent)
  return {
    vaultId,
    filePath,
    date: indexData.date,
    createdAt: indexData.createdAt,
    updatedAt: indexData.updatedAt,
    contentHash: indexData.contentHash,
    fileMtimeMs: indexData.fileMtimeMs ?? null,
    fileSize: indexData.fileSize ?? null,
    title: indexData.title ?? null,
    weather: indexData.weather ?? null,
    mood: indexData.mood ?? null,
    location: indexData.location ?? null,
    locationDetail: indexData.locationDetail ?? null,
    isFavorite: indexData.isFavorite,
    hasMedia: indexData.hasMedia,
    rawContent,
    embedContentHash,
    tags,
    tagColors
  }
}

export function syncFtsRowSync(
  tx: { run: (query: ReturnType<typeof sql>) => void },
  rowId: number,
  rawContent: string,
  tags: string,
  title?: string | null
): void {
  try {
    tx.run(sql`DELETE FROM journals_fts WHERE rowid = ${rowId}`)
    tx.run(
      sql`INSERT INTO journals_fts(rowid, content, tags) VALUES(${rowId}, ${segmentChinese(buildJournalFtsContent(title, rawContent))}, ${segmentChinese(tags)})`
    )
  } catch (e: any) {
    console.warn(
      `[ShadowIndex] 批量 FTS 同步失败 (非阻塞) [ID=${rowId}]:`,
      e?.message,
      e?.cause?.message ?? e?.cause ?? ''
    )
  }
}

export async function syncFtsRowAsync(
  db: { run: AppDatabase['run'] },
  rowId: number,
  rawContent: string,
  tags: string,
  logPrefix: string,
  title?: string | null
): Promise<void> {
  try {
    await db.run(sql`DELETE FROM journals_fts WHERE rowid = ${rowId}`)
    await db.run(
      sql`INSERT INTO journals_fts(rowid, content, tags) VALUES(${rowId}, ${segmentChinese(buildJournalFtsContent(title, rawContent))}, ${segmentChinese(tags)})`
    )
  } catch (e: any) {
    console.warn(`${logPrefix}:`, e?.message, e?.cause?.message ?? e?.cause ?? '')
  }
}

export async function upsertOne(
  db: UpsertDb,
  payload: UpsertShadowIndexPayload,
  vaultId: string,
  maps: IdPathMaps
): Promise<number> {
  const filePath = normalizeShadowFilePath(payload.filePath)
  const {
    rawContent,
    tags,
    tagColors = null,
    id: requestedId,
    filePath: _path,
    vaultId: _vault,
    ...indexData
  } = payload

  const serializedTagColors = tagColors ?? null
  const dayKey = normalizeDayKey(indexData.date)

  const existingId = maps.idByPath.get(filePath)
  if (existingId != null) {
    await db
      .update(shadowJournalIndexTable)
      .set(buildUpsertSet(indexData, vaultId, filePath, rawContent, tags, serializedTagColors))
      .where(
        and(
          eq(shadowJournalIndexTable.id, existingId),
          eq(shadowJournalIndexTable.vaultId, vaultId)
        )
      )

    trackAssignedId(maps, filePath, indexData.date, existingId)
    return existingId
  }

  let insertId: number | undefined
  if (requestedId != null && requestedId > 0) {
    const numRequestedId = Number(requestedId)
    const ownerPath = maps.pathById.get(numRequestedId)
    const ownerDay = maps.dateById.get(numRequestedId)
    if (
      !maps.foreignVaultIds.has(numRequestedId) &&
      (ownerPath == null || ownerPath === filePath || ownerDay === dayKey)
    ) {
      insertId = numRequestedId
    }
  }

  const baseValues = {
    vaultId,
    ...indexData,
    filePath,
    rawContent,
    embedContentHash: indexData.embedContentHash?.trim() || hashEmbedSourceContent(rawContent),
    tags,
    tagColors: serializedTagColors
  }

  const conflictTarget =
    insertId != null
      ? shadowJournalIndexTable.id
      : [shadowJournalIndexTable.vaultId, shadowJournalIndexTable.filePath]
  const result = await db
    .insert(shadowJournalIndexTable)
    .values(insertId != null ? { ...baseValues, id: insertId } : baseValues)
    .onConflictDoUpdate({
      target: conflictTarget,
      set: buildUpsertSet(indexData, vaultId, filePath, rawContent, tags, serializedTagColors)
    })
    .returning({ id: shadowJournalIndexTable.id })

  const rowId = result[0]?.id
  if (rowId == null) {
    throw new Error('[ShadowIndex] insert 返回了空 ID')
  }

  trackAssignedId(maps, filePath, indexData.date, rowId)
  return rowId
}

export function upsertOneSync(
  tx: UpsertDb & { run: (query: ReturnType<typeof sql>) => void },
  payload: UpsertShadowIndexPayload,
  vaultId: string,
  maps: IdPathMaps
): number {
  const filePath = normalizeShadowFilePath(payload.filePath)
  const {
    rawContent,
    tags,
    tagColors = null,
    id: requestedId,
    filePath: _path,
    vaultId: _vault,
    ...indexData
  } = payload

  const serializedTagColors = tagColors ?? null
  const dayKey = normalizeDayKey(indexData.date)

  const existingId = maps.idByPath.get(filePath)
  if (existingId != null) {
    tx.update(shadowJournalIndexTable)
      .set(buildUpsertSet(indexData, vaultId, filePath, rawContent, tags, serializedTagColors))
      .where(
        and(
          eq(shadowJournalIndexTable.id, existingId),
          eq(shadowJournalIndexTable.vaultId, vaultId)
        )
      )
      .run()

    trackAssignedId(maps, filePath, indexData.date, existingId)
    return existingId
  }

  let insertId: number | undefined
  if (requestedId != null && requestedId > 0) {
    const numRequestedId = Number(requestedId)
    const ownerPath = maps.pathById.get(numRequestedId)
    const ownerDay = maps.dateById.get(numRequestedId)
    if (
      !maps.foreignVaultIds.has(numRequestedId) &&
      (ownerPath == null || ownerPath === filePath || ownerDay === dayKey)
    ) {
      insertId = numRequestedId
    }
  }

  const baseValues = {
    vaultId,
    ...indexData,
    filePath,
    rawContent,
    embedContentHash: indexData.embedContentHash?.trim() || hashEmbedSourceContent(rawContent),
    tags,
    tagColors: serializedTagColors
  }

  const conflictTarget =
    insertId != null
      ? shadowJournalIndexTable.id
      : [shadowJournalIndexTable.vaultId, shadowJournalIndexTable.filePath]
  const result = tx
    .insert(shadowJournalIndexTable)
    .values(insertId != null ? { ...baseValues, id: insertId } : baseValues)
    .onConflictDoUpdate({
      target: conflictTarget,
      set: buildUpsertSet(indexData, vaultId, filePath, rawContent, tags, serializedTagColors)
    })
    .returning({ id: shadowJournalIndexTable.id })
    .all() as any

  const rowId = result[0]?.id
  if (rowId == null) {
    throw new Error('[ShadowIndex] insert 返回了空 ID')
  }

  trackAssignedId(maps, filePath, indexData.date, rowId)
  return rowId
}
