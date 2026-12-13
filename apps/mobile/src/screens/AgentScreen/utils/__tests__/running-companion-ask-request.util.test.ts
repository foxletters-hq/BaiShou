import { describe, expect, it } from 'vitest'
import { AgentGateKind, AgentGateRequestStatus } from '@baishou/shared'
import {
  buildRunningCompanionAskRequest,
  isLocalCompanionAskRequestId,
  resolveCompanionAskDockRequest,
  waitForLiveMobileCompanionAskRequest
} from '../running-companion-ask-request.util'

describe('running-companion-ask-request.util (mobile)', () => {
  it('builds an optimistic companion_ask request from running timeline tool call', () => {
    const req = buildRunningCompanionAskRequest('session-1', [
      {
        kind: 'tool',
        callId: 'call-42',
        name: 'companion_ask',
        status: 'running',
        arguments: JSON.stringify({
          question: '今天想先整理哪一部分？',
          options: ['工作进展', '心情记录'],
          multiple: true
        })
      }
    ])

    expect(req).not.toBeNull()
    expect(isLocalCompanionAskRequestId(req!.id)).toBe(true)
    expect(req!.title).toBe('今天想先整理哪一部分？')
    expect(req!.multiple).toBe(true)
    expect(req!.options).toHaveLength(2)
  })

  it('merges multiple flag from timeline into pendingGate when inbox loses multiple', () => {
    const resolved = resolveCompanionAskDockRequest({
      pendingGate: {
        id: 'gate-real-1',
        sessionId: 'session-1',
        vaultName: 'MyVault',
        status: AgentGateRequestStatus.Pending,
        kind: AgentGateKind.Proactive,
        action: 'companion_ask',
        title: '今天想先整理哪一部分？',
        allowCustomInput: true,
        options: [
          { id: 'opt_1', label: '工作进展' },
          { id: 'opt_2', label: '心情记录' }
        ],
        questions: [
          {
            id: 'q1',
            question: '今天想先整理哪一部分？',
            options: [
              { id: 'opt_1', label: '工作进展' },
              { id: 'opt_2', label: '心情记录' }
            ],
            allowCustomInput: true,
            multiple: false
          }
        ],
        metadata: {},
        scope: { kind: 'companion' },
        createdAt: 100
      },
      sessionId: 'session-1',
      timeline: [
        {
          kind: 'tool',
          callId: 'call-42',
          name: 'companion_ask',
          status: 'completed',
          arguments: {
            question: '今天想先整理哪一部分？',
            options: ['工作进展', '心情记录'],
            multiple: true
          }
        }
      ],
      isStreaming: false
    })

    expect(resolved?.id).toBe('gate-real-1')
    expect(resolved?.multiple).toBe(true)
    expect(resolved?.questions?.[0]?.multiple).toBe(true)
  })

  it('waits until live pending mobile gate request appears', async () => {
    let calls = 0
    const live = await waitForLiveMobileCompanionAskRequest({
      sessionId: 'session-1',
      delayMs: 5,
      attempts: 4,
      listPending: () => {
        calls += 1
        if (calls < 2) return []
        return [
          {
            id: 'gate-live-9',
            sessionId: 'session-1',
            vaultName: 'MyVault',
            status: AgentGateRequestStatus.Pending,
            kind: AgentGateKind.Proactive,
            action: 'companion_ask',
            title: '确认吗？',
            allowCustomInput: true,
            options: [],
            metadata: {},
            scope: { kind: 'companion' },
            createdAt: 1
          }
        ]
      }
    })

    expect(live?.id).toBe('gate-live-9')
    expect(calls).toBe(2)
  })
})
