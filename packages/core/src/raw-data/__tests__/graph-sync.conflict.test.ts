import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import * as fs from 'node:fs/promises'
import * as path from 'node:path'
import { createRandomVaultId, logger } from '@baishou/shared'
import { GraphSyncService } from '../graph-sync.service'
import type { GraphRepository } from '@baishou/database'
import { createGraphSyncHarness, nodeRecord } from './graph-sync.test-helpers'

describe('GraphSyncService write→index order', () => {
  let tmpDir: string
  let graphManager: Awaited<ReturnType<typeof createGraphSyncHarness>>['graphManager']
  let cleanup: () => Promise<void>

  beforeEach(async () => {
    const harness = await createGraphSyncHarness()
    tmpDir = harness.tmpDir
    graphManager = harness.graphManager
    cleanup = harness.cleanup
  })

  afterEach(async () => {
    await cleanup()
  })

  it('unique-index loser is removed from the month shard without deletedAt', async () => {
    const vaultId = createRandomVaultId()
    const now = Date.now()
    const loser = await graphManager.writeRecord(
      nodeRecord({ id: 'n-loser', vaultId, name: '同名', now }),
      { collection: 'nodes' }
    )
    await graphManager.commitIndexed('nodes', loser.relativePath, loser.contentHash)
    await graphManager.writeRecord(
      nodeRecord({ id: 'n-winner', vaultId, name: '同名', now: now + 1 }),
      { collection: 'nodes' }
    )

    const tombstone = vi.spyOn(graphManager, 'tombstone')
    const applyRawNode = vi.fn().mockResolvedValue({
      id: 'n-winner',
      remappedFrom: 'n-loser',
      remappedFromShardMonth: '2026-07',
      writeBackSurvivor: true
    })
    const repo = {
      applyRawNode,
      softDeleteNode: vi.fn(),
      applyRawEdge: vi.fn(),
      softDeleteEdge: vi.fn(),
      listNodeIds: vi.fn(),
      listEdgeIds: vi.fn(),
      listLiveNodeRefs: vi.fn(),
      listLiveEdgeRefs: vi.fn()
    } as unknown as GraphRepository

    await new GraphSyncService(graphManager, repo, null).syncPendingIndex({ absentSweep: 'off' })

    const rows = await graphManager.readCollapsedNodes('2026-07')
    expect(rows.map((r) => r.id)).toEqual(['n-winner'])
    expect(rows.some((r) => r.deletedAt != null)).toBe(false)
    expect(tombstone).not.toHaveBeenCalled()
    expect(await graphManager.listPendingIndex('nodes')).toHaveLength(0)
  })

  it('empty sqlite force-rescans shards that another device already marked indexed', async () => {
    const vaultId = createRandomVaultId()
    const now = Date.now()
    const written = await graphManager.writeRecord(
      nodeRecord({ id: 'n1', vaultId, name: 'DemoUser', now }),
      { collection: 'nodes' }
    )
    await graphManager.commitIndexed('nodes', written.relativePath, written.contentHash)
    expect(await graphManager.listPendingIndex('nodes')).toHaveLength(0)

    const applyRawNode = vi.fn().mockResolvedValue({ id: 'n1' })
    const repo = {
      applyRawNode,
      softDeleteNode: vi.fn(),
      applyRawEdge: vi.fn(),
      softDeleteEdge: vi.fn(),
      listNodeIds: vi.fn(),
      listEdgeIds: vi.fn(),
      listLiveNodeRefs: vi.fn().mockResolvedValue([]),
      listLiveEdgeRefs: vi.fn().mockResolvedValue([])
    } as unknown as GraphRepository

    const result = await new GraphSyncService(graphManager, repo, null).syncPendingIndex({
      vaultId
    })
    expect(applyRawNode).toHaveBeenCalledWith(expect.objectContaining({ id: 'n1', vaultId }))
    expect(result.nodesUpserted).toBe(1)
  })

  it('self-heals edges shard contaminated with foreign node rows without throwing NOT NULL error', async () => {
    const vaultId = createRandomVaultId()
    const now = Date.now()
    const edgesDir = path.join(tmpDir, 'Graph', 'edges')
    await fs.mkdir(edgesDir, { recursive: true })
    const leakedNode = nodeRecord({
      id: 'n-leaked-into-edges',
      vaultId,
      name: 'Alice',
      now,
      shardMonth: '2026-12'
    })
    const validEdge = {
      id: 'e-ok',
      schemaVersion: 1 as const,
      vaultId,
      vaultName: 'Personal',
      fromId: 'n1',
      toId: 'n2',
      edgeType: 'mentions',
      props: {},
      validFrom: now,
      validTo: null,
      isCurrent: true,
      sourceKind: 'diary',
      sourceRef: 'Journals/2026/12/01.md',
      sourceExcerpt: '',
      sourceContentHash: null,
      confidence: 100,
      origin: 'ai' as const,
      reviewStatus: 'approved' as const,
      shardMonth: '2026-12',
      createdAt: now,
      updatedAt: now,
      deletedAt: null
    }
    const edgeShardPath = path.join(edgesDir, '2026-12.jsonl')
    await fs.writeFile(
      edgeShardPath,
      `${JSON.stringify(leakedNode)}\n${JSON.stringify(validEdge)}\n`,
      'utf8'
    )

    const warnSpy = vi.spyOn(logger, 'warn').mockImplementation(() => {})
    const applyRawEdgesBatch = vi.fn(async (rows: Array<{ fromId: string; toId: string }>) => {
      for (const row of rows) {
        if (!row.fromId || !row.toId) {
          throw new Error('NOT NULL constraint failed: graph_edges.from_id')
        }
      }
    })
    const repo = {
      applyRawNode: vi.fn(),
      softDeleteNode: vi.fn(),
      applyRawEdge: vi.fn(),
      applyRawEdgesBatch,
      softDeleteEdge: vi.fn(),
      listNodeIds: vi.fn(),
      listEdgeIds: vi.fn(),
      listLiveNodeRefs: vi.fn().mockResolvedValue([]),
      listLiveEdgeRefs: vi.fn().mockResolvedValue([{ id: 'e-ok', shardMonth: '2026-12' }])
    } as unknown as GraphRepository

    try {
      const result = await new GraphSyncService(graphManager, repo, null).syncPendingIndex({
        vaultId
      })
      expect(result.edgesUpserted).toBe(1)
      expect(applyRawEdgesBatch).toHaveBeenCalledTimes(1)
      expect(applyRawEdgesBatch).toHaveBeenCalledWith([
        expect.objectContaining({ id: 'e-ok', fromId: 'n1', toId: 'n2', vaultId })
      ])
      expect(warnSpy).toHaveBeenCalled()
      expect(await graphManager.listPendingIndex('edges')).toEqual([])

      const purifiedContent = await fs.readFile(edgeShardPath, 'utf8')
      const diskRows = purifiedContent
        .trim()
        .split('\n')
        .filter(Boolean)
        .map((line) => JSON.parse(line) as { id: string })
      expect(diskRows.map((r) => r.id)).toEqual(['e-ok'])
    } finally {
      warnSpy.mockRestore()
    }
  })

  it('self-heals nodes shard contaminated with foreign edge rows', async () => {
    const vaultId = createRandomVaultId()
    const now = Date.now()
    const nodesDir = path.join(tmpDir, 'Graph', 'nodes')
    await fs.mkdir(nodesDir, { recursive: true })
    const leakedEdge = {
      id: 'e-leaked-into-nodes',
      schemaVersion: 1 as const,
      vaultId,
      vaultName: 'Personal',
      fromId: 'n1',
      toId: 'n2',
      edgeType: 'mentions',
      props: {},
      validFrom: now,
      validTo: null,
      isCurrent: true,
      sourceKind: 'diary',
      sourceRef: null,
      sourceExcerpt: '',
      sourceContentHash: null,
      confidence: 100,
      origin: 'ai' as const,
      reviewStatus: 'approved' as const,
      shardMonth: '2026-12',
      createdAt: now,
      updatedAt: now,
      deletedAt: null
    }
    const validNode = nodeRecord({
      id: 'n-valid',
      vaultId,
      name: 'Bob',
      now,
      shardMonth: '2026-12'
    })
    const nodeShardPath = path.join(nodesDir, '2026-12.jsonl')
    await fs.writeFile(
      nodeShardPath,
      `${JSON.stringify(leakedEdge)}\n${JSON.stringify(validNode)}\n`,
      'utf8'
    )

    const warnSpy = vi.spyOn(logger, 'warn').mockImplementation(() => {})
    const applyRawNodesBatch = vi.fn().mockResolvedValue([{ id: 'n-valid' }])
    const repo = {
      applyRawNode: vi.fn(),
      applyRawNodesBatch,
      softDeleteNode: vi.fn(),
      applyRawEdge: vi.fn(),
      softDeleteEdge: vi.fn(),
      listNodeIds: vi.fn(),
      listEdgeIds: vi.fn(),
      listLiveNodeRefs: vi.fn().mockResolvedValue([{ id: 'n-valid', shardMonth: '2026-12' }]),
      listLiveEdgeRefs: vi.fn().mockResolvedValue([])
    } as unknown as GraphRepository

    try {
      const result = await new GraphSyncService(graphManager, repo, null).syncPendingIndex({
        vaultId
      })
      expect(result.nodesUpserted).toBe(1)
      expect(applyRawNodesBatch).toHaveBeenCalledTimes(1)
      expect(warnSpy).toHaveBeenCalled()
      expect(await graphManager.listPendingIndex('nodes')).toEqual([])

      const purifiedContent = await fs.readFile(nodeShardPath, 'utf8')
      const diskRows = purifiedContent
        .trim()
        .split('\n')
        .filter(Boolean)
        .map((line) => JSON.parse(line) as { id: string })
      expect(diskRows.map((r) => r.id)).toEqual(['n-valid'])
    } finally {
      warnSpy.mockRestore()
    }
  })
})
