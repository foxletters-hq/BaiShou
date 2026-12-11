import type { GraphSyncApply } from '@baishou/database/shared'
import { normalizeGraphDiscriminator, preferGraphOrigin } from '@baishou/shared'
import type { GraphIndexSource } from './graph-index-source'
import type { GraphNodeRawRecord } from './raw-data-source.types'

export const SYNC_YIELD_EVERY_ROWS = 50

export function yieldEventLoop(): Promise<void> {
  return new Promise((resolve) => {
    if (typeof setImmediate === 'function') {
      setImmediate(resolve)
    } else {
      setTimeout(resolve, 0)
    }
  })
}

export function mergeSyncAliases(existing: string[], extra: string[]): string[] {
  const set = new Set<string>()
  for (const a of [...existing, ...extra]) {
    const n = a.trim().replace(/\s+/g, ' ')
    if (n) set.add(n)
  }
  return [...set]
}

export function resolveGraphSyncSummary(
  existing: { origin?: string | null; summary?: string | null } | null | undefined,
  raw: Pick<GraphNodeRawRecord, 'origin' | 'summary'>
): string {
  if (raw.origin === 'user') return raw.summary ?? ''
  if (existing?.origin === 'user') return existing.summary ?? ''
  return raw.summary || existing?.summary || ''
}

export function isExistingNodeIdenticalToRaw(
  existing: NonNullable<Awaited<ReturnType<GraphSyncApply['getNodeById']>>>,
  raw: GraphNodeRawRecord,
  fallbackShardMonth: string,
  embedding: number[] | null | undefined
): boolean {
  if (embedding !== undefined) return false
  if (existing.deletedAt != null || raw.deletedAt != null) return false
  if (existing.updatedAt !== raw.updatedAt) return false
  const normalizedName = raw.name.trim().replace(/\s+/g, ' ')
  if (existing.name !== normalizedName) return false
  if (existing.nodeType !== raw.nodeType) return false
  if ((existing.discriminator ?? '') !== normalizeGraphDiscriminator(raw.discriminator)) {
    return false
  }
  const mergedSummary = resolveGraphSyncSummary(existing, raw)
  if (existing.summary !== mergedSummary) return false
  if (existing.mentionCount !== (raw.mentionCount ?? 1)) return false
  if (existing.reviewStatus !== (raw.reviewStatus ?? 'approved')) return false
  const targetShardMonth = raw.shardMonth || fallbackShardMonth || existing.shardMonth || ''
  if ((existing.shardMonth ?? '') !== targetShardMonth) return false
  if (existing.origin !== preferGraphOrigin(existing.origin, raw.origin)) return false
  if (existing.propsJson !== JSON.stringify(raw.props ?? {})) return false
  const mergedAliases =
    raw.origin === 'user'
      ? mergeSyncAliases([], [raw.name, ...(raw.aliases ?? [])])
      : mergeSyncAliases(existing.aliases ?? [], [raw.name, ...(raw.aliases ?? [])])
  if (
    mergedAliases.length !== (existing.aliases?.length ?? 0) ||
    mergedAliases.some((a, idx) => a !== existing.aliases[idx])
  ) {
    return false
  }
  return true
}

export async function writeBackUniqueMergeNode(
  graphManager: GraphIndexSource,
  repo: GraphSyncApply,
  raw: GraphNodeRawRecord,
  applied: {
    id: string
    remappedFrom?: string
    remappedFromShardMonth?: string
    writeBackSurvivor?: boolean
  },
  vaultId: string
): Promise<void> {
  const loserId = applied.remappedFrom
  const loserMonth = applied.remappedFromShardMonth || raw.shardMonth
  if (loserId && loserMonth && graphManager.removeRecordsFromShard) {
    try {
      await graphManager.removeRecordsFromShard('nodes', loserMonth, [loserId])
    } catch {
      // Loser may only exist in SQLite
    }
  }
  if (!applied.writeBackSurvivor || !graphManager.writeRecord) return
  const live =
    typeof repo.getNodeById === 'function' ? await repo.getNodeById(applied.id, vaultId) : null
  const record: GraphNodeRawRecord = {
    ...raw,
    id: applied.id,
    vaultId,
    aliases: live?.aliases ?? raw.aliases ?? [],
    name: live?.name ?? raw.name,
    summary: live?.summary ?? raw.summary ?? '',
    shardMonth: live?.shardMonth || raw.shardMonth,
    deletedAt: null,
    updatedAt: Date.now()
  }
  if (!record.shardMonth) return
  try {
    await graphManager.writeRecord(record, { collection: 'nodes' })
  } catch {
    // File write-back is best-effort; SQLite already converged
  }
}

export async function deleteGraphNodesPreferBatch(
  repo: GraphSyncApply,
  ids: string[]
): Promise<number> {
  if (ids.length === 0) return 0
  if (typeof repo.softDeleteNodesBatch === 'function') {
    await repo.softDeleteNodesBatch(ids)
    return ids.length
  }
  for (const id of ids) {
    await repo.softDeleteNode(id)
  }
  return ids.length
}

export async function deleteGraphEdgesPreferBatch(
  repo: GraphSyncApply,
  ids: string[]
): Promise<number> {
  if (ids.length === 0) return 0
  if (typeof repo.softDeleteEdgesBatch === 'function') {
    await repo.softDeleteEdgesBatch(ids)
    return ids.length
  }
  for (const id of ids) {
    await repo.softDeleteEdge(id)
  }
  return ids.length
}
