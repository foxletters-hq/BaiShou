import { describe, expect, it } from 'vitest'
import {
  computeSseReconnectDelayMs,
  createBaiShouCloudSseParser,
  evaluateSseConnectFailure,
  MAX_CONSECUTIVE_REMOTE_HEAD_FOLLOW_UPS,
  resolvePendingRemoteHeadRevision,
  shouldScheduleRemoteHeadFollowUp,
  shouldTriggerPullForRemoteHead,
  SSE_MAX_CONNECT_ATTEMPTS,
  SSE_RECONNECT_INTERVAL_MS,
  type BaiShouCloudSseMessage
} from '../baishou-cloud-sse.util'

describe('baishou-cloud-sse.util', () => {
  it('parses chunked SSE frames with CRLF, keepalive comments, and invalid blocks safely', () => {
    const messages: BaiShouCloudSseMessage[] = []
    const parser = createBaiShouCloudSseParser((msg) => messages.push(msg))

    parser.feed(': keepalive\r\n\r\n')
    parser.feed('event: sync-connected\r\ndata: {"headRevision":12,')
    expect(messages).toHaveLength(0)

    parser.feed('"subscriptionStatus":"active"}\r\n\r\n')
    expect(messages).toEqual([
      {
        type: 'connected',
        payload: {
          headRevision: 12,
          subscriptionStatus: 'active',
          serverTime: undefined
        }
      }
    ])

    parser.feed('event: sync-head\nid: 13\ndata: {"headRevision":13,"sourceDeviceId":"dev-1"}\n\n')
    parser.feed('event: sync-head\ndata: not-json\n\n')
    parser.feed('event: unknown\ndata: {"headRevision":14}\n\n')

    expect(messages).toHaveLength(2)
    expect(messages[1]).toEqual({
      type: 'head',
      payload: {
        headRevision: 13,
        sourceDeviceId: 'dev-1',
        changedAt: undefined
      }
    })
  })

  it('enforces 5-second retry interval and transitions to disconnected after 3 failed attempts', () => {
    expect(SSE_RECONNECT_INTERVAL_MS).toBe(5_000)
    expect(SSE_MAX_CONNECT_ATTEMPTS).toBe(3)
    expect(computeSseReconnectDelayMs(0)).toBe(5_000)
    expect(computeSseReconnectDelayMs(2)).toBe(5_000)

    const first = evaluateSseConnectFailure({
      previousFailedAttempts: 0,
      previousStatus: 'connecting'
    })
    expect(first).toEqual({
      failedAttempts: 1,
      shouldRetry: true,
      delayMs: 5_000,
      nextStatus: 'connecting'
    })

    const second = evaluateSseConnectFailure({
      previousFailedAttempts: first.failedAttempts,
      previousStatus: first.nextStatus
    })
    expect(second).toEqual({
      failedAttempts: 2,
      shouldRetry: true,
      delayMs: 5_000,
      nextStatus: 'connecting'
    })

    const third = evaluateSseConnectFailure({
      previousFailedAttempts: second.failedAttempts,
      previousStatus: second.nextStatus
    })
    expect(third).toEqual({
      failedAttempts: 3,
      shouldRetry: false,
      delayMs: 0,
      nextStatus: 'disconnected'
    })

    // 若此前已处于 disconnected，手动重试未连上前保持 disconnected（不提前假变绿）
    const retryWhileDisconnected = evaluateSseConnectFailure({
      previousFailedAttempts: 0,
      previousStatus: 'disconnected'
    })
    expect(retryWhileDisconnected).toEqual({
      failedAttempts: 1,
      shouldRetry: true,
      delayMs: 5_000,
      nextStatus: 'disconnected'
    })
  })

  it('determines remote pull necessity from headRevision comparison', () => {
    expect(shouldTriggerPullForRemoteHead(0, null)).toBe(false)
    expect(shouldTriggerPullForRemoteHead(1, null)).toBe(true)
    expect(shouldTriggerPullForRemoteHead(10, 10)).toBe(false)
    expect(shouldTriggerPullForRemoteHead(9, 10)).toBe(false)
    expect(shouldTriggerPullForRemoteHead(11, 10)).toBe(true)
  })

  it('resolves pending remote head revision and caps consecutive follow-up rounds', () => {
    expect(resolvePendingRemoteHeadRevision(null, 10)).toBeNull()
    expect(resolvePendingRemoteHeadRevision(10, 10)).toBeNull()
    expect(resolvePendingRemoteHeadRevision(13, 11)).toBe(13)
    expect(resolvePendingRemoteHeadRevision(13, null)).toBe(13)

    expect(
      shouldScheduleRemoteHeadFollowUp({
        pendingRemoteHeadRevision: 13,
        consecutiveFollowUpCount: 0
      })
    ).toBe(true)
    expect(
      shouldScheduleRemoteHeadFollowUp({
        pendingRemoteHeadRevision: 13,
        consecutiveFollowUpCount: MAX_CONSECUTIVE_REMOTE_HEAD_FOLLOW_UPS
      })
    ).toBe(false)
    expect(
      shouldScheduleRemoteHeadFollowUp({
        pendingRemoteHeadRevision: null,
        consecutiveFollowUpCount: 0
      })
    ).toBe(false)
  })
})
