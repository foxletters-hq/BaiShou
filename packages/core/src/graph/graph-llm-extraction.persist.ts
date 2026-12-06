import type { GraphExtractStore, GraphNodeRow } from '@baishou/database/shared'
import {
  appendAmbiguousSourceRef,
  applyAlignedSimilarPendingToProps,
  entityAlignKey,
  graphEdgeId,
  graphReviewStatusFromConfidence,
  legacyEntryNodeIdForFilePath,
  normalizeGraphName,
  preferGraphOrigin
} from '@baishou/shared'
import type { GraphEdgeRawRecord, GraphNodeRawRecord } from '../raw-data/raw-data-source.types'
import type { GraphExtractRawWriter } from '../raw-data/graph-extract-raw'
import {
  findOrCreateGraphNode,
  resolveGraphEndpointId,
  type ResolveGraphEndpointResult
} from './find-or-create-graph-node'
import { alignedEmbeddingForNodeCard, type AlignedEntity } from './graph-entity-align'
import { isDisallowedGraphEntityName, sanitizeGraphEntityAliases } from './graph-entity-name.guard'
import type { GraphExtractDraft } from './graph-llm-extraction.types'
import { parseJsonObject } from './graph-llm-extraction.prompt'
import {
  graphNodeRowToRawRecord,
  isGraphNodeRecordUnchanged,
  snapshotNodeMentionCounts,
  writeMentionCountsToJsonl
} from './graph-llm-extraction.mentions'

export { graphNodeRowToRawRecord, snapshotNodeMentionCounts, writeMentionCountsToJsonl }

export type GraphExtractPersistCtx = {
  repo: GraphExtractStore
  graphManager: GraphExtractRawWriter
  nodeCache?: Map<string, GraphNodeRow | null>
  deferSupersede?: boolean
}

function rawRecordToCachedNodeRow(
  record: GraphNodeRawRecord,
  previous?: GraphNodeRow | null
): GraphNodeRow {
  return {
    id: record.id,
    vaultId: record.vaultId,
    nodeType: record.nodeType,
    name: record.name,
    nameNormalized: normalizeGraphName(record.name),
    discriminator: record.discriminator ?? previous?.discriminator ?? '',
    aliases: record.aliases,
    summary: record.summary,
    propsJson: JSON.stringify(record.props ?? {}),
    mentionCount: record.mentionCount,
    firstSeenAt: record.firstSeenAt,
    lastSeenAt: record.lastSeenAt,
    origin: record.origin,
    shardMonth: record.shardMonth,
    reviewStatus: record.reviewStatus ?? 'approved',
    modelId: previous?.modelId ?? '',
    dimension: previous?.dimension ?? null,
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
    deletedAt: record.deletedAt
  }
}

export function bindEndpointName(
  nameToId: Map<string, ResolveGraphEndpointResult>,
  name: string,
  id: string,
  ambiguous: boolean
): void {
  const key = normalizeGraphName(name)
  if (!key) return
  nameToId.set(key, { id, ambiguous })
}

export function reviewStatusForAmbiguousEndpoint(
  status: 'approved' | 'pending' | 'rejected',
  ambiguous: boolean
): 'approved' | 'pending' | 'rejected' {
  if (!ambiguous) return status
  // 已驳回比待确认更严，多候选不能把它放宽
  if (status === 'rejected') return 'rejected'
  return 'pending'
}

export async function appendAmbiguousSourceRefsToBareNodes(
  ctx: GraphExtractPersistCtx,
  input: {
    vaultId: string
    vaultName: string
    sourceRef: string
    now: number
    ambiguousNodeIds: Set<string>
    nodeRecords: GraphNodeRawRecord[]
  }
): Promise<void> {
  const written = new Map(input.nodeRecords.map((record) => [record.id, record]))
  for (const id of input.ambiguousNodeIds) {
    const existing = written.get(id)
    if (existing) {
      existing.props = appendAmbiguousSourceRef(existing.props, input.sourceRef)
      existing.updatedAt = input.now
      continue
    }
    const row = ctx.nodeCache?.has(id)
      ? (ctx.nodeCache.get(id) ?? null)
      : await ctx.repo.getNodeById(id, input.vaultId)
    if (!row) continue
    const record = graphNodeRowToRawRecord(row, input.vaultId, input.vaultName, input.now)
    const prevPropsJson = JSON.stringify(record.props ?? {})
    record.props = appendAmbiguousSourceRef(record.props, input.sourceRef)
    if (JSON.stringify(record.props ?? {}) === prevPropsJson) continue
    input.nodeRecords.push(record)
    written.set(id, record)
  }
}

export async function persistGraphExtractDraft(
  ctx: GraphExtractPersistCtx,
  draft: GraphExtractDraft,
  aligned: Map<string, AlignedEntity>,
  now: number
): Promise<{
  nodeIds: string[]
  embeddings: Array<{ id: string; embedding: number[]; text: string }>
  removedFromShard?: boolean
  supersede?: { sourceRef: string; exceptIds: Set<string>; shardMonth: string }
}> {
  const { vaultId, vaultName, filePath, hash, dateStr, shardMonth, validFrom } = draft
  const sourceRef = dateStr || filePath
  const nameToId = new Map<string, ResolveGraphEndpointResult>()
  const nodeRecords: GraphNodeRawRecord[] = []
  const edgeRecords: GraphEdgeRawRecord[] = []
  const touchedNodeIds: string[] = []
  const alignedEmbeddings: Array<{ id: string; embedding: number[]; text: string }> = []
  const ambiguousNodeIds = new Set<string>()

  const entryName = dateStr || '日记'
  const legacyEntryId = legacyEntryNodeIdForFilePath(filePath)
  const entryCreated = await findOrCreateGraphNode(ctx.repo, {
    vaultId,
    vaultName,
    nodeType: 'entry',
    name: entryName,
    aliases: dateStr ? [dateStr] : [],
    shardMonth,
    entryFilePath: filePath,
    origin: 'ai',
    reviewStatus: 'approved',
    now,
    seenAt: validFrom,
    existingByIdCache: ctx.nodeCache
  })
  if (
    !entryCreated.reused ||
    !isGraphNodeRecordUnchanged(entryCreated.existingRow, entryCreated.record)
  ) {
    nodeRecords.push(entryCreated.record)
  }
  touchedNodeIds.push(entryCreated.id)
  bindEndpointName(nameToId, entryName, entryCreated.id, false)
  if (dateStr) bindEndpointName(nameToId, dateStr, entryCreated.id, false)
  bindEndpointName(nameToId, 'entry', entryCreated.id, false)
  bindEndpointName(nameToId, '日记', entryCreated.id, false)

  for (const ent of draft.entities) {
    if (isDisallowedGraphEntityName(ent.name)) continue
    const hit = aligned.get(entityAlignKey(ent.type, ent.name))
    const resolvedName = hit?.canonicalName || ent.name
    if (isDisallowedGraphEntityName(resolvedName)) continue
    const sanitizedAliases = sanitizeGraphEntityAliases(hit?.aliases ?? ent.aliases)
    const created = await findOrCreateGraphNode(ctx.repo, {
      vaultId,
      vaultName,
      nodeType: ent.type,
      name: resolvedName,
      aliases: sanitizedAliases,
      summary: hit?.origin === 'user' ? hit.summary : hit?.summary || ent.summary,
      shardMonth,
      origin: 'ai',
      reviewStatus: graphReviewStatusFromConfidence(ent.confidence),
      now,
      seenAt: validFrom,
      forceId: hit?.id,
      existingByIdCache: ctx.nodeCache
    })
    const ambiguous = hit?.ambiguous === true || created.ambiguous
    if (ambiguous) {
      // 边先挂裸名，出处进复核清单，避免同名不同人被静默写死
      created.record.props = appendAmbiguousSourceRef(created.record.props, sourceRef)
      ambiguousNodeIds.add(created.id)
    }
    created.record.props = applyAlignedSimilarPendingToProps(created.record.props, hit)
    if (!created.reused || !isGraphNodeRecordUnchanged(created.existingRow, created.record)) {
      nodeRecords.push(created.record)
    }
    touchedNodeIds.push(created.id)
    bindEndpointName(nameToId, ent.name, created.id, ambiguous)
    if (hit?.canonicalName) bindEndpointName(nameToId, hit.canonicalName, created.id, ambiguous)
    const reusable = alignedEmbeddingForNodeCard(hit, created.record.name, created.record.summary)
    if (reusable) alignedEmbeddings.push({ id: created.id, ...reusable })
  }

  const typeByName = new Map<string, string>()
  for (const ent of draft.entities) {
    if (isDisallowedGraphEntityName(ent.name)) continue
    const key = normalizeGraphName(ent.name)
    if (key) typeByName.set(key, ent.type)
  }
  const edgeGuardOpts = { allowedEntryNames: [dateStr, entryName, 'entry', '日记'] }
  for (const edge of draft.edges) {
    if (
      isDisallowedGraphEntityName(edge.from, edgeGuardOpts) ||
      isDisallowedGraphEntityName(edge.to, edgeGuardOpts)
    ) {
      continue
    }
    const from = await resolveGraphEndpointId(ctx.repo, vaultId, edge.from, nameToId, {
      nodeType: typeByName.get(normalizeGraphName(edge.from)),
      role: 'from',
      sourceRef
    })
    const to = await resolveGraphEndpointId(ctx.repo, vaultId, edge.to, nameToId, {
      nodeType: typeByName.get(normalizeGraphName(edge.to)),
      role: 'to',
      sourceRef
    })
    if (!from || !to) continue
    if (from.ambiguous) ambiguousNodeIds.add(from.id)
    if (to.ambiguous) ambiguousNodeIds.add(to.id)
    const reviewStatus = reviewStatusForAmbiguousEndpoint(
      graphReviewStatusFromConfidence(edge.confidence),
      from.ambiguous || to.ambiguous
    )
    edgeRecords.push({
      id: graphEdgeId(vaultId, from.id, to.id, edge.type, sourceRef),
      schemaVersion: 1,
      vaultId,
      vaultName,
      fromId: from.id,
      toId: to.id,
      edgeType: edge.type,
      props: {},
      validFrom,
      validTo: null,
      isCurrent: true,
      sourceKind: 'diary',
      sourceRef,
      sourceExcerpt: edge.excerpt,
      sourceContentHash: hash,
      confidence: edge.confidence,
      origin: 'ai',
      reviewStatus,
      shardMonth,
      createdAt: validFrom,
      updatedAt: now,
      deletedAt: null
    })
    touchedNodeIds.push(from.id, to.id)
  }

  await appendAmbiguousSourceRefsToBareNodes(ctx, {
    vaultId,
    vaultName,
    sourceRef,
    now,
    ambiguousNodeIds,
    nodeRecords
  })

  const writeRecords = (
    ctx.graphManager as {
      writeRecords?: (r: unknown[], o: { collection: 'nodes' | 'edges' }) => Promise<void>
    }
  ).writeRecords
  if (nodeRecords.length > 0) {
    if (typeof writeRecords === 'function') {
      await writeRecords.call(ctx.graphManager, nodeRecords, { collection: 'nodes' })
    } else {
      for (const record of nodeRecords) {
        await ctx.graphManager.writeRecord(record, { collection: 'nodes' })
      }
    }
  }
  if (ctx.nodeCache) {
    for (const record of nodeRecords) {
      ctx.nodeCache.set(
        record.id,
        rawRecordToCachedNodeRow(record, ctx.nodeCache.get(record.id) ?? null)
      )
    }
  }
  let removedFromShard = false
  const existingLegacy = ctx.nodeCache?.has(legacyEntryId)
    ? (ctx.nodeCache.get(legacyEntryId) ?? null)
    : await ctx.repo.getNodeById(legacyEntryId, vaultId)
  if (existingLegacy && legacyEntryId !== entryCreated.id) {
    removedFromShard = true
    ctx.nodeCache?.set(legacyEntryId, null)
    const listEdges = ctx.repo.listEdgesTouching
    if (typeof listEdges === 'function') {
      const touching = await listEdges.call(ctx.repo, vaultId, legacyEntryId)
      for (const edge of touching) {
        const month = edge.shardMonth || shardMonth
        if (!month) continue
        const fromId = edge.fromId === legacyEntryId ? entryCreated.id : edge.fromId
        const toId = edge.toId === legacyEntryId ? entryCreated.id : edge.toId
        if (fromId === toId) {
          try {
            await ctx.graphManager.removeRecordsFromShard('edges', month, [edge.id])
          } catch {
            // Self-loop may already be absent on disk
          }
          continue
        }
        await ctx.graphManager.writeRecord(
          {
            id: edge.id,
            schemaVersion: 1,
            vaultId,
            vaultName,
            fromId,
            toId,
            edgeType: edge.edgeType,
            props: parseJsonObject(edge.propsJson),
            validFrom: edge.validFrom,
            validTo: edge.validTo,
            isCurrent: edge.isCurrent,
            sourceKind: edge.sourceKind,
            sourceRef: edge.sourceRef,
            sourceExcerpt: edge.sourceExcerpt,
            sourceContentHash: edge.sourceContentHash,
            confidence: edge.confidence,
            origin: preferGraphOrigin(edge.origin),
            reviewStatus:
              edge.reviewStatus === 'pending' || edge.reviewStatus === 'rejected'
                ? edge.reviewStatus
                : 'approved',
            shardMonth: month,
            createdAt: edge.createdAt,
            updatedAt: now,
            deletedAt: null
          },
          { collection: 'edges' }
        )
      }
    }
    try {
      await ctx.graphManager.removeRecordsFromShard(
        'nodes',
        existingLegacy.shardMonth || shardMonth,
        [legacyEntryId]
      )
    } catch {
      // Legacy may already be absent on disk
    }
  }
  const newEdgeIds = new Set<string>()
  for (const record of edgeRecords) {
    newEdgeIds.add(record.id)
  }
  if (edgeRecords.length > 0) {
    if (typeof writeRecords === 'function') {
      await writeRecords.call(ctx.graphManager, edgeRecords, { collection: 'edges' })
    } else {
      for (const record of edgeRecords) {
        await ctx.graphManager.writeRecord(record, { collection: 'edges' })
      }
    }
  }
  let supersede: { sourceRef: string; exceptIds: Set<string>; shardMonth: string } | undefined
  if (shouldSupersedeDiaryAiEdges(newEdgeIds)) {
    if (ctx.deferSupersede) {
      supersede = { sourceRef, exceptIds: newEdgeIds, shardMonth }
    } else {
      await ctx.graphManager.supersedeAiEdgesBySourceRef(sourceRef, {
        exceptIds: newEdgeIds,
        shardMonth
      })
    }
  }
  return { nodeIds: touchedNodeIds, embeddings: alignedEmbeddings, removedFromShard, supersede }
}

/** 抽空或端点全解析失败时，不得把该日旧 AI 边标成失效。 */
export function shouldSupersedeDiaryAiEdges(keptEdgeIds: ReadonlySet<string>): boolean {
  return keptEdgeIds.size > 0
}
