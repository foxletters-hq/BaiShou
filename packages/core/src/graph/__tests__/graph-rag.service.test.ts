import { describe, expect, it, vi } from 'vitest'
import { GRAPH_MAX_NEIGHBORS_PER_HOP } from '@baishou/shared'
import { GraphRagService } from '../graph-rag.service'

function node(partial: { id: string; name: string; nodeType?: string; reviewStatus?: string }) {
  return {
    id: partial.id,
    name: partial.name,
    nodeType: partial.nodeType ?? 'person',
    reviewStatus: partial.reviewStatus ?? 'approved',
    summary: ''
  }
}

describe('GraphRagService extra recall modes', () => {
  it('search returns name matches without walking edges', async () => {
    const repo = {
      searchNodesByName: vi.fn(async () => [node({ id: 'n1', name: '小明' })])
    }
    const rag = new GraphRagService(repo as never)
    const result = await rag.recallRelations({
      vaultId: 'v1',
      entity: '小明',
      mode: 'search',
      nodeType: 'person',
      limit: 5
    })
    expect(repo.searchNodesByName).toHaveBeenCalledWith('v1', '小明', {
      nodeTypes: ['person'],
      limit: 5
    })
    expect(result.nodes.map((n) => n.id)).toEqual(['n1'])
    expect(result.subgraph).toEqual([])
    expect(result.paths).toEqual([])
  })

  it('neighbors traverses from the first anchor', async () => {
    const repo = {
      searchNodesByName: vi.fn(async () => [node({ id: 'n1', name: '小明' })]),
      traverse: vi.fn(async () => ({
        nodes: [
          node({ id: 'n1', name: '小明' }),
          node({ id: 'n2', name: '杭州', nodeType: 'place' })
        ],
        edges: [
          {
            id: 'e1',
            fromId: 'n1',
            toId: 'n2',
            edgeType: 'located_at',
            isCurrent: true
          }
        ]
      }))
    }
    const rag = new GraphRagService(repo as never)
    const result = await rag.recallRelations({
      vaultId: 'v1',
      entity: '小明',
      mode: 'neighbors'
    })
    expect(repo.traverse).toHaveBeenCalledWith(
      'v1',
      'n1',
      1,
      expect.objectContaining({
        approvedOnly: true,
        maxNeighborsPerHop: GRAPH_MAX_NEIGHBORS_PER_HOP
      })
    )
    expect(result.anchors[0]?.id).toBe('n1')
    expect(result.subgraph).toHaveLength(1)
    expect(result.nodes).toHaveLength(2)
  })

  it('filters neighbor edges to the same keep set as limited nodes', async () => {
    const repo = {
      searchNodesByName: vi.fn(async () => [node({ id: 'n1', name: '小明' })]),
      traverse: vi.fn(async () => ({
        nodes: [
          node({ id: 'n1', name: '小明' }),
          node({ id: 'n2', name: '杭州' }),
          node({ id: 'n3', name: '上海' })
        ],
        edges: [
          { id: 'e1', fromId: 'n1', toId: 'n2', edgeType: 'located_at', isCurrent: true },
          { id: 'e2', fromId: 'n1', toId: 'n3', edgeType: 'located_at', isCurrent: true }
        ]
      }))
    }
    const rag = new GraphRagService(repo as never)
    const result = await rag.recallRelations({
      vaultId: 'v1',
      entity: '小明',
      mode: 'neighbors',
      limit: 1
    })
    const keep = new Set(result.nodes.map((n) => n.id))
    expect(keep.has('n1')).toBe(true)
    expect(result.nodes).toHaveLength(2)
    for (const e of result.subgraph) {
      expect(keep.has(e.fromId)).toBe(true)
      expect(keep.has(e.toId)).toBe(true)
    }
  })

  it('network mode uses path APIs and does not call traverse', async () => {
    const repo = {
      searchNodesByName: vi.fn(async () => [node({ id: 'n1', name: '小明' })]),
      traverse: vi.fn(),
      listEntityTimeline: vi.fn(),
      findPathsFrom: vi.fn(async () => []),
      findShortestPath: vi.fn()
    }
    const rag = new GraphRagService(repo as never)
    const result = await rag.recallRelations({
      vaultId: 'v1',
      entity: '小明',
      mode: 'network'
    })
    expect(repo.traverse).not.toHaveBeenCalled()
    expect(repo.listEntityTimeline).not.toHaveBeenCalled()
    expect(repo.findPathsFrom).toHaveBeenCalled()
    expect(result.paths).toEqual([])
  })

  it('timeline mode uses listEntityTimeline and does not call traverse', async () => {
    const repo = {
      searchNodesByName: vi.fn(async () => [node({ id: 'n1', name: '小明' })]),
      traverse: vi.fn(),
      findPathsFrom: vi.fn(),
      findShortestPath: vi.fn(),
      listEntityTimeline: vi.fn(async () => ({
        nodes: [node({ id: 'n1', name: '小明' })],
        edges: [
          {
            id: 'e1',
            fromId: 'n1',
            toId: 'n2',
            isCurrent: true,
            edgeType: 'relates_to'
          }
        ]
      }))
    }
    const rag = new GraphRagService(repo as never)
    const result = await rag.recallRelations({
      vaultId: 'v1',
      entity: '小明',
      mode: 'timeline'
    })
    expect(repo.traverse).not.toHaveBeenCalled()
    expect(repo.findPathsFrom).not.toHaveBeenCalled()
    expect(repo.listEntityTimeline).toHaveBeenCalledWith('v1', 'n1', { approvedOnly: true })
    expect(result.timeline).toHaveLength(1)
  })

  it('does not call embedQuery for a small named neighborhood', async () => {
    const embedQuery = vi.fn(async () => [0.1, 0.2, 0.3, 0.4])
    const repo = {
      searchNodesByName: vi.fn(async () => [node({ id: 'n1', name: '小明' })]),
      traverse: vi.fn(
        async (
          _vaultId: string,
          _centerId: string,
          _depth: number,
          _opts?: { resolveQueryVector?: () => Promise<number[] | null> }
        ) => ({
          nodes: [node({ id: 'n1', name: '小明' }), node({ id: 'n2', name: '杭州' })],
          edges: [{ id: 'e1', fromId: 'n1', toId: 'n2', edgeType: 'located_at', isCurrent: true }]
        })
      )
    }
    const rag = new GraphRagService(repo as never)
    await rag.recallRelations({
      vaultId: 'v1',
      entity: '小明',
      mode: 'neighbors',
      embedQuery
    })
    expect(embedQuery).toHaveBeenCalledTimes(0)
    expect(repo.traverse.mock.calls[0]?.[3]?.resolveQueryVector).toEqual(expect.any(Function))
  })

  it('embeds the query once when traverse asks for a vector on two hops', async () => {
    const embedQuery = vi.fn(async () => [0.1, 0.2, 0.3, 0.4])
    const repo = {
      searchNodesByName: vi.fn(async () => [node({ id: 'n1', name: '小明' })]),
      traverse: vi.fn(
        async (
          _vaultId: string,
          _centerId: string,
          _depth: number,
          opts?: { resolveQueryVector?: () => Promise<number[] | null> }
        ) => {
          await opts?.resolveQueryVector?.()
          await opts?.resolveQueryVector?.()
          return {
            nodes: [node({ id: 'n1', name: '小明' })],
            edges: []
          }
        }
      )
    }
    const rag = new GraphRagService(repo as never)
    await rag.recallRelations({
      vaultId: 'v1',
      entity: '小明',
      mode: 'neighbors',
      depth: 2,
      embedQuery
    })
    expect(embedQuery).toHaveBeenCalledTimes(1)
    expect(embedQuery).toHaveBeenCalledWith('小明')
  })

  it('keeps incoming current edges in neighbors', async () => {
    const repo = {
      searchNodesByName: vi.fn(async () => [
        node({ id: 'lib', name: '图书馆', nodeType: 'place' })
      ]),
      traverse: vi.fn(async () => ({
        nodes: [
          node({ id: 'lib', name: '图书馆', nodeType: 'place' }),
          node({ id: 'atlas', name: '地图册', nodeType: 'work' })
        ],
        edges: [
          {
            id: 'e-in',
            fromId: 'atlas',
            toId: 'lib',
            edgeType: 'located_at',
            isCurrent: true
          }
        ]
      }))
    }
    const rag = new GraphRagService(repo as never)
    const result = await rag.recallRelations({
      vaultId: 'v1',
      entity: '图书馆',
      mode: 'neighbors'
    })
    expect(result.subgraph).toEqual([
      expect.objectContaining({ id: 'e-in', fromId: 'atlas', toId: 'lib' })
    ])
  })

  it('prefers the exact name as the first anchor when fuzzy hits come first', async () => {
    const repo = {
      searchNodesByName: vi.fn(async () => [
        node({ id: 'fuzzy', name: '图书管理员' }),
        node({ id: 'exact', name: '图书馆', nodeType: 'place' })
      ]),
      traverse: vi.fn(async () => ({
        nodes: [node({ id: 'exact', name: '图书馆', nodeType: 'place' })],
        edges: []
      }))
    }
    const rag = new GraphRagService(repo as never)
    await rag.recallRelations({
      vaultId: 'v1',
      entity: '图书馆',
      mode: 'neighbors'
    })
    expect(repo.traverse).toHaveBeenCalledWith(
      'v1',
      'exact',
      1,
      expect.objectContaining({ approvedOnly: true })
    )
  })

  it('splits a space-separated pair when both names hit', async () => {
    const repo = {
      searchNodesByName: vi.fn(async (_vault: string, query: string) => {
        if (query === '地图册') return [node({ id: 'atlas', name: '地图册', nodeType: 'work' })]
        if (query === '图书馆') return [node({ id: 'lib', name: '图书馆', nodeType: 'place' })]
        return []
      }),
      findShortestPath: vi.fn(async () => ({
        nodeIds: ['atlas', 'lib'],
        edges: [
          { id: 'e1', fromId: 'atlas', toId: 'lib', edgeType: 'located_at', isCurrent: true }
        ],
        edgeDirections: ['forward']
      })),
      findPathsFrom: vi.fn(),
      getNodeById: vi.fn(async (id: string) =>
        id === 'lib'
          ? node({ id: 'lib', name: '图书馆', nodeType: 'place' })
          : node({ id: 'atlas', name: '地图册', nodeType: 'work' })
      )
    }
    const rag = new GraphRagService(repo as never)
    const result = await rag.recallRelations({
      vaultId: 'v1',
      entity: '地图册 图书馆',
      mode: 'network'
    })
    expect(result.anchors.map((a) => a.name)).toEqual(['地图册', '图书馆'])
    expect(repo.findShortestPath).toHaveBeenCalledWith(
      'v1',
      'atlas',
      'lib',
      expect.objectContaining({ maxHops: 3, approvedOnly: true })
    )
    expect(result.paths?.[0]?.nodeIds).toEqual(['atlas', 'lib'])
  })

  it('guarantees Top-2 anchors per query term on multi-entity queries so the second entity is never crowded out', async () => {
    const repo = {
      searchNodesByName: vi.fn(async (_vault: string, query: string) => {
        if (query === '张') {
          return [
            node({ id: 'z1', name: '张一' }),
            node({ id: 'z2', name: '张二' }),
            node({ id: 'z3', name: '张三' }),
            node({ id: 'z4', name: '张四' }),
            node({ id: 'z5', name: '张五' }),
            node({ id: 'z6', name: '张六' })
          ]
        }
        if (query === '李') {
          return [node({ id: 'l1', name: '李一' }), node({ id: 'l2', name: '李二' })]
        }
        return []
      }),
      findShortestPath: vi.fn(async (_v: string, fromId: string, toId: string) => {
        if (fromId === 'z1' && toId === 'l1') {
          return {
            nodeIds: ['z1', 'l1'],
            edges: [
              { id: 'e-zl', fromId: 'z1', toId: 'l1', edgeType: 'relates_to', isCurrent: true }
            ],
            edgeDirections: ['forward']
          }
        }
        return null
      }),
      findPathsFrom: vi.fn()
    }
    const rag = new GraphRagService(repo as never)
    const result = await rag.recallRelations({
      vaultId: 'v1',
      entity: '张和李',
      mode: 'network'
    })
    expect(result.anchors.slice(0, 4).map((a) => a.id)).toEqual(['z1', 'l1', 'z2', 'l2'])
    expect(repo.findShortestPath).toHaveBeenCalledWith(
      'v1',
      'z1',
      'l1',
      expect.objectContaining({ approvedOnly: true, excludeNodeTypes: ['entry'] })
    )
    expect(result.paths?.map((p) => p.nodeNames)).toEqual([['张一', '李一']])
  })

  it('drops paths containing pending or missing intermediate nodes instead of leaking 8-char UUIDs', async () => {
    const pendingMidId = '12345678-aaaa-5bbb-accc-111111111111'
    const repo = {
      searchNodesByName: vi.fn(async () => [node({ id: 'n-start', name: '小明' })]),
      findPathsFrom: vi.fn(async () => [
        {
          nodeIds: ['n-start', pendingMidId, 'n-end'],
          edges: [
            {
              id: 'e1',
              fromId: 'n-start',
              toId: pendingMidId,
              edgeType: 'relates_to',
              isCurrent: true
            },
            {
              id: 'e2',
              fromId: pendingMidId,
              toId: 'n-end',
              edgeType: 'relates_to',
              isCurrent: true
            }
          ],
          edgeDirections: ['forward', 'forward']
        },
        {
          nodeIds: ['n-start', 'n-ok'],
          edges: [
            { id: 'e3', fromId: 'n-start', toId: 'n-ok', edgeType: 'located_at', isCurrent: true }
          ],
          edgeDirections: ['forward']
        }
      ]),
      getNodesByIds: vi.fn(async () => [
        node({ id: pendingMidId, name: '待审中转', reviewStatus: 'pending' }),
        node({ id: 'n-end', name: '终点', reviewStatus: 'approved' }),
        node({ id: 'n-ok', name: '杭州', nodeType: 'place', reviewStatus: 'approved' })
      ])
    }
    const rag = new GraphRagService(repo as never)
    const result = await rag.recallRelations({
      vaultId: 'v1',
      entity: '小明',
      mode: 'network'
    })
    expect(result.paths).toHaveLength(1)
    expect(result.paths?.[0]?.nodeNames).toEqual(['小明', '杭州'])
    expect(JSON.stringify(result.paths)).not.toContain('12345678')
    expect(result.subgraph.map((e) => e.id)).toEqual(['e3'])
  })

  it('applies maxDistance <= 0.42 and embedModelId on vector fallback and supports search fallback', async () => {
    const repo = {
      searchNodesByName: vi.fn(async () => []),
      searchNodesByVector: vi.fn(async () => [
        { ...node({ id: 'n-far', name: '不相关' }), distance: 0.78 }
      ])
    }
    const rag = new GraphRagService(repo as never)
    const empty = await rag.recallRelations({
      vaultId: 'v1',
      entity: '查无此人',
      mode: 'search',
      embedQuery: async () => [1, 0, 0, 0],
      embedModelId: 'embed-v2'
    })
    expect(repo.searchNodesByVector).toHaveBeenCalledWith('v1', [1, 0, 0, 0], 5, {
      modelId: 'embed-v2',
      maxDistance: 0.42,
      approvedOnly: true
    })
    expect(empty.anchors).toEqual([])
    expect(empty.nodes).toEqual([])
  })

  it('forwards includeHistorical and asOfDate bounds to traverse and findShortestPath', async () => {
    const repo = {
      searchNodesByName: vi.fn(async () => [node({ id: 'n1', name: '小明' })]),
      traverse: vi.fn(async () => ({
        nodes: [node({ id: 'n1', name: '小明' })],
        edges: []
      }))
    }
    const rag = new GraphRagService(repo as never)
    await rag.recallRelations({
      vaultId: 'v1',
      entity: '小明',
      mode: 'neighbors',
      asOfDate: '2025-06-20'
    })
    expect(repo.traverse).toHaveBeenCalledWith(
      'v1',
      'n1',
      1,
      expect.objectContaining({
        approvedOnly: true,
        includeHistorical: true,
        excludeNodeTypes: ['entry'],
        asOfMs: new Date(2025, 5, 20, 0, 0, 0, 0).getTime(),
        asOfEndMs: new Date(2025, 5, 20, 23, 59, 59, 999).getTime()
      })
    )
  })
})
