import type { GraphSyncApply } from '@baishou/database/shared'
import { graphNodeCardText, isVaultId, logger, shouldReuseGraphNodeEmbed } from '@baishou/shared'
import type { GraphEdgeRawRecord, GraphNodeRawRecord } from './raw-data-source.types'
import { collapseJsonlById } from './stores/monthly-jsonl.store'
import type { GraphIndexSource } from './graph-index-source'
import { isValidGraphCollectionRecord } from './graph-record-guard.util'
import {
  collectAbsentDeleteIds,
  collectPresentMonths,
  type GraphAbsentSweepMode
} from './graph-orphan-sweep.util'
import {
  deleteGraphEdgesPreferBatch,
  deleteGraphNodesPreferBatch,
  isExistingNodeIdenticalToRaw,
  resolveGraphSyncSummary,
  SYNC_YIELD_EVERY_ROWS,
  writeBackUniqueMergeNode,
  yieldEventLoop
} from './graph-sync.helpers'

export interface GraphSyncEmbedder {
  embedQuery?(text: string): Promise<number[] | null>
  modelId?: string
}

export type GraphPrecomputedNodeEmbedding = {
  embedding: number[]
  text: string
  modelId?: string
}

export interface GraphPendingIndexSyncOpts {
  absentSweep?: GraphAbsentSweepMode
  deletedShardPaths?: string[]
  vaultId?: string
  /** 对齐阶段已算出的节点向量。名片文本对得上才用，对不上当没传。 */
  precomputedNodeEmbeddings?: ReadonlyMap<string, GraphPrecomputedNodeEmbedding>
}

export interface GraphPendingIndexSync {
  syncPendingIndex(opts?: GraphPendingIndexSyncOpts): Promise<{
    shards: number
    nodesUpserted: number
    edgesUpserted: number
    deleted: number
    skippedNoVaultId: number
  }>
}

/**
 * pending-index → GraphRepository (file first, then SQLite).
 * Rows without vaultId are skipped and never participate in orphan sweeps.
 * Absence deletes only rows whose shardMonth file is present locally (or deleted by sync).
 */
export class GraphSyncService implements GraphPendingIndexSync {
  private readonly shardRowsCache = new Map<
    string,
    {
      contentHash: string
      rows: Array<{
        id: string
        vaultId?: string
        vaultName?: string
        updatedAt: number
        deletedAt?: number | null
      }>
    }
  >()
  private lastSweptSignature: string | null = null

  constructor(
    private readonly graphManager: GraphIndexSource,
    private readonly repo: GraphSyncApply,
    private readonly embedder?: GraphSyncEmbedder | null
  ) {}

  private async readCollapsedShardCached(shard: {
    relativePath: string
    contentHash: string
  }): Promise<
    Array<{
      id: string
      vaultId?: string
      vaultName?: string
      updatedAt: number
      deletedAt?: number | null
    }>
  > {
    const hash = shard.contentHash
    if (hash && hash !== 'dirty') {
      const cached = this.shardRowsCache.get(shard.relativePath)
      if (cached && cached.contentHash === hash) {
        return cached.rows
      }
    }
    const rows = collapseJsonlById(
      (await this.graphManager.readShardRecords(shard.relativePath)) as Array<{
        id: string
        vaultId?: string
        vaultName?: string
        updatedAt: number
        deletedAt?: number | null
      }>
    )
    if (hash && hash !== 'dirty') {
      this.shardRowsCache.set(shard.relativePath, { contentHash: hash, rows })
    }
    return rows
  }

  async syncPendingIndex(opts?: GraphPendingIndexSyncOpts): Promise<{
    shards: number
    nodesUpserted: number
    edgesUpserted: number
    deleted: number
    skippedNoVaultId: number
  }> {
    let prefetchedVaultId: string | null = null
    let prefetchedLiveNodes: Array<{ id: string; shardMonth: string }> | null = null
    let prefetchedLiveEdges: Array<{ id: string; shardMonth: string }> | null = null

    if (opts?.absentSweep !== 'off' && opts?.vaultId && this.graphManager.invalidateIndexedHashes) {
      const normalizedVaultId = opts.vaultId.trim()
      if (typeof this.repo.hasAnyLiveNodeOrEdge === 'function') {
        const hasLive = await this.repo.hasAnyLiveNodeOrEdge(opts.vaultId)
        if (!hasLive) {
          await this.graphManager.invalidateIndexedHashes()
        }
      } else {
        const liveNodes =
          typeof this.repo.listLiveNodeRefs === 'function'
            ? await this.repo.listLiveNodeRefs(opts.vaultId)
            : null
        const liveEdges =
          typeof this.repo.listLiveEdgeRefs === 'function'
            ? await this.repo.listLiveEdgeRefs(opts.vaultId)
            : null
        if ((liveNodes?.length ?? 0) === 0 && (liveEdges?.length ?? 0) === 0) {
          await this.graphManager.invalidateIndexedHashes()
        }
        if (normalizedVaultId) {
          prefetchedVaultId = normalizedVaultId
          prefetchedLiveNodes = liveNodes
          prefetchedLiveEdges = liveEdges
        }
      }
    }

    const pending = await this.graphManager.listPendingIndex()
    let nodesUpserted = 0
    let edgesUpserted = 0
    let deleted = 0
    let skippedNoVaultId = 0
    const liveNodeIdsByVault = new Map<string, Set<string>>()
    const liveEdgeIdsByVault = new Map<string, Set<string>>()
    const syncedShardPaths = new Set<string>()
    const trackLiveIds = opts?.absentSweep !== 'off'

    for (const shard of pending) {
      const [collection] = shard.relativePath.split(/[/\\]/)
      if (collection === 'extract-state') {
        await this.graphManager.commitIndexed(collection, shard.relativePath, shard.contentHash)
        continue
      }

      const rows = await this.readCollapsedShardCached(shard)
      const malformedRowIds: string[] = []

      if (trackLiveIds && (collection === 'nodes' || collection === 'edges')) {
        syncedShardPaths.add(shard.relativePath)
        const bucket = collection === 'nodes' ? liveNodeIdsByVault : liveEdgeIdsByVault
        for (const row of rows) {
          if (!row?.id || row.deletedAt != null) continue
          if (!isValidGraphCollectionRecord(row, collection)) continue
          const vid = row.vaultId?.trim()
          if (vid && isVaultId(vid)) {
            let set = bucket.get(vid)
            if (!set) {
              set = new Set()
              bucket.set(vid, set)
            }
            set.add(row.id)
          }
        }
      }

      if (collection === 'nodes') {
        const existingByVaultAndId = new Map<
          string,
          Awaited<ReturnType<GraphSyncApply['getNodeById']>>
        >()
        if (typeof this.repo.getNodesByIds === 'function') {
          const idsByVault = new Map<string, string[]>()
          for (const raw of rows as GraphNodeRawRecord[]) {
            if (!raw?.id || raw.deletedAt != null) continue
            if (!isValidGraphCollectionRecord(raw, 'nodes')) continue
            const vid = raw.vaultId?.trim()
            if (!vid || !isVaultId(vid)) continue
            let list = idsByVault.get(vid)
            if (!list) {
              list = []
              idsByVault.set(vid, list)
            }
            list.push(raw.id)
          }
          for (const [vid, ids] of idsByVault) {
            const existingRows = await this.repo.getNodesByIds(vid, ids)
            for (const row of existingRows) {
              existingByVaultAndId.set(`${vid}:${row.id}`, row)
            }
          }
        }

        let step = 0
        const batchQueue: Array<{
          raw: GraphNodeRawRecord
          vaultId: string
          row: NonNullable<Parameters<NonNullable<GraphSyncApply['applyRawNodesBatch']>>[0]>[number]
        }> = []
        const hasBatchApply = typeof this.repo.applyRawNodesBatch === 'function'
        const flushNodeBatch = async () => {
          if (batchQueue.length === 0) return
          const current = batchQueue.splice(0, batchQueue.length)
          if (hasBatchApply) {
            const appliedList = await this.repo.applyRawNodesBatch!(current.map((c) => c.row))
            for (let i = 0; i < current.length; i++) {
              const applied = appliedList[i]
              const item = current[i]!
              if (applied && applied.remappedFrom) {
                await writeBackUniqueMergeNode(
                  this.graphManager,
                  this.repo,
                  item.raw,
                  applied,
                  item.vaultId
                )
              }
            }
          } else {
            for (const item of current) {
              const applied = await this.repo.applyRawNode(item.row)
              if (applied && applied.remappedFrom) {
                await writeBackUniqueMergeNode(
                  this.graphManager,
                  this.repo,
                  item.raw,
                  applied,
                  item.vaultId
                )
              }
            }
          }
          nodesUpserted += current.length
        }

        for (const raw of rows as GraphNodeRawRecord[]) {
          if (!raw?.id) continue
          if (
            raw.deletedAt == null &&
            (typeof raw.name !== 'string' ||
              !raw.name.trim() ||
              !isValidGraphCollectionRecord(raw, 'nodes'))
          ) {
            malformedRowIds.push(raw.id)
            continue
          }
          if (step > 0 && step % SYNC_YIELD_EVERY_ROWS === 0) {
            await flushNodeBatch()
            await yieldEventLoop()
          }
          step += 1
          const vaultId = raw.vaultId?.trim()
          if (!vaultId || !isVaultId(vaultId)) {
            skippedNoVaultId += 1
            continue
          }
          if (raw.deletedAt != null) {
            await flushNodeBatch()
            await this.repo.softDeleteNode(raw.id)
            deleted += 1
            continue
          }
          const cacheKey = `${vaultId}:${raw.id}`
          let embedding: number[] | null | undefined
          let resolvedModelId: string | undefined = this.embedder?.modelId?.trim() || undefined
          const cardText = graphNodeCardText(raw.name, raw.summary)
          const precomputed = opts?.precomputedNodeEmbeddings?.get(raw.id)
          const precomputedMatch = !!precomputed?.embedding.length && precomputed.text === cardText
          const existing = precomputedMatch
            ? typeof this.repo.getNodesByIds === 'function'
              ? (existingByVaultAndId.get(cacheKey) ?? null)
              : null
            : typeof this.repo.getNodesByIds === 'function'
              ? (existingByVaultAndId.get(cacheKey) ?? null)
              : typeof this.repo.getNodeById === 'function'
                ? await this.repo.getNodeById(raw.id, vaultId)
                : null
          if (precomputedMatch) {
            const candidateModelId = precomputed.modelId?.trim() || resolvedModelId
            if (candidateModelId) {
              embedding = precomputed.embedding
              resolvedModelId = candidateModelId
            }
          } else {
            // 已有向量且同模型时，还要名片文本一致才跳过；改名/改摘要必须按新名片重算。
            const effectiveSummary = resolveGraphSyncSummary(existing, raw)
            const reuseEmbed = shouldReuseGraphNodeEmbed({
              existing,
              incomingName: raw.name,
              incomingSummary: effectiveSummary,
              embedderModelId: resolvedModelId
            })
            if (this.embedder?.embedQuery && resolvedModelId && !reuseEmbed) {
              try {
                embedding = await this.embedder.embedQuery(
                  graphNodeCardText(raw.name, effectiveSummary)
                )
              } catch {
                embedding = null
              }
            }
          }
          if (
            hasBatchApply &&
            existing &&
            isExistingNodeIdenticalToRaw(existing, raw, shard.shardMonth, embedding)
          ) {
            nodesUpserted += 1
            continue
          }
          batchQueue.push({
            raw,
            vaultId,
            row: {
              ...raw,
              vaultId,
              props: raw.props ?? {},
              shardMonth: raw.shardMonth || shard.shardMonth,
              embedding,
              modelId: resolvedModelId,
              ...(hasBatchApply ? { existingById: existing } : {})
            }
          })
          if (batchQueue.length >= 35) {
            await flushNodeBatch()
          }
        }
        await flushNodeBatch()
      } else if (collection === 'edges') {
        let step = 0
        const edgeBatch: Array<Parameters<GraphSyncApply['applyRawEdge']>[0]> = []
        const flushEdgeBatch = async () => {
          if (edgeBatch.length === 0) return
          const current = edgeBatch.splice(0, edgeBatch.length)
          if (typeof this.repo.applyRawEdgesBatch === 'function') {
            await this.repo.applyRawEdgesBatch(current)
          } else {
            for (const item of current) {
              await this.repo.applyRawEdge(item)
            }
          }
          edgesUpserted += current.length
        }

        for (const raw of rows as GraphEdgeRawRecord[]) {
          if (!raw?.id) continue
          if (
            raw.deletedAt == null &&
            (typeof raw.fromId !== 'string' ||
              !raw.fromId.trim() ||
              typeof raw.toId !== 'string' ||
              !raw.toId.trim() ||
              !isValidGraphCollectionRecord(raw, 'edges'))
          ) {
            malformedRowIds.push(raw.id)
            continue
          }
          if (step > 0 && step % SYNC_YIELD_EVERY_ROWS === 0) {
            await flushEdgeBatch()
            await yieldEventLoop()
          }
          step += 1
          const vaultId = raw.vaultId?.trim()
          if (!vaultId || !isVaultId(vaultId)) {
            skippedNoVaultId += 1
            continue
          }
          if (raw.deletedAt != null) {
            await flushEdgeBatch()
            await this.repo.softDeleteEdge(raw.id)
            deleted += 1
            continue
          }
          edgeBatch.push({
            ...raw,
            vaultId,
            fromId: raw.fromId.trim(),
            toId: raw.toId.trim(),
            edgeType: raw.edgeType?.trim() || 'relates_to',
            shardMonth: raw.shardMonth || shard.shardMonth,
            props: raw.props ?? {},
            isCurrent: raw.isCurrent ?? true,
            sourceKind: raw.sourceKind || 'diary',
            sourceExcerpt: raw.sourceExcerpt ?? '',
            confidence: raw.confidence ?? 100,
            validFrom: raw.validFrom ?? null,
            validTo: raw.validTo ?? null
          })
          if (edgeBatch.length >= 40) {
            await flushEdgeBatch()
          }
        }
        await flushEdgeBatch()
      }

      let indexedContentHash = shard.contentHash
      if (malformedRowIds.length > 0 && (collection === 'nodes' || collection === 'edges')) {
        logger.warn(
          `[GraphSyncService] Skipped ${malformedRowIds.length} malformed ${collection} record(s) in ${shard.relativePath}`,
          {
            relativePath: shard.relativePath,
            collection,
            skippedCount: malformedRowIds.length,
            sampleIds: malformedRowIds.slice(0, 5)
          }
        )
        if (typeof this.graphManager.compactShard === 'function') {
          try {
            const compacted = await this.graphManager.compactShard(collection, shard.shardMonth)
            if (compacted && typeof compacted.contentHash === 'string' && compacted.contentHash) {
              indexedContentHash = compacted.contentHash
            }
            this.shardRowsCache.delete(shard.relativePath)
          } catch (err) {
            logger.warn('[GraphSyncService] Failed to compact dirty graph shard during self-heal', {
              relativePath: shard.relativePath,
              error: err instanceof Error ? err.message : String(err)
            })
          }
        }
      }

      await this.graphManager.commitIndexed(collection!, shard.relativePath, indexedContentHash)
    }

    const hasDeletedPaths = Boolean(opts?.deletedShardPaths && opts.deletedShardPaths.length > 0)
    if (
      opts?.absentSweep === 'off' ||
      (opts?.absentSweep === 'when-pending' && pending.length === 0 && !hasDeletedPaths)
    ) {
      return {
        shards: pending.length,
        nodesUpserted,
        edgesUpserted,
        deleted,
        skippedNoVaultId
      }
    }

    const allShards = await this.graphManager.listShards()
    const liveShardPaths = new Set(allShards.map((s) => s.relativePath))
    for (const cachedPath of this.shardRowsCache.keys()) {
      if (!liveShardPaths.has(cachedPath)) {
        this.shardRowsCache.delete(cachedPath)
      }
    }

    const scopedVault = opts?.vaultId?.trim() || ''
    const sweepSignature = `${scopedVault}|${allShards
      .map((s) => `${s.relativePath}:${s.contentHash}`)
      .sort()
      .join(',')}`
    if (pending.length === 0 && !hasDeletedPaths && this.lastSweptSignature === sweepSignature) {
      return {
        shards: 0,
        nodesUpserted,
        edgesUpserted,
        deleted,
        skippedNoVaultId
      }
    }

    const nodeShardMonths: string[] = []
    const edgeShardMonths: string[] = []

    for (const shard of allShards) {
      const [collection] = shard.relativePath.split(/[/\\]/)
      if (collection !== 'nodes' && collection !== 'edges') continue
      if (collection === 'nodes') nodeShardMonths.push(shard.shardMonth)
      else edgeShardMonths.push(shard.shardMonth)
      if (syncedShardPaths.has(shard.relativePath)) {
        continue
      }
      const bucket = collection === 'nodes' ? liveNodeIdsByVault : liveEdgeIdsByVault
      const rows = await this.readCollapsedShardCached(shard)
      for (const row of rows) {
        if (!row?.id || row.deletedAt != null) continue
        if (!isValidGraphCollectionRecord(row, collection)) continue
        const vaultId = row.vaultId?.trim()
        if (!vaultId || !isVaultId(vaultId)) continue
        let set = bucket.get(vaultId)
        if (!set) {
          set = new Set()
          bucket.set(vaultId, set)
        }
        set.add(row.id)
      }
    }

    const presentNodes = collectPresentMonths({
      shardMonths: nodeShardMonths,
      deletedPaths: opts?.deletedShardPaths,
      collection: 'nodes'
    })
    const presentEdges = collectPresentMonths({
      shardMonths: edgeShardMonths,
      deletedPaths: opts?.deletedShardPaths,
      collection: 'edges'
    })

    const vaults = new Set<string>([...liveNodeIdsByVault.keys(), ...liveEdgeIdsByVault.keys()])
    if (scopedVault && isVaultId(scopedVault)) vaults.add(scopedVault)

    // 本轮无 pending 分片且未变更过 DB 时，直接复用入口预查的存活引用，避免冷启动重复扫库拿锁
    const canReusePrefetchedRefs =
      pending.length === 0 && nodesUpserted === 0 && edgesUpserted === 0 && deleted === 0
    for (const vault of vaults) {
      const liveNodes = liveNodeIdsByVault.get(vault) ?? new Set<string>()
      const nodeRefs =
        canReusePrefetchedRefs && prefetchedVaultId === vault && prefetchedLiveNodes !== null
          ? prefetchedLiveNodes
          : await this.repo.listLiveNodeRefs(vault)
      deleted += await deleteGraphNodesPreferBatch(
        this.repo,
        collectAbsentDeleteIds(nodeRefs, liveNodes, presentNodes)
      )
      const liveEdges = liveEdgeIdsByVault.get(vault) ?? new Set<string>()
      const edgeRefs =
        canReusePrefetchedRefs && prefetchedVaultId === vault && prefetchedLiveEdges !== null
          ? prefetchedLiveEdges
          : await this.repo.listLiveEdgeRefs(vault)
      deleted += await deleteGraphEdgesPreferBatch(
        this.repo,
        collectAbsentDeleteIds(edgeRefs, liveEdges, presentEdges)
      )
    }
    this.lastSweptSignature = sweepSignature

    return {
      shards: pending.length,
      nodesUpserted,
      edgesUpserted,
      deleted,
      skippedNoVaultId
    }
  }
}
