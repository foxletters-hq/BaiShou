import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Client } from '@libsql/client'
import type { GraphRepository } from '../graph.repository'
import {
  VAULT,
  createGraphFixture,
  disposeGraphFixture,
  type GraphFixture
} from './graph.repository.test-helpers'

describe('GraphRepository search, timeline, vector & path fixes', () => {
  let fixture: GraphFixture
  let client: Client
  let repo: GraphRepository
  let seedNode: GraphFixture['seedNode']
  let seedEdge: GraphFixture['seedEdge']

  beforeEach(async () => {
    fixture = await createGraphFixture()
    client = fixture.client
    repo = fixture.repo
    seedNode = fixture.seedNode
    seedEdge = fixture.seedEdge
  })

  afterEach(() => {
    disposeGraphFixture(fixture)
  })

  it('escapes LIKE wildcards (% and _) and matches normalized queries', async () => {
    await seedNode('n-pct', { name: '完成度 100%', nodeType: 'topic' })
    await seedNode('n-1000', { name: '完成度 1000', nodeType: 'topic' })
    await seedNode('n-under', { name: 'proj_alpha', nodeType: 'work' })
    await seedNode('n-other', { name: 'projXalpha', nodeType: 'work' })

    const pctHits = await repo.searchNodesByName(VAULT, '100%')
    expect(pctHits.map((n) => n.id)).toEqual(['n-pct'])

    const underHits = await repo.searchNodesByName(VAULT, 'PROJ_ALPHA')
    expect(underHits.map((n) => n.id)).toEqual(['n-under'])
  })

  it('pushes deleted_at, review_status and nodeTypes into SQL WHERE before LIMIT', async () => {
    // 5 high-mention pending / rejected / soft-deleted / wrong-type nodes should NOT crowd out limit=2
    await seedNode('p1', { name: '咖啡馆A', reviewStatus: 'pending', mentionCount: 99 })
    await seedNode('p2', { name: '咖啡馆B', reviewStatus: 'rejected', mentionCount: 98 })
    await seedNode('p3', { name: '咖啡馆C', reviewStatus: 'approved', mentionCount: 97 })
    await repo.softDeleteNode('p3')
    await seedNode('p4', {
      name: '咖啡话题',
      nodeType: 'topic',
      reviewStatus: 'approved',
      mentionCount: 96
    })
    await seedNode('ok1', {
      name: '星光咖啡',
      nodeType: 'place',
      aliases: ['常去的咖啡馆'],
      reviewStatus: 'approved',
      mentionCount: 2
    })
    await seedNode('ok2', {
      name: '巷口小店',
      nodeType: 'place',
      aliases: ['咖啡馆老店'],
      reviewStatus: 'approved',
      mentionCount: 1
    })

    const hits = await repo.searchNodesByName(VAULT, '咖啡馆', {
      nodeTypes: ['place'],
      limit: 2
    })
    expect(hits.map((n) => n.id).sort()).toEqual(['ok1', 'ok2'])
  })

  it('strips Chinese colloquial prefixes and supports reverse-contains when length >= 2', async () => {
    await seedNode('n-mom', { name: '妈妈', aliases: ['妈'], mentionCount: 10 })
    await seedNode('n-cat', { name: '小橘', nodeType: 'person', mentionCount: 5 })
    await seedNode('n-zhang', { name: '老张', aliases: ['张叔'], mentionCount: 8 })
    await seedNode('n-cafe', { name: '蓝山咖啡', nodeType: 'place', mentionCount: 4 })
    await seedNode('n-single', { name: '山', nodeType: 'place', mentionCount: 50 })

    expect((await repo.searchNodesByName(VAULT, '咱妈'))[0]?.id).toBe('n-mom')
    expect((await repo.searchNodesByName(VAULT, '我家小橘'))[0]?.id).toBe('n-cat')
    expect((await repo.searchNodesByName(VAULT, '老张（同事）'))[0]?.id).toBe('n-zhang')

    // Reverse contains: query contains node name (len >= 2), while 1-char node '山' is not matched
    const cafeHits = await repo.searchNodesByName(VAULT, '去蓝山咖啡喝拿铁')
    expect(cafeHits.map((n) => n.id)).toEqual(['n-cafe'])
  })

  it('listEntityTimeline queries most recent N edges (DESC) and returns them in ascending order', async () => {
    await seedNode('n-center', { name: '主角' })
    for (let i = 1; i <= 15; i++) {
      const targetId = `n-t-${i}`
      await seedNode(targetId, { name: `节点${i}` })
      const dayMs = new Date(2025, 0, i).getTime()
      await repo.upsertEdge({
        id: `e-${String(i).padStart(2, '0')}`,
        vaultId: VAULT,
        fromId: 'n-center',
        toId: targetId,
        edgeType: 'relates_to',
        validFrom: dayMs,
        validTo: i <= 10 ? dayMs + 86_400_000 : null,
        isCurrent: i > 10,
        shardMonth: '2025-01',
        reviewStatus: 'approved'
      })
    }

    const timeline = await repo.listEntityTimeline(VAULT, 'n-center', {
      approvedOnly: true,
      limit: 5
    })
    expect(timeline.edges.map((e) => e.id)).toEqual(['e-11', 'e-12', 'e-13', 'e-14', 'e-15'])
  })

  it('searchNodesByVector enforces maxDistance, modelId and approvedOnly', async () => {
    await repo.upsertNode({
      id: 'n-close',
      forceId: true,
      vaultId: VAULT,
      nodeType: 'person',
      name: '近邻',
      embedding: [0.98, 0.2, 0, 0],
      modelId: 'model-a',
      shardMonth: '2026-03',
      reviewStatus: 'approved'
    })
    await repo.upsertNode({
      id: 'n-pending-close',
      forceId: true,
      vaultId: VAULT,
      nodeType: 'person',
      name: '待审近邻',
      embedding: [1, 0, 0, 0],
      modelId: 'model-a',
      shardMonth: '2026-03',
      reviewStatus: 'pending'
    })
    await repo.upsertNode({
      id: 'n-other-model',
      forceId: true,
      vaultId: VAULT,
      nodeType: 'person',
      name: '异模型近邻',
      embedding: [1, 0, 0, 0],
      modelId: 'model-b',
      shardMonth: '2026-03',
      reviewStatus: 'approved'
    })
    await repo.upsertNode({
      id: 'n-far',
      forceId: true,
      vaultId: VAULT,
      nodeType: 'person',
      name: '无关节点',
      embedding: [0, 1, 0, 0],
      modelId: 'model-a',
      shardMonth: '2026-03',
      reviewStatus: 'approved'
    })

    const hits = await repo.searchNodesByVector(VAULT, [1, 0, 0, 0], 5, {
      modelId: 'model-a',
      maxDistance: 0.42,
      approvedOnly: true
    })
    expect(hits.map((h) => h.id)).toEqual(['n-close'])

    // Query orthogonal to everything returns empty instead of unrelated pseudo-nodes
    const empty = await repo.searchNodesByVector(VAULT, [0, 0, 1, 0], 5, {
      modelId: 'model-a',
      maxDistance: 0.42,
      approvedOnly: true
    })
    expect(empty).toEqual([])
  })

  it('findPathsFrom skips entry and pending nodes by default and early-stops after enough hop candidates', async () => {
    await seedNode('n-start', { name: '起点' })
    await seedNode('n-entry', { name: '2026-03-01', nodeType: 'entry' })
    await seedNode('n-pending', { name: '待审中转', reviewStatus: 'pending' })
    await seedNode('n-via-entry', { name: '经日记节点可达' })
    await seedNode('n-via-pending', { name: '经待审可达' })
    await seedEdge('e-entry-1', 'n-start', 'n-entry')
    await seedEdge('e-entry-2', 'n-entry', 'n-via-entry')
    await seedEdge('e-pend-1', 'n-start', 'n-pending')
    await seedEdge('e-pend-2', 'n-pending', 'n-via-pending')

    // 4 direct approved neighbors -> limit=2 means candidateCap=4 reached on hop 1 (should NOT expand hop 2)
    for (let i = 1; i <= 4; i++) {
      await seedNode(`n-h1-${i}`, { name: `直接邻${i}` })
      await seedEdge(`e-h1-${i}`, 'n-start', `n-h1-${i}`)
      await seedNode(`n-h2-${i}`, { name: `二跳邻${i}` })
      await seedEdge(`e-h2-${i}`, `n-h1-${i}`, `n-h2-${i}`)
    }

    const paths = await repo.findPathsFrom(VAULT, 'n-start', {
      maxHops: 3,
      approvedOnly: true,
      limit: 2
    })
    expect(paths).toHaveLength(2)
    for (const path of paths) {
      expect(path.nodeIds).toHaveLength(2)
      expect(path.nodeIds).not.toContain('n-entry')
      expect(path.nodeIds).not.toContain('n-pending')
      expect(path.nodeIds).not.toContain('n-via-entry')
      expect(path.nodeIds).not.toContain('n-via-pending')
    }
  })

  it('supports includeHistorical and asOfMs temporal filtering on findShortestPath and traverse', async () => {
    await seedNode('n-a', { name: '小张' })
    await seedNode('n-b', { name: '旧公司', nodeType: 'organization' })
    await seedNode('n-c', { name: '新公司', nodeType: 'organization' })

    const jan2025 = new Date(2025, 0, 1).getTime()
    const jun2025 = new Date(2025, 5, 30).getTime()
    const jul2025 = new Date(2025, 6, 1).getTime()

    await repo.upsertEdge({
      id: 'e-old-job',
      vaultId: VAULT,
      fromId: 'n-a',
      toId: 'n-b',
      edgeType: 'role_of',
      validFrom: jan2025,
      validTo: jun2025,
      isCurrent: false,
      shardMonth: '2025-01',
      reviewStatus: 'approved'
    })
    await repo.upsertEdge({
      id: 'e-new-job',
      vaultId: VAULT,
      fromId: 'n-a',
      toId: 'n-c',
      edgeType: 'role_of',
      validFrom: jul2025,
      validTo: null,
      isCurrent: true,
      shardMonth: '2025-07',
      reviewStatus: 'approved'
    })

    // Default current-only cannot reach old company
    expect(await repo.findShortestPath(VAULT, 'n-a', 'n-b')).toBeNull()

    // Historical mode finds the superseded edge
    const histPath = await repo.findShortestPath(VAULT, 'n-a', 'n-b', { includeHistorical: true })
    expect(histPath?.edges.map((e) => e.id)).toEqual(['e-old-job'])

    // Point-in-time on 2025-03-15 sees old company only (new company starts 2025-07-01)
    const mar2025Start = new Date(2025, 2, 15, 0, 0, 0, 0).getTime()
    const mar2025End = new Date(2025, 2, 15, 23, 59, 59, 999).getTime()
    const view = await repo.traverse(VAULT, 'n-a', 1, {
      approvedOnly: true,
      asOfMs: mar2025Start,
      asOfEndMs: mar2025End
    })
    expect(view.edges.map((e) => e.id)).toEqual(['e-old-job'])
  })

  it('orders vector SQL by alias `distance ASC` without duplicating vec_distance_cosine', async () => {
    const sqlLog: string[] = []
    const original = client.execute.bind(client)
    client.execute = (async (stmt: string | { sql: string }) => {
      const s = typeof stmt === 'string' ? stmt : stmt.sql
      sqlLog.push(s)
      return original(stmt as never)
    }) as Client['execute']

    await repo.upsertNode({
      id: 'n-v1',
      forceId: true,
      vaultId: VAULT,
      nodeType: 'person',
      name: '节点甲',
      embedding: [1, 0, 0, 0],
      modelId: 'model-x',
      shardMonth: '2026-03'
    })
    sqlLog.length = 0
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    await repo.searchNodesByVector(VAULT, [1, 0, 0, 0], 3, { modelId: 'model-x' })
    warn.mockRestore()

    const vecSql = sqlLog.find((s) => s.includes('vec_distance_cosine'))
    expect(vecSql).toBeDefined()
    expect(vecSql!.match(/vec_distance_cosine/g)?.length).toBe(1)
    expect(vecSql!).toMatch(/order by\s+distance\s+asc/i)
  })
})
