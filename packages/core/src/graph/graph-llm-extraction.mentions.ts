import type { GraphExtractStore, GraphNodeRow } from '@baishou/database/shared'
import { preferGraphOrigin } from '@baishou/shared'
import type { GraphNodeRawRecord } from '../raw-data/raw-data-source.types'
import type { GraphExtractRawWriter } from '../raw-data/graph-extract-raw'
import { parseJsonObject } from './graph-llm-extraction.prompt'

export type GraphMentionPersistCtx = {
  repo: GraphExtractStore
  graphManager: GraphExtractRawWriter
}

export function graphNodeRowToRawRecord(
  row: {
    id: string
    nodeType: string
    name: string
    discriminator?: string | null
    aliases: string[]
    summary: string
    propsJson: string
    mentionCount: number
    firstSeenAt: number | null
    lastSeenAt: number | null
    origin: string
    shardMonth: string
    createdAt: number
    deletedAt: number | null
    reviewStatus: string
  },
  vaultId: string,
  vaultName: string,
  updatedAt: number
): GraphNodeRawRecord {
  let props: Record<string, unknown> = {}
  try {
    props = JSON.parse(row.propsJson || '{}') as Record<string, unknown>
  } catch {
    props = {}
  }
  return {
    id: row.id,
    schemaVersion: 1,
    vaultId,
    vaultName,
    nodeType: row.nodeType,
    name: row.name,
    discriminator: row.discriminator ?? undefined,
    aliases: row.aliases,
    summary: row.summary,
    props,
    mentionCount: row.mentionCount,
    firstSeenAt: row.firstSeenAt ?? updatedAt,
    lastSeenAt: row.lastSeenAt ?? updatedAt,
    origin: preferGraphOrigin(row.origin),
    shardMonth: row.shardMonth,
    createdAt: row.createdAt,
    updatedAt,
    deletedAt: row.deletedAt,
    reviewStatus:
      row.reviewStatus === 'pending' || row.reviewStatus === 'rejected'
        ? row.reviewStatus
        : 'approved'
  }
}

/** 比较已有图谱节点与待写记录的业务字段（忽略 updatedAt），无实质变更则不重写历史分片 */
export function isGraphNodeRecordUnchanged(
  existing: GraphNodeRow | null | undefined,
  record: GraphNodeRawRecord
): boolean {
  if (!existing || existing.deletedAt != null || record.deletedAt != null) return false
  if (
    existing.nodeType !== record.nodeType ||
    existing.name !== record.name ||
    (existing.discriminator ?? '') !== (record.discriminator ?? '') ||
    existing.summary !== record.summary ||
    existing.mentionCount !== record.mentionCount ||
    (existing.firstSeenAt ?? null) !== (record.firstSeenAt ?? null) ||
    (existing.lastSeenAt ?? null) !== (record.lastSeenAt ?? null) ||
    existing.origin !== record.origin ||
    (existing.shardMonth ?? '') !== (record.shardMonth ?? '') ||
    (existing.reviewStatus || 'approved') !== (record.reviewStatus || 'approved')
  ) {
    return false
  }
  if (
    existing.aliases.length !== record.aliases.length ||
    existing.aliases.some((alias, i) => alias !== record.aliases[i])
  ) {
    return false
  }
  return JSON.stringify(parseJsonObject(existing.propsJson)) === JSON.stringify(record.props ?? {})
}

export async function snapshotNodeMentionCounts(
  repo: GraphExtractStore,
  vaultId: string,
  nodeIds: string[]
): Promise<Map<string, number>> {
  const counts = new Map<string, number>()
  if (nodeIds.length === 0) return counts
  const getNodesByIds = (
    repo as { getNodesByIds?: (vId: string, ids: string[]) => Promise<GraphNodeRow[]> }
  ).getNodesByIds
  if (typeof getNodesByIds === 'function') {
    const fetched = await getNodesByIds.call(repo, vaultId, nodeIds)
    for (const row of fetched) {
      counts.set(row.id, row.mentionCount)
    }
    return counts
  }
  for (const id of nodeIds) {
    const row = await repo.getNodeById(id, vaultId)
    if (row) counts.set(row.id, row.mentionCount)
  }
  return counts
}

export async function writeMentionCountsToJsonl(
  ctx: GraphMentionPersistCtx,
  vaultId: string,
  vaultName: string,
  nodeIds: string[],
  beforeMentionCounts?: ReadonlyMap<string, number>
): Promise<Set<string>> {
  const touchedMonths = new Set<string>()
  if (nodeIds.length === 0) return touchedMonths
  const getNodesByIds = (
    ctx.repo as { getNodesByIds?: (vId: string, ids: string[]) => Promise<GraphNodeRow[]> }
  ).getNodesByIds
  let rows: GraphNodeRow[]
  if (typeof getNodesByIds === 'function') {
    const fetched = await getNodesByIds.call(ctx.repo, vaultId, nodeIds)
    const byId = new Map(fetched.map((r) => [r.id, r]))
    rows = nodeIds.map((id) => byId.get(id)).filter((r): r is GraphNodeRow => Boolean(r))
  } else {
    rows = []
    for (const id of nodeIds) {
      const row = await ctx.repo.getNodeById(id, vaultId)
      if (row) rows.push(row)
    }
  }
  const changedRows = beforeMentionCounts
    ? rows.filter(
        (row) =>
          !beforeMentionCounts.has(row.id) || beforeMentionCounts.get(row.id) !== row.mentionCount
      )
    : rows
  if (changedRows.length === 0) return touchedMonths
  const records = changedRows.map((row) => {
    const writtenAt = Math.max(Date.now(), row.updatedAt ?? 0) + 1
    if (row.shardMonth) touchedMonths.add(row.shardMonth)
    return graphNodeRowToRawRecord(row, vaultId, vaultName, writtenAt)
  })
  const writeRecords = (
    ctx.graphManager as {
      writeRecords?: (r: unknown[], o: { collection: 'nodes' }) => Promise<void>
    }
  ).writeRecords
  if (typeof writeRecords === 'function') {
    await writeRecords.call(ctx.graphManager, records, { collection: 'nodes' })
  } else {
    for (const record of records) {
      await ctx.graphManager.writeRecord(record, { collection: 'nodes' })
    }
  }
  return touchedMonths
}
