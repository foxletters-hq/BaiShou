import { beforeEach, describe, expect, it, vi } from 'vitest'

const { mockRegisterDeps, mockRunWhenVaultReady } = vi.hoisted(() => ({
  mockRegisterDeps: vi.fn(),
  mockRunWhenVaultReady: vi.fn()
}))

vi.mock('../mobile-bootstrapper.service', () => ({
  mobileDataBootstrapper: {
    registerDeps: (...args: unknown[]) => mockRegisterDeps(...args),
    runWhenVaultReady: (...args: unknown[]) => mockRunWhenVaultReady(...args)
  }
}))

import {
  isVaultEcosystemResyncInFlight,
  scheduleVaultEcosystemResync,
  subscribeVaultEcosystemResync,
  waitForVaultEcosystemResync
} from '../mobile-vault-resync.service'

describe('mobile-vault-resync.service', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('queues and runs the latest vault resync when scheduled while another resync is in flight', async () => {
    let releaseFirst!: () => void
    const runOrder: string[] = []

    mockRunWhenVaultReady.mockImplementationOnce(async (deps: { tag: string }) => {
      runOrder.push(`start:${deps.tag}`)
      await new Promise<void>((resolve) => {
        releaseFirst = resolve
      })
      runOrder.push(`end:${deps.tag}`)
    })
    mockRunWhenVaultReady.mockImplementationOnce(async (deps: { tag: string }) => {
      runOrder.push(`start:${deps.tag}`)
      runOrder.push(`end:${deps.tag}`)
    })

    const states: boolean[] = []
    const unsubscribe = subscribeVaultEcosystemResync(() => {
      states.push(isVaultEcosystemResyncInFlight())
    })

    const firstDone = vi.fn()
    const secondDone = vi.fn()
    const thirdDone = vi.fn()

    const p1 = scheduleVaultEcosystemResync({ tag: 'vault-A' } as any, 'vault-switch:A', firstDone)
    expect(isVaultEcosystemResyncInFlight()).toBe(true)

    // 在 vault-A 尚未结束时连续触发 B 与 C：最新请求 C 覆盖 B，且绝不丢弃
    scheduleVaultEcosystemResync({ tag: 'vault-B' } as any, 'vault-switch:B', secondDone)
    const p3 = scheduleVaultEcosystemResync(
      { tag: 'vault-C' } as any,
      'vault-switch:C',
      thirdDone,
      {
        skipAutoHeal: true,
        activeVaultOnly: true
      }
    )

    releaseFirst()
    await Promise.all([p1, p3, waitForVaultEcosystemResync()])

    unsubscribe()

    expect(runOrder).toEqual(['start:vault-A', 'end:vault-A', 'start:vault-C', 'end:vault-C'])
    expect(firstDone).toHaveBeenCalledTimes(1)
    expect(secondDone).not.toHaveBeenCalled()
    expect(thirdDone).toHaveBeenCalledTimes(1)
    expect(mockRunWhenVaultReady).toHaveBeenLastCalledWith(
      { tag: 'vault-C' },
      expect.objectContaining({
        force: true,
        skipAutoHeal: true,
        activeVaultOnly: true
      })
    )
    expect(isVaultEcosystemResyncInFlight()).toBe(false)
    expect(states[0]).toBe(false)
    expect(states).toContain(true)
    expect(states[states.length - 1]).toBe(false)
  })
})
