import { describe, expect, it, vi } from 'vitest'
import { RecallRelationsTool } from '../recall-relations.tool'
import type { ToolContext } from '../agent.tool'

describe('RecallRelationsTool temporal & schema enhancements', () => {
  it('accepts all 10 GRAPH_ENTITY_TYPES including emotion, work, activity, product and food', () => {
    const tool = new RecallRelationsTool()
    const allTypes = [
      'person',
      'place',
      'organization',
      'event',
      'emotion',
      'topic',
      'work',
      'activity',
      'product',
      'food'
    ] as const

    for (const nodeType of allTypes) {
      const parsed = tool.parameters.safeParse({ entity: '测试实体', node_type: nodeType })
      expect(parsed.success).toBe(true)
    }

    expect(
      tool.parameters.safeParse({
        entity: '测试实体',
        include_historical: true,
        as_of_date: '2025-06-20'
      }).success
    ).toBe(true)

    expect(
      tool.parameters.safeParse({
        entity: '测试实体',
        as_of_date: '2025/06/20'
      }).success
    ).toBe(false)
  })

  it('renders [validFrom~validTo] ranges in timeline, neighbors and network paths', async () => {
    const tool = new RecallRelationsTool()
    const validFrom = new Date(2025, 0, 10).getTime()
    const validTo = new Date(2025, 5, 20).getTime()
    const recallRelations = vi.fn().mockResolvedValue({
      anchors: [{ id: 'a', name: '小明', nodeType: 'person' }],
      subgraph: [
        {
          id: 'e-past',
          fromId: 'a',
          toId: 'b',
          edgeType: 'role_of',
          validFrom,
          validTo,
          isCurrent: false,
          sourceRef: '2025-01-10'
        }
      ],
      timeline: [
        {
          id: 'e-past',
          fromId: 'a',
          toId: 'b',
          edgeType: 'role_of',
          validFrom,
          validTo,
          isCurrent: false,
          sourceRef: '2025-01-10'
        }
      ],
      nodes: [
        { id: 'a', name: '小明', nodeType: 'person' },
        { id: 'b', name: '旧公司', nodeType: 'organization' }
      ],
      paths: [
        {
          nodeIds: ['a', 'b'],
          nodeNames: ['小明', '旧公司'],
          edges: [
            {
              id: 'e-past',
              fromId: 'a',
              toId: 'b',
              edgeType: 'role_of',
              validFrom,
              validTo,
              isCurrent: false,
              sourceRef: '2025-01-10'
            }
          ]
        }
      ]
    })
    const context = { graphReader: { recallRelations } } as unknown as ToolContext

    const timelineOut = await tool.execute({ entity: '小明', mode: 'timeline' }, context)
    expect(timelineOut).toContain('[2025-01-10~2025-06-20]')
    expect(timelineOut).toContain('（已失效）')

    const networkOut = await tool.execute(
      { entity: '小明', mode: 'network', include_historical: true, as_of_date: '2025-03-01' },
      context
    )
    expect(networkOut).toContain('[2025-01-10~2025-06-20]')
    expect(networkOut).toContain('（已失效）')
    expect(recallRelations).toHaveBeenLastCalledWith({
      entity: '小明',
      mode: 'network',
      depth: undefined,
      nodeType: undefined,
      limit: undefined,
      includeHistorical: true,
      asOfDate: '2025-03-01'
    })
  })

  it('slices the most recent edges in timeline mode instead of truncating recent evolutions', async () => {
    const tool = new RecallRelationsTool()
    const timeline = Array.from({ length: 15 }, (_, i) => ({
      id: `e-${i + 1}`,
      fromId: 'a',
      toId: `b-${i + 1}`,
      edgeType: 'relates_to',
      validFrom: new Date(2025, 0, i + 1).getTime(),
      isCurrent: i >= 12
    }))
    const nodes = [
      { id: 'a', name: '小明', nodeType: 'person' },
      ...timeline.map((_, i) => ({ id: `b-${i + 1}`, name: `事件${i + 1}`, nodeType: 'event' }))
    ]
    const recallRelations = vi.fn().mockResolvedValue({
      anchors: [{ id: 'a', name: '小明', nodeType: 'person' }],
      subgraph: [],
      timeline,
      nodes
    })
    const context = { graphReader: { recallRelations } } as unknown as ToolContext

    const text = await tool.execute({ entity: '小明', mode: 'timeline', limit: 3 }, context)
    expect(text).toContain('事件13')
    expect(text).toContain('事件14')
    expect(text).toContain('事件15')
    expect(text).not.toContain('事件1 ')
    expect(text).not.toContain('事件2 ')
  })

  it('never leaks an 8-char UUID fallback when a node id is absent from nodes', async () => {
    const tool = new RecallRelationsTool()
    const missingId = 'abcdef12-3456-5789-abcd-000000000000'
    const recallRelations = vi.fn().mockResolvedValue({
      anchors: [{ id: 'a', name: '小明', nodeType: 'person' }],
      subgraph: [
        {
          id: 'e1',
          fromId: 'a',
          toId: missingId,
          edgeType: 'relates_to',
          isCurrent: true
        }
      ],
      nodes: [{ id: 'a', name: '小明', nodeType: 'person' }]
    })
    const context = { graphReader: { recallRelations } } as unknown as ToolContext

    const text = await tool.execute({ entity: '小明', mode: 'neighbors' }, context)
    expect(text).not.toContain('abcdef12')
    expect(text).toContain('(未知实体)')
  })
})
