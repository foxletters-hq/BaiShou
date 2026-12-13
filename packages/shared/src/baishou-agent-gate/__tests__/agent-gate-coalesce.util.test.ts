import { describe, expect, it } from 'vitest'
import { AgentGateKind, AgentGateRequestStatus } from '../agent-gate.enums'
import type { AgentGateRequest } from '../agent-gate.types'
import {
  collapseAgentGatePendingRequests,
  resolveAgentGateToolCoalesceKey,
  resolveAgentGateVisibleGroupKey
} from '../agent-gate-coalesce.util'

function req(
  partial: Partial<AgentGateRequest> & Pick<AgentGateRequest, 'id' | 'action'>
): AgentGateRequest {
  return {
    sessionId: 'sess_1',
    vaultName: 'Personal',
    status: AgentGateRequestStatus.Pending,
    kind: AgentGateKind.Tool,
    title: partial.action,
    options: [],
    allowCustomInput: false,
    metadata: {},
    createdAt: 1,
    ...partial
  }
}

describe('resolveAgentGateToolCoalesceKey', () => {
  it('merges ordinary tool actions', () => {
    expect(
      resolveAgentGateToolCoalesceKey({
        kind: AgentGateKind.Tool,
        action: 'recall_relations'
      })
    ).toBe('recall_relations')
  })

  it('does not merge companion questions', () => {
    expect(
      resolveAgentGateToolCoalesceKey({
        kind: AgentGateKind.Proactive,
        action: 'companion_ask'
      })
    ).toBeNull()
  })

  it('keeps external paths in distinct groups', () => {
    expect(
      resolveAgentGateToolCoalesceKey({
        kind: AgentGateKind.Tool,
        action: 'skill_write',
        resources: [{ kind: 'external_path', value: 'C:/Outside/x.txt' }]
      })
    ).toBe('skill_write::external::C:/Outside/x.txt')
  })

  it('should keep a dangerous command on its own card', () => {
    expect(
      resolveAgentGateToolCoalesceKey({
        kind: AgentGateKind.Tool,
        action: 'custom_command',
        preview: {
          type: 'command',
          command: 'rm -rf /',
          dangerous: true
        }
      })
    ).toBeNull()
  })
})

describe('collapseAgentGatePendingRequests', () => {
  it('keeps one card for the same tool in a session', () => {
    const collapsed = collapseAgentGatePendingRequests([
      req({ id: 'a', action: 'recall_relations', createdAt: 10 }),
      req({ id: 'b', action: 'recall_relations', createdAt: 20, title: '回忆关系图谱 2' })
    ])
    expect(collapsed).toHaveLength(1)
    expect(collapsed[0]?.id).toBe('a')
    expect(collapsed[0]?.coalescedCount).toBe(2)
  })

  it('keeps companion questions separate', () => {
    const collapsed = collapseAgentGatePendingRequests([
      req({
        id: 'q1',
        action: 'companion_ask',
        kind: AgentGateKind.Proactive,
        createdAt: 1
      }),
      req({
        id: 'q2',
        action: 'companion_ask',
        kind: AgentGateKind.Proactive,
        createdAt: 2
      })
    ])
    expect(collapsed.map((item) => item.id)).toEqual(['q1', 'q2'])
  })

  it('does not merge different tools', () => {
    const collapsed = collapseAgentGatePendingRequests([
      req({ id: 'a', action: 'recall_relations', createdAt: 1 }),
      req({ id: 'b', action: 'diary_edit', createdAt: 2 })
    ])
    expect(collapsed.map((item) => item.id)).toEqual(['a', 'b'])
  })

  it('should keep every file preview when collapsing same-action cards', () => {
    const collapsed = collapseAgentGatePendingRequests([
      req({
        id: 'a',
        action: 'skill_write',
        createdAt: 1,
        preview: {
          type: 'file_change',
          path: 'a.md',
          kind: 'create',
          additions: 1,
          deletions: 0,
          diff: '+a'
        }
      }),
      req({
        id: 'b',
        action: 'skill_write',
        createdAt: 2,
        preview: {
          type: 'file_change',
          path: 'b.md',
          kind: 'create',
          additions: 2,
          deletions: 0,
          diff: '+b'
        }
      })
    ])
    expect(collapsed).toHaveLength(1)
    expect(
      collapsed[0]?.previews?.map((item) => (item.type === 'file_change' ? item.path : ''))
    ).toEqual(['a.md', 'b.md'])
  })

  it('groups by session', () => {
    expect(
      resolveAgentGateVisibleGroupKey(req({ id: 'a', action: 'recall_relations', sessionId: 's1' }))
    ).not.toBe(
      resolveAgentGateVisibleGroupKey(req({ id: 'b', action: 'recall_relations', sessionId: 's2' }))
    )
  })
})
