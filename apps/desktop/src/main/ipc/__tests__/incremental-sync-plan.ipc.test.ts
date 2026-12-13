import { describe, expect, it, vi } from 'vitest'

vi.mock('electron', () => ({
  ipcMain: { handle: vi.fn() }
}))

vi.mock('../vault.ipc', () => ({
  pathService: {},
  vaultService: {},
  notifyVaultRegistryUpdated: vi.fn()
}))

vi.mock('../incremental-sync-service.factory', () => ({
  getSyncService: vi.fn(),
  getOrchestrator: vi.fn()
}))

import {
  extractChangedJournalDatesForActiveVault,
  incrementalSyncNeedsBootstrap,
  incrementalSyncShouldHydrateDerivedIndex,
  resolveDesktopPendingRemoteHeadAfterSync
} from '../incremental-sync-plan.ipc'

describe('incrementalSyncNeedsBootstrap', () => {
  it('should require index bootstrap when local files were downloaded or deleted', () => {
    expect(
      incrementalSyncNeedsBootstrap({
        downloaded: ['Journals/a.md'],
        deletedLocal: []
      })
    ).toBe(true)
    expect(
      incrementalSyncNeedsBootstrap({
        downloaded: [],
        deletedLocal: ['Sessions/s.json']
      })
    ).toBe(true)
  })

  it('should skip index bootstrap when only remote uploads or conflicts changed', () => {
    expect(
      incrementalSyncNeedsBootstrap({
        downloaded: [],
        deletedLocal: [],
        uploaded: ['Journals/a.md'],
        deletedRemote: ['old.md'],
        conflicted: ['x.md']
      })
    ).toBe(false)
  })
})

describe('incrementalSyncShouldHydrateDerivedIndex', () => {
  it('should hydrate when memory or graph files changed even if journals also synced', () => {
    expect(incrementalSyncShouldHydrateDerivedIndex({ memory: true, graph: false })).toBe(true)
    expect(incrementalSyncShouldHydrateDerivedIndex({ memory: false, graph: true })).toBe(true)
    expect(incrementalSyncShouldHydrateDerivedIndex({ memory: true, graph: true })).toBe(true)
    expect(incrementalSyncShouldHydrateDerivedIndex({ memory: false, graph: false })).toBe(false)
  })
})

describe('resolveDesktopPendingRemoteHeadAfterSync', () => {
  it('returns observed SSE head immediately without extra HTTP check when head advanced mid-sync', async () => {
    const checkRemoteHead = vi.fn()
    const pending = await resolveDesktopPendingRemoteHeadAfterSync({
      target: 'baishou-cloud',
      downloaded: ['default/生活记录/2.日记/2026/11/attachment/img-1.jpg'],
      localHeadAfterSync: 11,
      getObservedPendingHead: () => 13,
      getRealtimeStatus: () => 'connected',
      checkRemoteHead
    })
    expect(pending).toBe(13)
    expect(checkRemoteHead).not.toHaveBeenCalled()
  })

  it('performs lightweight remote head check when Phase 1 attachments under Journals/ downloaded without diary markdown', async () => {
    const checkRemoteHead = vi.fn().mockResolvedValue({
      headRevision: 13,
      hasRemoteChanges: true
    })
    const pending = await resolveDesktopPendingRemoteHeadAfterSync({
      target: 'baishou-cloud',
      downloaded: ['Personal/Journals/2026/11/attachment/img-1.jpg'],
      localHeadAfterSync: 11,
      getObservedPendingHead: () => null,
      getRealtimeStatus: () => 'connected',
      checkRemoteHead
    })
    expect(pending).toBe(13)
    expect(checkRemoteHead).toHaveBeenCalledTimes(1)
  })

  it('skips extra HTTP check when full journal + attachment batch synced and SSE is connected', async () => {
    const checkRemoteHead = vi.fn()
    const pending = await resolveDesktopPendingRemoteHeadAfterSync({
      target: 'baishou-cloud',
      downloaded: [
        'Personal/Journals/2026/11/attachment/img-1.jpg',
        'Personal/Journals/2026/11/28.md'
      ],
      localHeadAfterSync: 13,
      getObservedPendingHead: () => null,
      getRealtimeStatus: () => 'connected',
      checkRemoteHead
    })
    expect(pending).toBeNull()
    expect(checkRemoteHead).not.toHaveBeenCalled()
  })
})

describe('extractChangedJournalDatesForActiveVault', () => {
  it('extracts sorted unique YYYY-MM-DD dates for the active vault and ignores attachments or other vaults', () => {
    const res = extractChangedJournalDatesForActiveVault(
      [
        'Personal/Journals/2026/11/2026-11-28.md',
        'Personal/Journals/2026/11/2026-11-27.md',
        'Personal/Journals/2026/11/attachment/photo.png',
        'Work/Journals/2026/11/2026-11-20.md',
        'Personal/Sessions/s1.json'
      ],
      'Personal'
    )
    expect(res).toEqual({
      dates: ['2026-11-27', '2026-11-28'],
      needsFullJournalScan: false
    })
  })

  it('flags needsFullJournalScan when a non-date markdown file under active Journals changes', () => {
    const res = extractChangedJournalDatesForActiveVault(
      ['Personal/Journals/2026/11/custom-note.md'],
      'Personal'
    )
    expect(res).toEqual({
      dates: [],
      needsFullJournalScan: true
    })
  })
})
