import { describe, expect, it, vi } from 'vitest'

const recallRelationsMock = vi.fn()

vi.mock('@baishou/database-desktop', () => ({
  connectionManager: {
    isConnected: () => true,
    getDb: () => ({})
  },
  GraphRepository: class {}
}))

vi.mock('@baishou/core-desktop', () => ({
  GraphRagService: class {
    recallRelations = recallRelationsMock
  }
}))

vi.mock('../../ipc/vault.ipc', () => ({
  resolveActiveVaultId: () => 'vlt_test'
}))

import { createDesktopGraphReader } from '../desktop-graph-reader'

describe('createDesktopGraphReader', () => {
  it('forwards validTo, isCurrent, includeHistorical, asOfDate and embedModelId end-to-end', async () => {
    const validFrom = new Date(2025, 0, 1).getTime()
    const validTo = new Date(2025, 5, 1).getTime()
    recallRelationsMock.mockResolvedValueOnce({
      anchors: [{ id: 'a', name: '小明', nodeType: 'person', summary: '' }],
      subgraph: [
        {
          id: 'e1',
          fromId: 'a',
          toId: 'b',
          edgeType: 'role_of',
          sourceRef: '2025-01-01',
          sourceExcerpt: '入职',
          validFrom,
          validTo,
          isCurrent: false
        }
      ],
      timeline: [
        {
          id: 'e1',
          fromId: 'a',
          toId: 'b',
          edgeType: 'role_of',
          sourceRef: '2025-01-01',
          sourceExcerpt: '入职',
          validFrom,
          validTo,
          isCurrent: false
        }
      ],
      nodes: [
        { id: 'a', name: '小明', nodeType: 'person', summary: '' },
        { id: 'b', name: '旧公司', nodeType: 'organization', summary: '' }
      ],
      paths: [
        {
          nodeIds: ['a', 'b'],
          nodeNames: ['小明', '旧公司'],
          edges: [
            {
              id: 'e1',
              fromId: 'a',
              toId: 'b',
              edgeType: 'role_of',
              sourceRef: '2025-01-01',
              sourceExcerpt: '入职',
              validFrom,
              validTo,
              isCurrent: false
            }
          ],
          edgeDirections: ['forward']
        }
      ]
    })

    const reader = createDesktopGraphReader(undefined, 'vlt_custom', 'embed-v2')
    expect(reader).toBeDefined()
    const result = await reader!.recallRelations({
      entity: '小明',
      mode: 'network',
      includeHistorical: true,
      asOfDate: '2025-03-01'
    })

    expect(recallRelationsMock).toHaveBeenCalledWith(
      expect.objectContaining({
        vaultId: 'vlt_custom',
        entity: '小明',
        mode: 'network',
        embedModelId: 'embed-v2',
        includeHistorical: true,
        asOfDate: '2025-03-01'
      })
    )
    expect(result.subgraph[0]?.validTo).toBe(validTo)
    expect(result.timeline?.[0]?.validTo).toBe(validTo)
    expect(result.paths?.[0]?.edges[0]?.validTo).toBe(validTo)
    expect(result.paths?.[0]?.edges[0]?.isCurrent).toBe(false)
  })
})
