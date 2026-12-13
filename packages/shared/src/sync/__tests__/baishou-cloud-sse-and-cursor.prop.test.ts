import * as fc from 'fast-check'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { getPbtParams } from '../../__tests__/pbt.helper'
import {
  canRetryBaiShouCloudTokenRefresh,
  isBaiShouCloudTerminalAuthCode,
  shouldRevokeBaiShouCloudAuth
} from '../baishou-cloud-api.helpers'
import {
  createCoalescedSseTrigger,
  MOBILE_SSE_XHR_ROTATE_MAX_AGE_MS,
  MOBILE_SSE_XHR_ROTATE_MAX_BYTES,
  shouldRotateSseXhrBuffer
} from '../baishou-cloud-sse.util'
import {
  resolvePostConflictSnapshotHeadRevision,
  shouldAdvanceNoOpRemoteHeadRevision,
  shouldScheduleRevisionConflictFollowUp
} from '../baishou-cloud-sync.util'

describe('baishou cloud sync cursor, auth refresh & SSE invariants (fast-check)', () => {
  afterEach(() => {
    vi.useRealTimers()
  })

  it('resolvePostConflictSnapshotHeadRevision preserves min(ancestor, baseline) iff all conflicts were known in remote', () => {
    fc.assert(
      fc.property(
        fc.option(fc.integer({ min: -5, max: 100_000 }), { nil: undefined }),
        fc.option(fc.integer({ min: -5, max: 100_000 }), { nil: undefined }),
        fc.boolean(),
        (ancestorHead, baselineHead, allKnown) => {
          const resolved = resolvePostConflictSnapshotHeadRevision({
            ancestorHeadRevision: ancestorHead,
            baselineRemoteHeadRevision: baselineHead,
            allConflictsKnownInRemote: allKnown
          })

          if (
            !allKnown ||
            !ancestorHead ||
            ancestorHead <= 0 ||
            !baselineHead ||
            baselineHead <= 0
          ) {
            expect(resolved).toBeUndefined()
            return
          }

          expect(resolved).toBe(Math.min(ancestorHead, baselineHead))
          expect(resolved!).toBeGreaterThan(0)
          expect(resolved!).toBeLessThanOrEqual(ancestorHead)
          expect(resolved!).toBeLessThanOrEqual(baselineHead)
        }
      ),
      getPbtParams({ numRuns: 200 })
    )
  })

  it('shouldAdvanceNoOpRemoteHeadRevision only advances on zero-change zero-warning plans when remote is strictly ahead', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 0, max: 10 }),
        fc.integer({ min: 0, max: 5 }),
        fc.option(fc.integer({ min: -2, max: 50_000 }), { nil: null }),
        fc.option(fc.integer({ min: -2, max: 50_000 }), { nil: null }),
        (changeCount, warningCount, localHead, remoteHead) => {
          const advance = shouldAdvanceNoOpRemoteHeadRevision({
            changeCount,
            warningCount,
            localKnownHeadRevision: localHead,
            remoteHeadRevision: remoteHead
          })

          if (changeCount !== 0 || warningCount !== 0 || remoteHead === null || remoteHead <= 0) {
            expect(advance).toBe(false)
            return
          }

          if (localHead === null || localHead <= 0) {
            expect(advance).toBe(true)
          } else {
            expect(advance).toBe(remoteHead > localHead)
          }
        }
      ),
      getPbtParams({ numRuns: 200 })
    )
  })

  it('shouldScheduleRevisionConflictFollowUp enforces bounded retry ceiling to prevent infinite sync loops', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 0, max: 50 }),
        fc.integer({ min: 0, max: 10 }),
        fc.integer({ min: 0, max: 5 }),
        (conflictCount, consecutiveCount, maxFollowUps) => {
          const shouldFollowUp = shouldScheduleRevisionConflictFollowUp({
            revisionConflictCount: conflictCount,
            consecutiveFollowUpCount: consecutiveCount,
            maxFollowUps
          })

          if (conflictCount <= 0 || consecutiveCount >= maxFollowUps) {
            expect(shouldFollowUp).toBe(false)
          } else {
            expect(shouldFollowUp).toBe(true)
          }
        }
      ),
      getPbtParams({ numRuns: 200 })
    )
  })

  it('shouldRotateSseXhrBuffer is monotonic in both byte count and connection age', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 0, max: MOBILE_SSE_XHR_ROTATE_MAX_BYTES * 2 }),
        fc.integer({ min: 0, max: MOBILE_SSE_XHR_ROTATE_MAX_AGE_MS * 2 }),
        (bytesRead, connectedDurationMs) => {
          const rotate = shouldRotateSseXhrBuffer({ bytesRead, connectedDurationMs })
          const expected =
            bytesRead >= MOBILE_SSE_XHR_ROTATE_MAX_BYTES ||
            connectedDurationMs >= MOBILE_SSE_XHR_ROTATE_MAX_AGE_MS
          expect(rotate).toBe(expected)
        }
      ),
      getPbtParams({ numRuns: 200 })
    )
  })

  it('401 terminal-revoke and refresh-retry classifications are strictly mutually exclusive and AUTH_TOKEN_EXPIRED is always refreshable', () => {
    const codeArb = fc.oneof(
      fc.constantFrom(
        'AUTH_TOKEN_EXPIRED',
        'AUTH_UNAUTHORIZED',
        'DEVICE_REVOKED',
        'AUTH_REFRESH_TOKEN_INVALID',
        'TOKEN_REVOKED',
        'SESSION_REVOKED',
        'SESSION_EXPIRED',
        'AUTH_INVALID_CREDENTIALS',
        'PAYMENT_SIGNATURE_INVALID',
        ''
      ),
      fc.string({ minLength: 0, maxLength: 32 })
    )

    fc.assert(
      fc.property(fc.integer({ min: 200, max: 599 }), codeArb, (status, code) => {
        const terminal = isBaiShouCloudTerminalAuthCode(code)
        const retryable = canRetryBaiShouCloudTokenRefresh(status, code)
        const revocable = shouldRevokeBaiShouCloudAuth(status, code)

        if (status !== 401) {
          expect(retryable).toBe(false)
          expect(revocable).toBe(false)
          return
        }

        // 对 401 响应：不可刷新终态码与可刷新重试码绝不可同时为 true
        expect(terminal && retryable).toBe(false)
        if (code.trim().toUpperCase() === 'AUTH_TOKEN_EXPIRED') {
          expect(terminal).toBe(false)
          expect(retryable).toBe(true)
        }
      }),
      getPbtParams({ numRuns: 200 })
    )
  })

  it('createCoalescedSseTrigger coalesces any burst of rapid SSE head notifications into exactly one pull', () => {
    vi.useFakeTimers()

    fc.assert(
      fc.property(
        fc.array(fc.integer({ min: 0, max: 300 }), { minLength: 1, maxLength: 30 }),
        fc.boolean(),
        (gapsMs, cancelBeforeFlush) => {
          let flushCount = 0
          const trigger = createCoalescedSseTrigger(() => {
            flushCount += 1
          }, 800)

          for (const gap of gapsMs) {
            trigger.schedule()
            expect(trigger.isPending()).toBe(true)
            vi.advanceTimersByTime(gap)
          }

          expect(flushCount).toBe(0)
          if (cancelBeforeFlush) {
            trigger.cancel()
            expect(trigger.isPending()).toBe(false)
            vi.advanceTimersByTime(2_000)
            expect(flushCount).toBe(0)
          } else {
            vi.advanceTimersByTime(800)
            expect(flushCount).toBe(1)
            expect(trigger.isPending()).toBe(false)
          }
        }
      ),
      getPbtParams({ numRuns: 80 })
    )
  })
})
