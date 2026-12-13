import { describe, expect, it } from 'vitest'
import type { AgentGateRequest } from '@baishou/shared'
import { filterCrossSessionPendingRequests } from '../agent-gate-pending-list.util'

function makeRequest(overrides: Partial<AgentGateRequest> = {}): AgentGateRequest {
  return {
    id: 'req-1',
    sessionId: 'session-1',
    action: 'companion_ask',
    title: '确认日程安排',
    options: [],
    createdAt: Date.now(),
    ...overrides
  } as AgentGateRequest
}

describe('filterCrossSessionPendingRequests', () => {
  it('excludes companion requests belonging to the active session so they are not duplicated below the inline card', () => {
    const currentReq = makeRequest({ id: 'req-current', sessionId: 'session-a' })
    const otherReq = makeRequest({ id: 'req-other', sessionId: 'session-b', title: '另一段对话' })

    expect(filterCrossSessionPendingRequests([{ requests: [currentReq] }], 'session-a')).toEqual([])
    expect(
      filterCrossSessionPendingRequests(
        [{ requests: [currentReq] }, { requests: [otherReq] }],
        'session-a'
      )
    ).toEqual([otherReq])
  })

  it('keeps requests when no session is active', () => {
    const req = makeRequest({ id: 'req-1', sessionId: 'session-a' })
    expect(filterCrossSessionPendingRequests([{ requests: [req] }], null)).toEqual([req])
  })
})
