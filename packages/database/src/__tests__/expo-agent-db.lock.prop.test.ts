import { describe, expect, it, vi } from 'vitest'
import * as fc from 'fast-check'
import { getPbtParams } from './pbt.helper'
import {
  withExpoAgentDatabaseLock,
  withExpoAgentDatabaseLockAndBusyRetry,
  withExpoAgentRawSqliteLock,
  waitForExpoAgentDatabaseIdle,
  type ExpoDbLockPriority
} from '../expo-agent-db.lock'

const mockExpoDb = { session: { client: { prepareSync: vi.fn() } } }

interface LockTaskSpec {
  priority: ExpoDbLockPriority
  useRaw: boolean
  shouldReject: boolean
  yieldSteps: number
}

const lockTaskSpecArb: fc.Arbitrary<LockTaskSpec> = fc.record({
  priority: fc.constantFrom<ExpoDbLockPriority>('high', 'low'),
  useRaw: fc.boolean(),
  shouldReject: fc.boolean(),
  yieldSteps: fc.integer({ min: 0, max: 3 })
})

async function yieldMicrotasks(steps: number): Promise<void> {
  for (let i = 0; i < steps; i += 1) {
    await Promise.resolve()
  }
}

describe('expo-agent-db.lock property tests (fast-check)', () => {
  it('guarantees mutual exclusion (inFlight <= 1), releases lock on rejections, and drains idle waiters', async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.array(lockTaskSpecArb, { minLength: 1, maxLength: 24 }),
        async (specs) => {
          let inFlight = 0
          let maxInFlight = 0
          let completedCount = 0

          const runOne = (spec: LockTaskSpec, index: number): Promise<number> => {
            const body = async (): Promise<number> => {
              inFlight += 1
              if (inFlight > maxInFlight) maxInFlight = inFlight
              try {
                await yieldMicrotasks(spec.yieldSteps)
                if (spec.shouldReject) {
                  throw new Error(`injected-failure-${index}`)
                }
                return index
              } finally {
                inFlight -= 1
                completedCount += 1
              }
            }
            return spec.useRaw
              ? withExpoAgentRawSqliteLock(body, spec.priority, `prop-raw-${index}`)
              : withExpoAgentDatabaseLock(mockExpoDb, body, spec.priority, `prop-db-${index}`)
          }

          const tasks = specs.map((spec, idx) => runOne(spec, idx))
          const idlePromise = waitForExpoAgentDatabaseIdle().then(() => ({
            inFlightAtIdle: inFlight,
            completedAtIdle: completedCount
          }))

          const settled = await Promise.allSettled(tasks)
          const idleSnapshot = await idlePromise

          expect(maxInFlight).toBe(1)
          expect(inFlight).toBe(0)
          expect(idleSnapshot.inFlightAtIdle).toBe(0)
          expect(idleSnapshot.completedAtIdle).toBe(specs.length)

          settled.forEach((outcome, idx) => {
            if (specs[idx]!.shouldReject) {
              expect(outcome.status).toBe('rejected')
            } else {
              expect(outcome.status).toBe('fulfilled')
              if (outcome.status === 'fulfilled') {
                expect(outcome.value).toBe(idx)
              }
            }
          })
        }
      ),
      getPbtParams({ numRuns: 80 })
    )
  })

  it('always wakes all queued high-priority tasks before queued low-priority tasks while keeping per-priority FIFO order', async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.array(lockTaskSpecArb, { minLength: 2, maxLength: 20 }),
        fc.boolean(),
        async (queuedSpecs, holderRejects) => {
          let releaseHolder!: () => void
          const holderGate = new Promise<void>((resolve) => {
            releaseHolder = resolve
          })

          const startOrder: Array<{ id: number; priority: ExpoDbLockPriority }> = []
          let inFlight = 0
          let maxInFlight = 0

          // 首个任务占位并保持锁，直到所有随机高低优任务全部入队
          const holder = withExpoAgentDatabaseLock(
            mockExpoDb,
            async () => {
              inFlight += 1
              if (inFlight > maxInFlight) maxInFlight = inFlight
              try {
                await holderGate
                if (holderRejects) {
                  throw new Error('holder-rejected')
                }
              } finally {
                inFlight -= 1
              }
            },
            'low',
            'prop-holder'
          )

          const queuedPromises = queuedSpecs.map((spec, idx) => {
            const body = async () => {
              inFlight += 1
              if (inFlight > maxInFlight) maxInFlight = inFlight
              startOrder.push({ id: idx, priority: spec.priority })
              try {
                await yieldMicrotasks(spec.yieldSteps)
                if (spec.shouldReject) {
                  throw new Error(`queued-fail-${idx}`)
                }
                return idx
              } finally {
                inFlight -= 1
              }
            }
            return spec.useRaw
              ? withExpoAgentRawSqliteLock(body, spec.priority)
              : withExpoAgentDatabaseLock(mockExpoDb, body, spec.priority)
          })

          releaseHolder()
          await Promise.allSettled([holder, ...queuedPromises])
          await waitForExpoAgentDatabaseIdle()

          expect(maxInFlight).toBe(1)
          expect(startOrder).toHaveLength(queuedSpecs.length)

          const expectedHighIds = queuedSpecs
            .map((spec, idx) => ({ spec, idx }))
            .filter(({ spec }) => spec.priority === 'high')
            .map(({ idx }) => idx)
          const expectedLowIds = queuedSpecs
            .map((spec, idx) => ({ spec, idx }))
            .filter(({ spec }) => spec.priority === 'low')
            .map(({ idx }) => idx)

          // 高优全部严格先于低优启动，且各自严格保持入队 FIFO
          expect(startOrder.map((entry) => entry.id)).toEqual([
            ...expectedHighIds,
            ...expectedLowIds
          ])
        }
      ),
      getPbtParams({ numRuns: 80 })
    )
  })

  it('maintains mutual exclusion and allows lock preemption across randomized SQLITE_BUSY retries', async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.integer({ min: 1, max: 3 }),
        fc.integer({ min: 1, max: 4 }),
        async (busyFailures, fgCount) => {
          let inFlight = 0
          let maxInFlight = 0
          let bgAttempts = 0
          const events: string[] = []

          const bgPromise = withExpoAgentDatabaseLockAndBusyRetry(
            mockExpoDb,
            async () => {
              inFlight += 1
              if (inFlight > maxInFlight) maxInFlight = inFlight
              try {
                bgAttempts += 1
                events.push(`bg-${bgAttempts}`)
                if (bgAttempts <= busyFailures) {
                  throw new Error('SQLITE_BUSY: database is locked')
                }
                return 'bg-done'
              } finally {
                inFlight -= 1
              }
            },
            'low',
            'prop-bg-busy',
            { attempts: busyFailures + 2, baseDelayMs: 5 }
          )

          // 在第一次失败触发退避窗口内并发推入多条高优任务
          await Promise.resolve()
          const fgPromises = Array.from({ length: fgCount }, (_, i) =>
            withExpoAgentDatabaseLock(
              mockExpoDb,
              async () => {
                inFlight += 1
                if (inFlight > maxInFlight) maxInFlight = inFlight
                try {
                  events.push(`fg-${i}`)
                  return i
                } finally {
                  inFlight -= 1
                }
              },
              'high',
              `prop-fg-${i}`
            )
          )

          const [bgResult, fgResults] = await Promise.all([bgPromise, Promise.all(fgPromises)])
          await waitForExpoAgentDatabaseIdle()

          expect(maxInFlight).toBe(1)
          expect(bgResult).toBe('bg-done')
          expect(bgAttempts).toBe(busyFailures + 1)
          expect(fgResults).toEqual(Array.from({ length: fgCount }, (_, i) => i))
          // 退避期间释放了锁，至少首个高优任务一定早于后台最终成功重试执行
          expect(events.indexOf('fg-0')).toBeLessThan(events.indexOf(`bg-${busyFailures + 1}`))
        }
      ),
      getPbtParams({ numRuns: 40 })
    )
  })
})
