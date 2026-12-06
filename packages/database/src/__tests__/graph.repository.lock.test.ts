import { describe, it, expect, vi } from 'vitest'
import { GraphRepository } from '../repositories/graph.repository'
import type { AppDatabase } from '../types'

describe('GraphRepository lock & retry', () => {
  it('retries when query throws database is locked error', async () => {
    let selectCalls = 0
    const mockDb = {
      session: { client: { prepareSync: vi.fn() } },
      select: vi.fn().mockImplementation(() => ({
        from: vi.fn().mockReturnValue({
          where: vi.fn().mockImplementation(() => {
            selectCalls++
            if (selectCalls === 1) {
              throw new Error(
                "Call to function 'NativeStatement.finalizeAsync' has been rejected.\n→ Caused by: Error code : database is locked"
              )
            }
            return Promise.resolve([])
          })
        })
      }))
    } as unknown as AppDatabase

    const repo = new GraphRepository(mockDb)
    const result = await repo.findNodesByNameOrAlias('vault-1', 'test')
    // 1st attempt: 1st select fails.
    // 2nd attempt (retry): 1st select succeeds, 2nd select (aliases) succeeds -> total 3 select calls
    expect(selectCalls).toBe(3)
    expect(result).toEqual([])
  })

  it('serializes concurrent graph operations through database lock', async () => {
    let inFlight = 0
    let hasOverlap = false

    const mockDb = {
      session: { client: { prepareSync: vi.fn() } },
      select: vi.fn().mockImplementation(() => ({
        from: vi.fn().mockReturnValue({
          where: vi.fn().mockImplementation(async () => {
            inFlight++
            if (inFlight > 1) {
              hasOverlap = true
            }
            await new Promise((r) => setTimeout(r, 10))
            inFlight--
            return []
          })
        })
      }))
    } as unknown as AppDatabase

    const repo = new GraphRepository(mockDb)
    const p1 = repo.findNodesByNameOrAlias('vault-1', 'node-1')
    const p2 = repo.findNodesByNameOrAlias('vault-1', 'node-2')

    await Promise.all([p1, p2])
    expect(hasOverlap).toBe(false)
  })

  it('does not hold expo database lock during SQLITE_BUSY retry sleep so high-priority repo preempts', async () => {
    const events: string[] = []
    let lowSelectCalls = 0

    const mockDb = {
      session: { client: { prepareSync: vi.fn() } },
      select: vi.fn().mockImplementation(() => ({
        from: vi.fn().mockReturnValue({
          where: vi.fn().mockImplementation(async () => {
            if (lowSelectCalls === 0) {
              lowSelectCalls += 1
              events.push('low:busy')
              throw new Error('Error code : database is locked')
            }
            events.push('query:ok')
            return []
          })
        })
      }))
    } as unknown as AppDatabase

    const lowRepo = new GraphRepository(mockDb, { lockPriority: 'low' })
    const highRepo = new GraphRepository(mockDb, { lockPriority: 'high' })

    const lowPromise = lowRepo.findNodesByNameOrAlias('vault-1', 'bg-node')
    await new Promise((resolve) => setTimeout(resolve, 10))

    // 在 lowRepo 退避睡眠（50ms）期间，highRepo 应立即拿锁执行完成
    const highStart = Date.now()
    await highRepo.findNodesByNameOrAlias('vault-1', 'fg-node')
    const highDuration = Date.now() - highStart

    await lowPromise
    expect(events[0]).toBe('low:busy')
    expect(highDuration).toBeLessThan(40)
  })
})
