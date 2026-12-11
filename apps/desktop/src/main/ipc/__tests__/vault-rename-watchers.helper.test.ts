import { describe, expect, it, vi } from 'vitest'
import { runWithActiveVaultWatchersReleased } from '../vault-rename-watchers.helper'

describe('runWithActiveVaultWatchersReleased', () => {
  it('waits for resync and stops directory watchers before renaming an active vault', async () => {
    const order: string[] = []
    const res = await runWithActiveVaultWatchersReleased(
      true,
      {
        waitForResync: async () => {
          order.push('waitForResync')
        },
        flushAndInvalidateAgents: async () => {
          order.push('flushAgents')
        },
        stopWatchers: () => {
          order.push('stopWatchers')
        },
        reactivateRuntimeOnFailure: async () => {
          order.push('reactivate')
        }
      },
      async () => {
        order.push('renameVault')
        return { id: 'v1', newName: 'RenamedVault' }
      }
    )

    expect(res).toEqual({ id: 'v1', newName: 'RenamedVault' })
    expect(order).toEqual(['waitForResync', 'flushAgents', 'stopWatchers', 'renameVault'])
  })

  it('reactivates watchers if renaming the active vault throws on filesystem error', async () => {
    const reactivate = vi.fn(async () => {})
    await expect(
      runWithActiveVaultWatchersReleased(
        true,
        {
          waitForResync: async () => {},
          flushAndInvalidateAgents: async () => {},
          stopWatchers: () => {},
          reactivateRuntimeOnFailure: reactivate
        },
        async () => {
          throw new Error('EPERM')
        }
      )
    ).rejects.toThrow('EPERM')

    expect(reactivate).toHaveBeenCalledTimes(1)
  })

  it('runs rename directly without stopping active watchers when renaming an inactive vault', async () => {
    const stopWatchers = vi.fn()
    const out = await runWithActiveVaultWatchersReleased(
      false,
      {
        waitForResync: async () => {},
        flushAndInvalidateAgents: async () => {},
        stopWatchers,
        reactivateRuntimeOnFailure: async () => {}
      },
      async () => 'ok'
    )

    expect(out).toBe('ok')
    expect(stopWatchers).not.toHaveBeenCalled()
  })
})
