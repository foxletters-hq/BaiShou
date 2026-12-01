import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const { syncJournalsBatchMock, emitDiaryWatcherMutationMock } = vi.hoisted(() => ({
  syncJournalsBatchMock: vi.fn(),
  emitDiaryWatcherMutationMock: vi.fn()
}))

vi.mock('electron', () => ({
  app: {},
  BrowserWindow: {
    getAllWindows: () => []
  }
}))

vi.mock('../../ipc/diary.ipc', () => ({
  getShadowSync: () => ({
    syncJournalsBatch: syncJournalsBatchMock
  })
}))

vi.mock('../../cache/domain-mutation-bridge', () => ({
  emitDiaryWatcherMutation: emitDiaryWatcherMutationMock
}))

import { DiaryWatcherService } from '../diary-watcher.service'

describe('DiaryWatcherService RAG sync suppression lock', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    syncJournalsBatchMock.mockReset()
    emitDiaryWatcherMutationMock.mockReset()
    syncJournalsBatchMock.mockImplementation(async (dates: string[]) =>
      dates.map(() => ({ meta: null, isChanged: true }))
    )
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('routes changes detected during suspendRagSync() with skipRag=true and normal changes with skipRag=false', async () => {
    const watcher = new DiaryWatcherService()
    const schedule = (p: string) =>
      (watcher as unknown as { scheduleSync: (path: string) => void }).scheduleSync(p)

    const release = watcher.suspendRagSync()
    expect(watcher.isRagSyncSuspended()).toBe(true)
    schedule('/vault/Journals/2026/11/2026-11-28.md')
    release()
    // Releasing twice is idempotent
    release()
    expect(watcher.isRagSyncSuspended()).toBe(false)

    schedule('/vault/Journals/2026/11/2026-11-29.md')

    await vi.advanceTimersByTimeAsync(600)

    expect(syncJournalsBatchMock).toHaveBeenCalledTimes(2)
    expect(syncJournalsBatchMock).toHaveBeenNthCalledWith(
      1,
      ['2026-11-28'],
      true,
      expect.objectContaining({ pathsByDate: expect.any(Map) })
    )
    expect(syncJournalsBatchMock).toHaveBeenNthCalledWith(
      2,
      ['2026-11-29'],
      false,
      expect.objectContaining({ pathsByDate: expect.any(Map) })
    )
    expect(emitDiaryWatcherMutationMock).toHaveBeenCalledWith('diary-watcher-batch')
  })

  it('emits diary-watcher-sync-echo when all changed dates come from suspendRagSync() window', async () => {
    const watcher = new DiaryWatcherService()
    const schedule = (p: string) =>
      (watcher as unknown as { scheduleSync: (path: string) => void }).scheduleSync(p)

    const release = watcher.suspendRagSync()
    schedule('/vault/Journals/2026/11/2026-11-28.md')
    release()

    await vi.advanceTimersByTimeAsync(600)

    expect(syncJournalsBatchMock).toHaveBeenCalledTimes(1)
    expect(syncJournalsBatchMock).toHaveBeenCalledWith(
      ['2026-11-28'],
      true,
      expect.objectContaining({ pathsByDate: expect.any(Map) })
    )
    expect(emitDiaryWatcherMutationMock).toHaveBeenCalledWith('diary-watcher-sync-echo')
  })
})
