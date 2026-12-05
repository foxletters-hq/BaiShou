import { eq, inArray, sql } from 'drizzle-orm'
import {
  graphNodeIdForEntity,
  normalizeGraphDiscriminator,
  normalizeGraphEdgeReviewFields,
  normalizeGraphName,
  preferGraphOrigin
} from '@baishou/shared'
import { graphEdgesTable, graphNodeAliasesTable, graphNodesTable } from '../schema/graph'
import type { AppDatabase } from '../types'
import {
  deleteAllForVaultDb,
  recountMentionsDb,
  remapEdgeEndpointsDb,
  softDeleteEdgeDb,
  softDeleteEdgesBatchDb,
  softDeleteNodeDb,
  softDeleteNodesBatchDb,
  supersedeEdgeDb,
  supersedeEdgesBySourceRefDb
} from './graph.repository.mutate-edges'
import type { GraphQueryOps } from './graph.repository.query'
import { chunkIds, mergeAliases, serializeVector } from './graph.repository.shared'
import type { UpsertEdgeInput, UpsertNodeInput } from './graph.repository.types'

export class GraphMutateOps {
  constructor(
    private readonly database: AppDatabase,
    private readonly lookup: GraphQueryOps
  ) {}

  async replaceAliases(vaultId: string, nodeId: string, aliases: string[]): Promise<void> {
    await this.database
      .delete(graphNodeAliasesTable)
      .where(eq(graphNodeAliasesTable.nodeId, nodeId))
    const seen = new Set<string>()
    const rowsToInsert: Array<{
      id: string
      vaultId: string
      nodeId: string
      aliasNormalized: string
    }> = []
    for (const a of aliases) {
      const norm = normalizeGraphName(a)
      if (!norm || seen.has(norm)) continue
      seen.add(norm)
      const id =
        typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
          ? crypto.randomUUID()
          : `a_${nodeId}_${norm}`
      rowsToInsert.push({
        id,
        vaultId,
        nodeId,
        aliasNormalized: norm
      })
    }
    if (rowsToInsert.length > 0) {
      await this.database.insert(graphNodeAliasesTable).values(rowsToInsert)
    }
  }

  /**
   * Write a node by id. Without forceId, reuse an exact name/alias hit of the same type.
   * Does not merge by vector similarity — chat/manual writes are explicit.
   */
  async upsertNode(input: UpsertNodeInput): Promise<string> {
    const now = Date.now()
    const name = input.name.trim().replace(/\s+/g, ' ')
    const nameNormalized = normalizeGraphName(name)
    const discriminator = normalizeGraphDiscriminator(input.discriminator)
    const updatedAt = input.updatedAt ?? now
    const createdAt = input.createdAt ?? now

    if (!input.forceId) {
      const existing = (
        await this.lookup.findNodesByNameOrAlias(input.vaultId, name, input.nodeType)
      ).find((row) => row.discriminator === discriminator)
      if (existing) {
        await this.touchNode(existing.id, {
          aliases: mergeAliases(existing.aliases, input.aliases ?? [name]),
          lastSeenAt: input.lastSeenAt ?? now,
          mentionCount: input.mentionCount ?? existing.mentionCount,
          summary: input.summary ?? existing.summary,
          embedding: input.embedding,
          modelId: input.modelId,
          updatedAt,
          name,
          nameNormalized
        })
        return existing.id
      }
    }

    if (!input.id && input.nodeType === 'entry') {
      throw new Error('GraphRepository.upsertNode: entry requires a path-based id')
    }
    const id = input.id ?? graphNodeIdForEntity(input.vaultId, input.nodeType, name, discriminator)

    const aliases = mergeAliases([], input.aliases ?? [name])
    const embeddingBuf = input.embedding?.length ? serializeVector(input.embedding) : null
    const existingById =
      input.existingById !== undefined
        ? input.existingById
        : await this.lookup.getNodeById(id, input.vaultId)
    const origin = preferGraphOrigin(existingById?.origin, input.origin)
    const values = {
      id,
      vaultId: input.vaultId,
      nodeType: input.nodeType,
      name,
      nameNormalized,
      discriminator,
      aliases: JSON.stringify(aliases),
      summary: input.summary ?? '',
      propsJson: input.propsJson ?? '{}',
      embedding: embeddingBuf,
      dimension: input.embedding?.length ?? null,
      modelId: input.modelId ?? '',
      mentionCount: input.mentionCount ?? 1,
      firstSeenAt: input.firstSeenAt != null ? new Date(input.firstSeenAt) : new Date(createdAt),
      lastSeenAt: input.lastSeenAt != null ? new Date(input.lastSeenAt) : new Date(updatedAt),
      origin,
      shardMonth: input.shardMonth ?? '',
      reviewStatus: input.reviewStatus ?? 'approved',
      createdAt: new Date(createdAt),
      updatedAt: new Date(updatedAt),
      deletedAt: input.deletedAt != null ? new Date(input.deletedAt) : null
    }

    const conflictSet = {
      name: values.name,
      nameNormalized: values.nameNormalized,
      discriminator: values.discriminator,
      aliases: values.aliases,
      summary: values.summary,
      propsJson: values.propsJson,
      mentionCount: values.mentionCount,
      lastSeenAt: values.lastSeenAt,
      origin: values.origin,
      shardMonth: values.shardMonth,
      reviewStatus: values.reviewStatus,
      updatedAt: values.updatedAt,
      deletedAt: values.deletedAt,
      ...(input.embedding?.length
        ? {
            embedding: embeddingBuf,
            dimension: input.embedding.length,
            modelId: input.modelId ?? ''
          }
        : {})
    }

    await this.database
      .insert(graphNodesTable)
      .values(values)
      .onConflictDoUpdate({
        target: [graphNodesTable.id],
        set: conflictSet
      })
    await this.replaceAliases(input.vaultId, id, aliases)
    return id
  }

  /**
   * Batch upsert forceId nodes + aliases in a few multi-row SQL statements.
   * Caller may fall back to single-row upsertNode if a unique constraint conflict occurs.
   */
  async upsertNodesBatch(inputs: UpsertNodeInput[]): Promise<void> {
    if (inputs.length === 0) return
    const now = Date.now()
    for (const part of chunkIds(inputs, 35)) {
      if (part.length === 0) continue
      const nodeValues: Array<typeof graphNodesTable.$inferInsert> = []
      const nodeIds: string[] = []
      const aliasRowsToInsert: Array<{
        id: string
        vaultId: string
        nodeId: string
        aliasNormalized: string
      }> = []

      for (const input of part) {
        const name = input.name.trim().replace(/\s+/g, ' ')
        const nameNormalized = normalizeGraphName(name)
        const discriminator = normalizeGraphDiscriminator(input.discriminator)
        const updatedAt = input.updatedAt ?? now
        const createdAt = input.createdAt ?? now
        const id =
          input.id ?? graphNodeIdForEntity(input.vaultId, input.nodeType, name, discriminator)
        const aliases = mergeAliases([], input.aliases ?? [name])
        const embeddingBuf = input.embedding?.length ? serializeVector(input.embedding) : null
        const origin = preferGraphOrigin(input.existingById?.origin, input.origin)

        nodeIds.push(id)
        nodeValues.push({
          id,
          vaultId: input.vaultId,
          nodeType: input.nodeType,
          name,
          nameNormalized,
          discriminator,
          aliases: JSON.stringify(aliases),
          summary: input.summary ?? '',
          propsJson: input.propsJson ?? '{}',
          embedding: embeddingBuf,
          dimension: input.embedding?.length ?? null,
          modelId: input.modelId ?? '',
          mentionCount: input.mentionCount ?? 1,
          firstSeenAt:
            input.firstSeenAt != null ? new Date(input.firstSeenAt) : new Date(createdAt),
          lastSeenAt: input.lastSeenAt != null ? new Date(input.lastSeenAt) : new Date(updatedAt),
          origin,
          shardMonth: input.shardMonth ?? '',
          reviewStatus: input.reviewStatus ?? 'approved',
          createdAt: new Date(createdAt),
          updatedAt: new Date(updatedAt),
          deletedAt: input.deletedAt != null ? new Date(input.deletedAt) : null
        })

        const seenNorm = new Set<string>()
        for (const a of aliases) {
          const norm = normalizeGraphName(a)
          if (!norm || seenNorm.has(norm)) continue
          seenNorm.add(norm)
          const aliasId =
            typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
              ? crypto.randomUUID()
              : `a_${id}_${norm}`
          aliasRowsToInsert.push({
            id: aliasId,
            vaultId: input.vaultId,
            nodeId: id,
            aliasNormalized: norm
          })
        }
      }

      await this.database
        .insert(graphNodesTable)
        .values(nodeValues)
        .onConflictDoUpdate({
          target: [graphNodesTable.id],
          set: {
            name: sql`excluded.name`,
            nameNormalized: sql`excluded.name_normalized`,
            discriminator: sql`excluded.discriminator`,
            aliases: sql`excluded.aliases`,
            summary: sql`excluded.summary`,
            propsJson: sql`excluded.props_json`,
            mentionCount: sql`excluded.mention_count`,
            lastSeenAt: sql`excluded.last_seen_at`,
            origin: sql`excluded.origin`,
            shardMonth: sql`excluded.shard_month`,
            reviewStatus: sql`excluded.review_status`,
            updatedAt: sql`excluded.updated_at`,
            deletedAt: sql`excluded.deleted_at`,
            embedding: sql`COALESCE(excluded.embedding, ${graphNodesTable.embedding})`,
            dimension: sql`COALESCE(excluded.dimension, ${graphNodesTable.dimension})`,
            modelId: sql`CASE WHEN excluded.embedding IS NOT NULL THEN excluded.model_id ELSE ${graphNodesTable.modelId} END`
          }
        })

      await this.database
        .delete(graphNodeAliasesTable)
        .where(inArray(graphNodeAliasesTable.nodeId, nodeIds))

      for (const aliasChunk of chunkIds(aliasRowsToInsert, 120)) {
        if (aliasChunk.length > 0) {
          await this.database.insert(graphNodeAliasesTable).values(aliasChunk)
        }
      }
    }
  }

  private async touchNode(
    id: string,
    patch: {
      aliases: string[]
      lastSeenAt: number
      mentionCount: number
      summary: string
      embedding?: number[] | null
      modelId?: string
      updatedAt: number
      name?: string
      nameNormalized?: string
    }
  ): Promise<void> {
    const set: Record<string, unknown> = {
      aliases: JSON.stringify(patch.aliases),
      lastSeenAt: new Date(patch.lastSeenAt),
      mentionCount: patch.mentionCount,
      summary: patch.summary,
      updatedAt: new Date(patch.updatedAt),
      deletedAt: null
    }
    if (patch.name) set.name = patch.name
    if (patch.nameNormalized) set.nameNormalized = patch.nameNormalized
    if (patch.embedding?.length) {
      set.embedding = serializeVector(patch.embedding)
      set.dimension = patch.embedding.length
      if (patch.modelId) set.modelId = patch.modelId
    }
    await this.database.update(graphNodesTable).set(set).where(eq(graphNodesTable.id, id))
    const node = await this.lookup.getNodeById(id)
    if (node) await this.replaceAliases(node.vaultId, id, patch.aliases)
  }

  async upsertEdge(input: UpsertEdgeInput): Promise<string> {
    const now = Date.now()
    const createdAt = input.createdAt ?? now
    const updatedAt = input.updatedAt ?? now
    const review = normalizeGraphEdgeReviewFields({
      confidence: input.confidence,
      reviewStatus: input.reviewStatus,
      fallbackConfidence: 100
    })
    const values = {
      id: input.id,
      vaultId: input.vaultId,
      fromId: input.fromId,
      toId: input.toId,
      edgeType: input.edgeType,
      propsJson: input.propsJson ?? '{}',
      validFrom: input.validFrom != null ? new Date(input.validFrom) : null,
      validTo: input.validTo != null ? new Date(input.validTo) : null,
      isCurrent: input.isCurrent ?? true,
      sourceKind: input.sourceKind ?? 'manual',
      sourceRef: input.sourceRef ?? null,
      sourceExcerpt: input.sourceExcerpt ?? '',
      sourceContentHash: input.sourceContentHash ?? null,
      confidence: review.confidence,
      origin: input.origin ?? 'ai',
      reviewStatus: review.reviewStatus,
      shardMonth: input.shardMonth,
      createdAt: new Date(createdAt),
      updatedAt: new Date(updatedAt),
      deletedAt: input.deletedAt != null ? new Date(input.deletedAt) : null
    }
    await this.database
      .insert(graphEdgesTable)
      .values(values)
      .onConflictDoUpdate({
        target: [graphEdgesTable.id],
        set: {
          fromId: values.fromId,
          toId: values.toId,
          edgeType: values.edgeType,
          propsJson: values.propsJson,
          validFrom: values.validFrom,
          validTo: values.validTo,
          isCurrent: values.isCurrent,
          sourceKind: values.sourceKind,
          sourceRef: values.sourceRef,
          sourceExcerpt: values.sourceExcerpt,
          sourceContentHash: values.sourceContentHash,
          confidence: values.confidence,
          origin: values.origin,
          reviewStatus: values.reviewStatus,
          shardMonth: values.shardMonth,
          updatedAt: values.updatedAt,
          deletedAt: values.deletedAt
        }
      })
    return input.id
  }

  async upsertEdgesBatch(inputs: UpsertEdgeInput[]): Promise<void> {
    if (inputs.length === 0) return
    const now = Date.now()
    for (const part of chunkIds(inputs, 40)) {
      if (part.length === 0) continue
      const edgeValues = part.map((input) => {
        const createdAt = input.createdAt ?? now
        const updatedAt = input.updatedAt ?? now
        const review = normalizeGraphEdgeReviewFields({
          confidence: input.confidence,
          reviewStatus: input.reviewStatus,
          fallbackConfidence: 100
        })
        return {
          id: input.id,
          vaultId: input.vaultId,
          fromId: input.fromId,
          toId: input.toId,
          edgeType: input.edgeType,
          propsJson: input.propsJson ?? '{}',
          validFrom: input.validFrom != null ? new Date(input.validFrom) : null,
          validTo: input.validTo != null ? new Date(input.validTo) : null,
          isCurrent: input.isCurrent ?? true,
          sourceKind: input.sourceKind ?? 'manual',
          sourceRef: input.sourceRef ?? null,
          sourceExcerpt: input.sourceExcerpt ?? '',
          sourceContentHash: input.sourceContentHash ?? null,
          confidence: review.confidence,
          origin: input.origin ?? 'ai',
          reviewStatus: review.reviewStatus,
          shardMonth: input.shardMonth,
          createdAt: new Date(createdAt),
          updatedAt: new Date(updatedAt),
          deletedAt: input.deletedAt != null ? new Date(input.deletedAt) : null
        }
      })

      await this.database
        .insert(graphEdgesTable)
        .values(edgeValues)
        .onConflictDoUpdate({
          target: [graphEdgesTable.id],
          set: {
            fromId: sql`excluded.from_id`,
            toId: sql`excluded.to_id`,
            edgeType: sql`excluded.edge_type`,
            propsJson: sql`excluded.props_json`,
            validFrom: sql`excluded.valid_from`,
            validTo: sql`excluded.valid_to`,
            isCurrent: sql`excluded.is_current`,
            sourceKind: sql`excluded.source_kind`,
            sourceRef: sql`excluded.source_ref`,
            sourceExcerpt: sql`excluded.source_excerpt`,
            sourceContentHash: sql`excluded.source_content_hash`,
            confidence: sql`excluded.confidence`,
            origin: sql`excluded.origin`,
            reviewStatus: sql`excluded.review_status`,
            shardMonth: sql`excluded.shard_month`,
            updatedAt: sql`excluded.updated_at`,
            deletedAt: sql`excluded.deleted_at`
          }
        })
    }
  }

  async supersedeEdge(edgeId: string, validTo: number): Promise<void> {
    await supersedeEdgeDb(this.database, edgeId, validTo)
  }

  async supersedeEdgesBySourceRef(
    vaultId: string,
    sourceRef: string,
    opts?: { keepUserOrigin?: boolean; exceptIds?: ReadonlySet<string> }
  ): Promise<void> {
    await supersedeEdgesBySourceRefDb(this.database, vaultId, sourceRef, opts)
  }

  /** Removes the node row. Incident edges are removed unless cascadeEdges is false. */
  async softDeleteNode(id: string, opts?: { cascadeEdges?: boolean }): Promise<void> {
    await softDeleteNodeDb(this.database, id, opts)
  }

  async softDeleteNodesBatch(ids: string[], opts?: { cascadeEdges?: boolean }): Promise<void> {
    await softDeleteNodesBatchDb(this.database, ids, opts)
  }

  async remapEdgeEndpoints(vaultId: string, fromId: string, toId: string): Promise<void> {
    await remapEdgeEndpointsDb(this.database, vaultId, fromId, toId)
  }

  /** Removes the edge row. */
  async softDeleteEdge(id: string): Promise<void> {
    await softDeleteEdgeDb(this.database, id)
  }

  async softDeleteEdgesBatch(ids: string[]): Promise<void> {
    await softDeleteEdgesBatchDb(this.database, ids)
  }

  /**
   * Recount mention_count from current live edge endpoints for the given nodes
   * (or all nodes in vault when nodeIds omitted).
   */
  async recountMentions(vaultId: string, nodeIds?: string[]): Promise<void> {
    await recountMentionsDb(this.database, vaultId, nodeIds)
  }

  async deleteAllForVault(vaultId: string): Promise<void> {
    await deleteAllForVaultDb(this.database, vaultId)
  }
}
