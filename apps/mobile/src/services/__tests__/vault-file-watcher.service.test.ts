import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const { collectJournalPathsByDateInTreeMock } = vi.hoisted(() => ({
  collectJournalPathsByDateInTreeMock: vi.fn()
}))

vi.mock('react-native', () => ({
  AppState: {
    currentState: 'inactive',
    addEventListener: () => ({ remove: vi.fn() })
  }
}))

vi.mock('@baishou/core-mobile', () => ({
  collectJournalPathsByDateInTree: collectJournalPathsByDateInTreeMock
}))

vi.mock('../../lib/user-avatar-reconcile.util', () => ({
  reconcileUserAvatarProfileAfterStorageChange: vi.fn()
}))

vi.mock('../../utils/mobile-attachment-image-cache', () => ({
  clearAllAttachmentImageCaches: vi.fn()
}))

vi.mock('../../utils/mobile-diary-attachment-resolver', () => ({
  clearDiaryAttachmentAbsPathCache: vi.fn()
}))

import { VaultFileWatcherService } from '../vault-file-watcher.service'
import { extractMobileChangedJournalDates } from '../mobile-incremental-sync-after.util'

describe('VaultFileWatcherService', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    collectJournalPathsByDateInTreeMock.mockReset()
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('seeds baseline on first scan, detects newly created & deleted files, and respects suspendRagSync()', async () => {
    const syncJournalsBatch = vi.fn().mockResolvedValue([])
    const mtimeByPath = new Map<string, number>([['/vault/Journals/2026/11/2026-11-01.md', 1000]])
    const fileSystem = {
      exists: vi.fn().mockResolvedValue(true),
      mkdir: vi.fn(),
      stat: vi.fn(async (p: string) => ({ isFile: true, mtimeMs: mtimeByPath.get(p) ?? 0 }))
    }

    collectJournalPathsByDateInTreeMock.mockImplementation(async () => ({
      pathsByDate: new Map(
        Array.from(mtimeByPath.keys()).map((p) => {
          const match = /(\d{4}-\d{2}-\d{2})\.md$/.exec(p)
          return [match![1]!, p] as const
        })
      ),
      fileCount: mtimeByPath.size
    }))

    const watcher = new VaultFileWatcherService()
    watcher.start('/vault/Journals', {
      shadowIndexSyncService: { syncJournalsBatch } as never,
      fileSystem: fileSystem as never
    })
    const scanOnce = () => (watcher as unknown as { scanOnce: () => Promise<void> }).scanOnce()

    // First scan only seeds baseline; must NOT trigger sync
    await scanOnce()
    await vi.advanceTimersByTimeAsync(600)
    expect(syncJournalsBatch).not.toHaveBeenCalled()

    // Second scan: add a new file during normal mode -> skipRag = false with pathsByDate
    mtimeByPath.set('/vault/Journals/2026/11/2026-11-02.md', 2000)
    await scanOnce()
    await vi.advanceTimersByTimeAsync(600)
    expect(syncJournalsBatch).toHaveBeenCalledWith(
      ['2026-11-02'],
      false,
      expect.objectContaining({
        pathsByDate: new Map([['2026-11-02', '/vault/Journals/2026/11/2026-11-02.md']])
      })
    )

    syncJournalsBatch.mockClear()

    // Third scan: add a nested custom subdirectory file -> passes exact subdirectory path
    mtimeByPath.set('/vault/Journals/diary/2026-12-01.md', 3000)
    await scanOnce()
    await vi.advanceTimersByTimeAsync(600)
    expect(syncJournalsBatch).toHaveBeenCalledWith(
      ['2026-12-01'],
      false,
      expect.objectContaining({
        pathsByDate: new Map([['2026-12-01', '/vault/Journals/diary/2026-12-01.md']])
      })
    )

    syncJournalsBatch.mockClear()

    // Fourth scan: delete 2026-11-01 while RAG sync is suspended -> skipRag = true
    const release = watcher.suspendRagSync()
    mtimeByPath.delete('/vault/Journals/2026/11/2026-11-01.md')
    await scanOnce()
    await vi.advanceTimersByTimeAsync(600)
    release()

    expect(syncJournalsBatch).toHaveBeenCalledWith(['2026-11-01'], true)
    watcher.stop()
  })

  it('extractMobileChangedJournalDates isolates active vault dates and falls back on non-date markdown', () => {
    expect(
      extractMobileChangedJournalDates(
        [
          'Personal/Journals/2026/11/2026-11-28.md',
          'Personal/Journals/2026/11/attachment/a.jpg',
          'OtherVault/Journals/2026/11/2026-11-01.md'
        ],
        'Personal'
      )
    ).toEqual({
      dates: ['2026-11-28'],
      needsFullJournalScan: false
    })

    expect(
      extractMobileChangedJournalDates(['Personal/Journals/2026/11/notes.md'], 'Personal')
    ).toEqual({
      dates: [],
      needsFullJournalScan: true
    })
  })
})
