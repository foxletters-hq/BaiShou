import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { hashEmbedSourceContent } from '@baishou/shared'

const {
  mockLedgerRows,
  mockReEmbedText,
  mockDeleteBySource,
  mockSettingsGet,
  mockSettingsSet,
  mockInvalidatePending,
  mockScheduleGraph
} = vi.hoisted(() => ({
  mockLedgerRows: vi.fn(),
  mockReEmbedText: vi.fn(),
  mockDeleteBySource: vi.fn(),
  mockSettingsGet: vi.fn(),
  mockSettingsSet: vi.fn(),
  mockInvalidatePending: vi.fn(),
  mockScheduleGraph: vi.fn()
}))

vi.mock('electron', () => ({
  BrowserWindow: { getAllWindows: () => [] }
}))

vi.mock('../../db', () => ({
  getAppDb: () => ({
    select: () => ({
      from: () => ({
        where: () => ({
          limit: mockLedgerRows
        })
      })
    })
  })
}))

vi.mock('../settings.ipc', () => ({
  settingsManager: {
    get: mockSettingsGet,
    set: mockSettingsSet
  }
}))

vi.mock('../rag.ipc', () => ({
  getEmbeddingConfig: () => ({
    getGlobalEmbeddingModelId: () => 'gemini-embedding-001'
  }),
  getEmbeddingService: () => ({
    isConfigured: true,
    embeddingModelId: 'gemini-embedding-001',
    reEmbedText: mockReEmbedText
  })
}))

vi.mock('../rag.storage', () => ({
  DesktopEmbeddingStorage: class {
    deleteEmbeddingsBySource = mockDeleteBySource
  }
}))

vi.mock('../vault.ipc', () => ({
  vaultService: { getAllVaults: () => [{ id: 'vlt_demo', name: 'Demo' }] },
  resolveActiveVaultId: () => 'vlt_demo',
  resolveVaultIdByName: () => 'vlt_demo'
}))

vi.mock('../../services/pending-embed-counts.service', () => ({
  invalidatePendingEmbedCountsCache: mockInvalidatePending
}))

vi.mock('../../services/diary-graph-follow-after-embed.service', () => ({
  scheduleDiaryGraphAfterEmbed: mockScheduleGraph
}))

import {
  embeddingCallback,
  resetDesktopDiaryReEmbedDebounceForTests,
  setDesktopDiaryReEmbedDebounceMsForTests
} from '../diary-embedding.callback'

describe('desktop diary-embedding.callback (P0-4 & P1-2)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    resetDesktopDiaryReEmbedDebounceForTests()
    mockSettingsGet.mockResolvedValue({ ragEnabled: true })
    mockLedgerRows.mockResolvedValue([])
    mockReEmbedText.mockResolvedValue(undefined)
    mockDeleteBySource.mockResolvedValue(undefined)
    mockScheduleGraph.mockResolvedValue(undefined)
  })

  afterEach(() => {
    resetDesktopDiaryReEmbedDebounceForTests()
    vi.useRealTimers()
  })

  it('never pre-deletes existing vectors before API call or on failure, and cleans legacy alias only after success', async () => {
    setDesktopDiaryReEmbedDebounceMsForTests(0)
    mockReEmbedText.mockRejectedValueOnce(new Error('network down'))

    const failed = await embeddingCallback.reEmbedDiary({
      diaryId: 42,
      content: '今天写了一段日记',
      tags: ['生活'],
      date: '2026-09-01',
      updatedAt: new Date('2026-09-01T12:00:00Z'),
      vaultName: 'Demo'
    })

    expect(failed).toBe(false)
    expect(mockDeleteBySource).not.toHaveBeenCalled()

    const ok = await embeddingCallback.reEmbedDiary({
      diaryId: 42,
      content: '# 晚间记录\n今天写了一段日记',
      tags: ['生活'],
      date: '2026-09-01',
      updatedAt: new Date('2026-09-01T12:00:00Z'),
      vaultName: 'Demo'
    })

    expect(ok).toBe(true)
    expect(mockReEmbedText).toHaveBeenLastCalledWith(
      expect.objectContaining({
        sourceId: 'vlt_demo#42',
        chunkPrefix: '[2026-09-01 | 晚间记录 | #生活]\n'
      })
    )
    // 仅清理历史裸 numeric alias，绝不误删刚写入的 vlt_demo#42
    expect(mockDeleteBySource).toHaveBeenCalledTimes(1)
    expect(mockDeleteBySource).toHaveBeenCalledWith('diary', '42')
  })

  it('short-circuits before API call when embed_ledger contentHash and modelId already match', async () => {
    setDesktopDiaryReEmbedDebounceMsForTests(0)
    const content = '未修改的正文内容'
    mockLedgerRows.mockResolvedValueOnce([
      {
        status: 'embedded',
        contentHash: hashEmbedSourceContent(content),
        modelId: 'gemini-embedding-001'
      }
    ])

    const ok = await embeddingCallback.reEmbedDiary({
      diaryId: 9,
      content,
      tags: ['标签改动'],
      date: '2026-09-02',
      updatedAt: new Date('2026-09-02T12:00:00Z'),
      vaultName: 'Demo'
    })

    expect(ok).toBe(true)
    expect(mockReEmbedText).not.toHaveBeenCalled()
    expect(mockDeleteBySource).not.toHaveBeenCalled()
  })

  it('debounces and coalesces rapid edits for the same diaryId', async () => {
    vi.useFakeTimers()
    setDesktopDiaryReEmbedDebounceMsForTests(500)

    const p1 = embeddingCallback.reEmbedDiary({
      diaryId: 77,
      content: '第一稿',
      tags: [],
      date: '2026-09-03',
      updatedAt: new Date('2026-09-03T10:00:00Z'),
      vaultName: 'Demo'
    })
    await vi.advanceTimersByTimeAsync(200)
    const p2 = embeddingCallback.reEmbedDiary({
      diaryId: 77,
      content: '最终定稿',
      tags: ['复盘'],
      date: '2026-09-03',
      updatedAt: new Date('2026-09-03T10:01:00Z'),
      vaultName: 'Demo'
    })

    expect(mockReEmbedText).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(500)
    const [r1, r2] = await Promise.all([p1, p2])

    expect(r1).toBe(true)
    expect(r2).toBe(true)
    expect(mockReEmbedText).toHaveBeenCalledTimes(1)
    expect(mockReEmbedText).toHaveBeenCalledWith(
      expect.objectContaining({
        text: '最终定稿',
        chunkPrefix: '[2026-09-03 | #复盘]\n'
      })
    )
  })
})
