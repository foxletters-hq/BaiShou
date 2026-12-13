import { beforeEach, describe, expect, it, vi } from 'vitest'

const { activeVaultState, shadowRepoCalls, createdInstances } = vi.hoisted(() => ({
  activeVaultState: { current: { id: 'vlt_local_derived', name: 'Personal' } },
  shadowRepoCalls: [] as string[],
  createdInstances: [] as Array<{ vaultId: string }>
}))

vi.mock('electron', () => ({
  BrowserWindow: { getAllWindows: () => [] }
}))

vi.mock('@baishou/core-desktop', () => ({
  ShadowIndexSyncService: class MockShadowIndexSyncService {
    readonly vaultId: string
    constructor(shadowRepo: { vaultId: string }) {
      this.vaultId = shadowRepo.vaultId
      createdInstances.push(this)
    }
    onScanProgress = vi.fn()
    setPendingReextractHook = vi.fn()
  }
}))

vi.mock('../../ipc/vault.ipc', () => ({
  fileSystem: {},
  pathService: {},
  vaultService: {
    getActiveVault: () => activeVaultState.current
  },
  getActiveVaultShadowRepo: () => {
    const id = activeVaultState.current.id
    shadowRepoCalls.push(id)
    return { vaultId: id }
  }
}))

vi.mock('../../ipc/diary-embedding.callback', () => ({
  embeddingCallback: vi.fn()
}))

vi.mock('../raw-data-source.runtime', () => ({
  ensureRawDataRuntime: vi.fn(),
  rebindPendingReextractCollaborators: vi.fn(),
  getDerivedFreshness: () => ({ markPendingReextract: vi.fn() })
}))

import { getSharedShadowSync, resetSharedShadowSync } from '../shadow-sync.registry'

describe('getSharedShadowSync vault id rebind', () => {
  beforeEach(() => {
    resetSharedShadowSync()
    shadowRepoCalls.length = 0
    createdInstances.length = 0
    activeVaultState.current = { id: 'vlt_local_derived', name: 'Personal' }
  })

  it('recreates ShadowIndexSyncService when activeVault.id changes under the same vault name', () => {
    const first = getSharedShadowSync()
    const second = getSharedShadowSync()
    expect(second).toBe(first)
    expect(shadowRepoCalls).toEqual(['vlt_local_derived'])

    // 模拟首次云同步拉下远端 vault_registry.json 后，Personal 的 ID 变为云端注册表 ID
    activeVaultState.current = { id: 'vlt_cloud_registry', name: 'Personal' }
    const third = getSharedShadowSync()
    expect(third).not.toBe(first)
    expect(shadowRepoCalls).toEqual(['vlt_local_derived', 'vlt_cloud_registry'])
  })
})
