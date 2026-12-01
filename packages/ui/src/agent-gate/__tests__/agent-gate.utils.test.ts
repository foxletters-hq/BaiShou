import { describe, expect, it } from 'vitest'
import { AgentGateKind, AgentGateRequestStatus, type AgentGateRequest } from '@baishou/shared'
import {
  resolveAlwaysDisabledReason,
  shouldCollectRejectFeedback,
  shouldShowAlwaysAllow,
  shouldShowProactiveOptions
} from '../agent-gate.utils'

function baseRequest(partial: Partial<AgentGateRequest> = {}): AgentGateRequest {
  return {
    id: 'r1',
    sessionId: 's1',
    vaultName: 'Personal',
    status: AgentGateRequestStatus.Pending,
    kind: AgentGateKind.Tool,
    action: 'diary_write',
    title: '写入',
    options: [],
    allowCustomInput: true,
    metadata: {},
    createdAt: 1,
    ...partial
  }
}

describe('agent-gate.utils always disable', () => {
  it('hides Always when file preview is truncated', () => {
    const request = baseRequest({
      preview: {
        type: 'file_change',
        path: 'a.ts',
        kind: 'modify',
        additions: 1,
        deletions: 1,
        truncated: true
      }
    })
    expect(shouldShowAlwaysAllow(request)).toBe(false)
    expect(resolveAlwaysDisabledReason(request)).toContain('截断')
  })

  it('hides Always when a later coalesced file preview is truncated', () => {
    const request = baseRequest({
      preview: {
        type: 'file_change',
        path: 'a.ts',
        kind: 'modify',
        additions: 1,
        deletions: 1
      },
      previews: [
        {
          type: 'file_change',
          path: 'a.ts',
          kind: 'modify',
          additions: 1,
          deletions: 1
        },
        {
          type: 'file_change',
          path: 'b.ts',
          kind: 'modify',
          additions: 1,
          deletions: 1,
          truncated: true
        }
      ]
    })
    expect(shouldShowAlwaysAllow(request)).toBe(false)
    expect(resolveAlwaysDisabledReason(request)).toContain('截断')
  })

  it('shows Always for diary_write with declared patterns', () => {
    const request = baseRequest({
      action: 'diary_write',
      title: '写入日记 a.md',
      metadata: {
        alwaysPatterns: ['*'],
        path: 'a.md'
      },
      preview: {
        type: 'file_change',
        path: 'a.md',
        kind: 'modify',
        additions: 3,
        deletions: 0
      }
    })
    expect(shouldShowAlwaysAllow(request)).toBe(true)
  })

  it('hides Always when alwaysPatterns is explicitly empty', () => {
    const request = baseRequest({
      action: 'diary_write',
      title: '写入日记 a.md',
      metadata: {
        alwaysPatterns: [],
        path: 'a.md'
      },
      preview: {
        type: 'file_change',
        path: 'a.md',
        kind: 'modify',
        additions: 1,
        deletions: 0
      }
    })
    expect(shouldShowAlwaysAllow(request)).toBe(false)
  })

  it('hides Always when forceExclusion is set', () => {
    const request = baseRequest({
      action: 'diary_write',
      metadata: {
        forceExclusion: true,
        alwaysPatterns: ['*'],
        path: 'a.md'
      }
    })
    expect(shouldShowAlwaysAllow(request)).toBe(false)
  })
})

describe('shouldCollectRejectFeedback', () => {
  it('should collect feedback only for tool gates', () => {
    expect(shouldCollectRejectFeedback(baseRequest({ allowCustomInput: true }))).toBe(true)
  })

  it('should reject companion questions immediately', () => {
    expect(
      shouldCollectRejectFeedback(
        baseRequest({
          kind: AgentGateKind.Proactive,
          action: 'companion_ask',
          title: '文件夹叫什么名字？',
          allowCustomInput: true
        })
      )
    ).toBe(false)
  })
})

describe('shouldShowProactiveOptions', () => {
  it('should show options when companion_ask carries questions', () => {
    expect(
      shouldShowProactiveOptions(
        baseRequest({
          kind: AgentGateKind.Proactive,
          action: 'companion_ask',
          title: '请一并确认以下几项。',
          options: [],
          questions: [
            {
              id: '0',
              question: '放在哪？',
              options: [{ id: '0', label: 'A' }]
            }
          ]
        })
      )
    ).toBe(true)
  })
})
