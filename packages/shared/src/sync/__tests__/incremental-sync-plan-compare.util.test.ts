import { describe, expect, it } from 'vitest'
import type { IncrementalSyncPlanPreview } from '../../types/incremental-sync-plan.types'
import {
  formatIncrementalSyncPlanReconfirmNotice,
  hasIncrementalSyncPlanMaterialChange,
  hasIncrementalSyncPlanReconfirmWorthyChange
} from '../incremental-sync-plan-compare.util'
import {
  SyncConfirmNotReadyError,
  assertSyncConfirmAllowed,
  canExecuteIncrementalSyncPlan
} from '../sync-confirm-countdown.util'

function preview(
  overrides: Partial<IncrementalSyncPlanPreview> & Pick<IncrementalSyncPlanPreview, 'items'>
): IncrementalSyncPlanPreview {
  return {
    activeVaultName: 'vault-a',
    registeredVaults: ['vault-a'],
    vaultSummaries: [],
    warnings: [],
    changeCount: overrides.items.length,
    skippedCount: 0,
    totalUploadBytes: 0,
    totalDownloadBytes: 0,
    boundaryIssues: {
      unknownVaultPaths: [],
      diskVaultsNotInRegistry: [],
      registryVaultsMissingOnDisk: []
    },
    requiresHighDivergenceConfirm: false,
    deletePropagationBlocked: false,
    ...overrides
  }
}

describe('incremental-sync-plan-compare.util', () => {
  it('detects item list changes', () => {
    const before = preview({
      items: [{ filePath: 'vault-a/a.md', action: 'upload', vaultScope: 'vault-a', sizeBytes: 0 }]
    })
    const after = preview({
      items: [{ filePath: 'vault-a/b.md', action: 'upload', vaultScope: 'vault-a', sizeBytes: 0 }]
    })
    expect(hasIncrementalSyncPlanMaterialChange(before, after)).toBe(true)
  })

  it('treats identical plans as unchanged', () => {
    const before = preview({
      items: [
        { filePath: 'vault-a/a.md', action: 'upload', vaultScope: 'vault-a', sizeBytes: 0 },
        { filePath: 'vault-a/b.md', action: 'download', vaultScope: 'vault-a', sizeBytes: 0 }
      ]
    })
    const after = preview({
      changeCount: 2,
      items: [
        { filePath: 'vault-a/b.md', action: 'download', vaultScope: 'vault-a', sizeBytes: 0 },
        { filePath: 'vault-a/a.md', action: 'upload', vaultScope: 'vault-a', sizeBytes: 0 }
      ]
    })
    expect(hasIncrementalSyncPlanMaterialChange(before, after)).toBe(false)
  })

  it('can ignore high-divergence flag cleared after user confirmation', () => {
    const before = preview({
      requiresHighDivergenceConfirm: true,
      items: [{ filePath: 'vault-a/a.md', action: 'upload', vaultScope: 'vault-a', sizeBytes: 0 }]
    })
    const after = preview({
      requiresHighDivergenceConfirm: false,
      items: [{ filePath: 'vault-a/a.md', action: 'upload', vaultScope: 'vault-a', sizeBytes: 0 }]
    })
    expect(hasIncrementalSyncPlanMaterialChange(before, after)).toBe(true)
    expect(
      hasIncrementalSyncPlanMaterialChange(before, after, { ignoreHighDivergenceCleared: true })
    ).toBe(false)
  })

  it('exempts Graph/Memory jsonl conflict-resolved and registry meta direction flips from reconfirm', () => {
    const before = preview({
      items: [
        {
          filePath: 'vault-a/Graph/2026-11.jsonl',
          action: 'download',
          vaultScope: 'vault-a',
          sizeBytes: 10
        },
        {
          filePath: 'vault-a/Memory/2026-11.jsonl',
          action: 'download',
          vaultScope: 'vault-a',
          sizeBytes: 10
        },
        {
          filePath: 'vault_registry.json',
          action: 'download',
          vaultScope: '__root__',
          sizeBytes: 10
        },
        {
          filePath: 'vault-a/.baishou/vault.json',
          action: 'download',
          vaultScope: 'vault-a',
          sizeBytes: 10
        }
      ]
    })
    const after = preview({
      items: [
        {
          filePath: 'vault-a/Graph/2026-11.jsonl',
          action: 'conflict-resolved',
          vaultScope: 'vault-a',
          sizeBytes: 20
        },
        {
          filePath: 'vault-a/Memory/2026-11.jsonl',
          action: 'conflict-resolved',
          vaultScope: 'vault-a',
          sizeBytes: 20
        },
        {
          filePath: 'vault_registry.json',
          action: 'conflict-resolved',
          vaultScope: '__root__',
          sizeBytes: 15
        },
        {
          filePath: 'vault-a/.baishou/vault.json',
          action: 'upload',
          vaultScope: 'vault-a',
          sizeBytes: 12
        }
      ]
    })
    expect(hasIncrementalSyncPlanReconfirmWorthyChange(before, after)).toBe(false)
  })

  it('still requires reconfirm for non-jsonl Graph file conflicts or new user notes', () => {
    const before = preview({
      items: [
        {
          filePath: 'vault-a/Graph/note.md',
          action: 'download',
          vaultScope: 'vault-a',
          sizeBytes: 10
        }
      ]
    })
    const afterNonJsonl = preview({
      items: [
        {
          filePath: 'vault-a/Graph/note.md',
          action: 'conflict-resolved',
          vaultScope: 'vault-a',
          sizeBytes: 12
        }
      ]
    })
    expect(hasIncrementalSyncPlanReconfirmWorthyChange(before, afterNonJsonl)).toBe(true)

    const afterNewNote = preview({
      items: [
        {
          filePath: 'vault-a/Graph/note.md',
          action: 'download',
          vaultScope: 'vault-a',
          sizeBytes: 10
        },
        {
          filePath: 'vault-a/Journals/2026-11-18.md',
          action: 'upload',
          vaultScope: 'vault-a',
          sizeBytes: 50
        }
      ]
    })
    const formatted = formatIncrementalSyncPlanReconfirmNotice({
      before,
      after: afterNewNote,
      localTreeDrifted: true,
      remoteManifestDrifted: false,
      vaultRegistryChanged: false,
      t: (_key, opts) => String(opts?.defaultValue ?? _key)
    })
    expect(formatted.changedKeys).toEqual(['upload:vault-a/Journals/2026-11-18.md'])
    expect(formatted.notice).toContain('确认期间本机文件有新变动')
    expect(formatted.notice).toContain('vault-a/Journals/2026-11-18.md')
  })
})

describe('assertSyncConfirmAllowed', () => {
  it('fails closed when eligibleAt is missing for executable plans', () => {
    expect(() =>
      assertSyncConfirmAllowed({
        canExecuteSync: canExecuteIncrementalSyncPlan({
          changeCount: 2,
          deletePropagationBlocked: false
        }),
        eligibleAtMs: null
      })
    ).toThrow(SyncConfirmNotReadyError)
  })

  it('skips countdown for non-executable plans', () => {
    expect(() =>
      assertSyncConfirmAllowed({
        canExecuteSync: canExecuteIncrementalSyncPlan({
          changeCount: 0,
          deletePropagationBlocked: false
        }),
        eligibleAtMs: null
      })
    ).not.toThrow()
  })
})
