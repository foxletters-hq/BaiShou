import React from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, renderHook, waitFor } from '@testing-library/react'
import { DialogProvider } from '@baishou/ui/desktop/Dialog/index'
import {
  createDiaryInitialStateRecord,
  normalizeLoadedDiaryEntry
} from '@baishou/ui/desktop/DiaryEditor/diary-editor-baseline.utils'

vi.mock('@baishou/ui', async () => {
  const [{ MarkdownRenderer }, { MoodEmoji }, { WeatherEmoji }, baselineUtils] = await Promise.all([
    import('@baishou/ui/desktop/MarkdownRenderer/index'),
    import('@baishou/ui/desktop/MoodIcon/index'),
    import('@baishou/ui/desktop/WeatherIcon/index'),
    import('@baishou/ui/desktop/DiaryEditor/diary-editor-baseline.utils')
  ])
  return {
    MarkdownRenderer,
    MoodEmoji,
    WeatherEmoji,
    ...baselineUtils
  }
})

import { useDiaryRemoteUpdateSync } from '../hooks/useDiaryRemoteUpdateSync'
import { DiaryCard, type DiaryEntry } from '../DiaryCard'

const mockT = (_key: string, fallback?: string) => fallback ?? _key

describe('Desktop diary remote attachment refresh', () => {
  let syncListeners: Array<(event: Record<string, unknown>) => void> = []

  beforeEach(() => {
    syncListeners = []
  })

  afterEach(() => {
    cleanup()
    delete (window as any).api
    vi.restoreAllMocks()
  })

  it('triggers onAttachmentRefresh on attachment-changed and vault-resync-complete even when markdown text is unchanged', async () => {
    const selectedDate = new Date(2026, 10, 28)
    const content = '今天拍了张照片\n\n![photo.jpg](attachment/photo.jpg)'
    const diaryRecord = {
      id: 101,
      date: '2026-11-28',
      content,
      tags: [],
      weather: '',
      mood: '',
      isFavorite: false,
      mediaPaths: ['attachment/photo.jpg']
    }
    const normalized = normalizeLoadedDiaryEntry(diaryRecord)

    const findByDate = vi.fn(async () => diaryRecord)
    ;(window as any).api = {
      diary: {
        findByDate,
        onSyncEvent: (cb: (event: Record<string, unknown>) => void) => {
          syncListeners.push(cb)
          return () => {
            syncListeners = syncListeners.filter((fn) => fn !== cb)
          }
        }
      }
    }

    const onAttachmentRefresh = vi.fn()
    const applyLoadedEntry = vi.fn()
    const initialStateRef = {
      current: createDiaryInitialStateRecord({
        content: normalized.composedContent,
        selectedDate,
        weather: '',
        mood: '',
        isFavorite: false,
        mediaPaths: normalized.mediaPaths
      })
    }
    const latestContentRef = { current: normalized.composedContent }
    const savePhaseRef = { current: 'idle' as const }
    const stateSnapshotRef = {
      current: {
        selectedDate,
        weather: '',
        mood: '',
        isFavorite: false,
        mediaPaths: normalized.mediaPaths
      }
    }

    renderHook(() =>
      useDiaryRemoteUpdateSync({
        isLoading: false,
        savePhase: 'idle',
        savePhaseRef,
        initialStateRef,
        latestContentRef,
        stateSnapshotRef,
        applyLoadedEntry,
        onAttachmentRefresh
      })
    )

    // 1. 其他月份的附件变动不应误刷新当前编辑月份
    act(() => {
      syncListeners.forEach((cb) => cb({ type: 'attachment-changed', yearMonths: ['2026-09'] }))
    })
    expect(onAttachmentRefresh).not.toHaveBeenCalled()
    expect(findByDate).not.toHaveBeenCalled()

    // 2. 当前月份附件落盘应立即触发图片重试且无需重读 .md
    act(() => {
      syncListeners.forEach((cb) => cb({ type: 'attachment-changed', yearMonths: ['2026-11'] }))
    })
    expect(onAttachmentRefresh).toHaveBeenCalledTimes(1)
    expect(findByDate).not.toHaveBeenCalled()

    // 3. 增量同步完成后即使 .md 文本未变，也应触发图片重试
    act(() => {
      syncListeners.forEach((cb) => cb({ type: 'vault-resync-complete' }))
    })
    expect(onAttachmentRefresh).toHaveBeenCalledTimes(2)
    await waitFor(() => expect(findByDate).toHaveBeenCalledTimes(1))
    expect(applyLoadedEntry).not.toHaveBeenCalled()
  })

  it('keeps per-entry month attachment basePath and retries failed card images on imageRefreshRevision bump', async () => {
    const getAttachmentDir = vi.fn(async (dateStr: string) => ({
      success: true,
      path: `/Users/alice/Vaults/Personal/Journals/${dateStr.slice(0, 4)}/${dateStr.slice(5, 7)}/attachment`
    }))
    ;(window as any).api = {
      diary: {
        getAttachmentDir
      }
    }

    const entry: DiaryEntry = {
      id: 20261128,
      date: new Date(2026, 10, 28),
      content: '![ok](attachment/ok.jpg)\n\n![late](attachment/late.jpg)',
      preview: '![ok](attachment/ok.jpg)\n\n![late](attachment/late.jpg)',
      tags: [],
      hasMedia: true
    }

    const { getByAltText, rerender } = render(
      <DialogProvider>
        <DiaryCard
          entry={entry}
          basePath="/Users/alice/Vaults/Personal/Journals/2026/10/attachment"
          imageRefreshRevision={0}
          showYearMonth
          onClick={vi.fn()}
          onEdit={vi.fn()}
          onDelete={vi.fn()}
          t={mockT}
        />
      </DialogProvider>
    )

    await waitFor(() => {
      expect(getByAltText('late').getAttribute('src')).toBe(
        'local:///Users/alice/Vaults/Personal/Journals/2026/11/attachment/late.jpg'
      )
    })

    // 外层月份切换导致 initialBasePath 变化时，不得覆盖卡片已解析出的本条目月份目录
    rerender(
      <DialogProvider>
        <DiaryCard
          entry={entry}
          basePath="/Users/alice/Vaults/Personal/Journals/2026/09/attachment"
          imageRefreshRevision={0}
          showYearMonth
          onClick={vi.fn()}
          onEdit={vi.fn()}
          onDelete={vi.fn()}
          t={mockT}
        />
      </DialogProvider>
    )
    expect(getByAltText('late').getAttribute('src')).toBe(
      'local:///Users/alice/Vaults/Personal/Journals/2026/11/attachment/late.jpg'
    )

    // 模拟 ok.jpg 加载成功、late.jpg 首次 404 失败，随后同步完成递增 imageRefreshRevision
    fireEvent.load(getByAltText('ok'))
    fireEvent.error(getByAltText('late'))

    rerender(
      <DialogProvider>
        <DiaryCard
          entry={entry}
          basePath="/Users/alice/Vaults/Personal/Journals/2026/09/attachment"
          imageRefreshRevision={1}
          showYearMonth
          onClick={vi.fn()}
          onEdit={vi.fn()}
          onDelete={vi.fn()}
          t={mockT}
        />
      </DialogProvider>
    )

    expect(getByAltText('ok').getAttribute('src')).toBe(
      'local:///Users/alice/Vaults/Personal/Journals/2026/11/attachment/ok.jpg'
    )
    expect(getByAltText('late').getAttribute('src')).toBe(
      'local:///Users/alice/Vaults/Personal/Journals/2026/11/attachment/late.jpg?baishou_img_r=1'
    )
  })
})
