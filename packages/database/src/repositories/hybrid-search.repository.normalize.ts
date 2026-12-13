import { MEMORY_EMBED_GROUP_ID } from '@baishou/shared'
import type { ISqlExecutor } from '@baishou/shared'
import { HYBRID_SEARCH_TABLE } from './hybrid-search.repository.constants'

const SQL_IN_CHUNK_SIZE = 350

export async function listSourceIdsByTypeDb(
  db: ISqlExecutor,
  sourceType: string,
  options?: { groupId?: string; vaultId?: string }
): Promise<string[]> {
  const conditions = ['source_type = ?']
  const args: (string | number)[] = [sourceType]
  if (options?.groupId) {
    if (options.groupId === 'diary' || options.groupId === 'memory') {
      conditions.push(`(group_id = ? OR group_id LIKE ?)`)
      args.push(options.groupId, `${options.groupId}:%`)
    } else {
      conditions.push('group_id = ?')
      args.push(options.groupId)
    }
  }
  if (options?.vaultId) {
    conditions.push('vault_id = ?')
    args.push(options.vaultId)
  }
  const result = await db.execute({
    sql: `SELECT DISTINCT source_id AS source_id FROM ${HYBRID_SEARCH_TABLE} WHERE ${conditions.join(' AND ')}`,
    args
  })
  return result.rows
    .map((row) => String((row as { source_id?: unknown }).source_id ?? ''))
    .filter((id) => id.length > 0)
}

export async function listEmbeddingChunksByTypeDb(
  db: ISqlExecutor,
  sourceType: string,
  options?: { vaultId?: string }
): Promise<
  Array<{
    sourceId: string
    chunkText: string
    groupId: string
    chunkIndex: number
    sourceCreatedAt: number | null
  }>
> {
  const vaultId = options?.vaultId?.trim()
  if (!vaultId) {
    return []
  }
  const result = await db.execute({
    sql: `
      SELECT source_id, chunk_text, group_id, chunk_index, source_created_at
      FROM ${HYBRID_SEARCH_TABLE}
      WHERE source_type = ? AND vault_id = ?
      ORDER BY source_id, chunk_index
    `,
    args: [sourceType, vaultId]
  })
  return result.rows.map((row) => {
    const r = row as Record<string, unknown>
    const srcAt = r.source_created_at
    let sourceCreatedAt: number | null = null
    if (typeof srcAt === 'number') {
      sourceCreatedAt = srcAt > 1e12 ? srcAt : srcAt * 1000
    }
    return {
      sourceId: String(r.source_id ?? ''),
      chunkText: String(r.chunk_text ?? ''),
      groupId: String(r.group_id ?? ''),
      chunkIndex: Number(r.chunk_index ?? 0),
      sourceCreatedAt
    }
  })
}

export async function normalizeManualToMemoryDb(
  db: ISqlExecutor,
  params: {
    vaultId: string
    sourceIds?: string[]
  }
): Promise<number> {
  const groupId = MEMORY_EMBED_GROUP_ID
  const vaultId = params.vaultId.trim()
  if (params.sourceIds && params.sourceIds.length > 0) {
    const uniqueIds = [...new Set(params.sourceIds.filter(Boolean))]
    let totalCount = 0
    for (let i = 0; i < uniqueIds.length; i += SQL_IN_CHUNK_SIZE) {
      const chunk = uniqueIds.slice(i, i + SQL_IN_CHUNK_SIZE)
      const placeholders = chunk.map(() => '?').join(', ')
      const before = await db.execute({
        sql: `
          SELECT COUNT(DISTINCT source_id) AS c FROM ${HYBRID_SEARCH_TABLE}
          WHERE source_type = 'manual' AND source_id IN (${placeholders})
        `,
        args: [...chunk]
      })
      const count = Number((before.rows[0] as { c?: unknown } | undefined)?.c ?? 0)
      if (count === 0) continue
      await db.execute({
        sql: `
          UPDATE ${HYBRID_SEARCH_TABLE}
          SET source_type = 'memory',
              vault_id = CASE
                WHEN vault_id IS NOT NULL AND vault_id != '' THEN vault_id
                ELSE ?
              END,
              group_id = CASE
                WHEN group_id = ? OR group_id LIKE 'memory:%' THEN group_id
                ELSE ?
              END
          WHERE source_type = 'manual' AND source_id IN (${placeholders})
        `,
        args: [vaultId, MEMORY_EMBED_GROUP_ID, groupId, ...chunk]
      })
      totalCount += count
    }
    return totalCount
  }

  const before = await db.execute({
    sql: `SELECT COUNT(DISTINCT source_id) AS c FROM ${HYBRID_SEARCH_TABLE} WHERE source_type = 'manual'`,
    args: []
  })
  const count = Number((before.rows[0] as { c?: unknown } | undefined)?.c ?? 0)
  if (count === 0) return 0
  await db.execute({
    sql: `
      UPDATE ${HYBRID_SEARCH_TABLE}
      SET source_type = 'memory',
          vault_id = CASE
            WHEN vault_id IS NOT NULL AND vault_id != '' THEN vault_id
            ELSE ?
          END,
          group_id = CASE
            WHEN group_id = ? OR group_id LIKE 'memory:%' THEN group_id
            ELSE ?
          END
      WHERE source_type = 'manual'
    `,
    args: [vaultId, MEMORY_EMBED_GROUP_ID, groupId]
  })
  return count
}
