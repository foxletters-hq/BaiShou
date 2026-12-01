import { describe, expect, it, vi } from 'vitest'
import { parseDiaryEditorContent } from '@baishou/shared'

vi.mock('@baishou/ui/native', () => ({
  isLikelyEditorBundleLeak: () => false
}))
vi.mock('../../../services/storage-permission.service', () => ({
  isExternalStorageRequiredError: () => false
}))

import {
  areDiaryTagRegistriesEqual,
  areDiaryTagsEqual,
  createDiaryEditorLifecycleHandlers,
  parseDiaryEditorContentFast
} from '../diary-editor-lifecycle.helpers'
import { parseDateStr } from '@baishou/shared'

describe('diary-editor-lifecycle perf helpers', () => {
  it('matches parseDiaryEditorContent across headings, timestamps, inline tags, and plain prose', () => {
    const samples = [
      '',
      '纯中文段落，没有任何井号\n第二行也是普通正文',
      '#工作 #思考\n##### 08:30\n今天完成了移动端编辑器性能优化 #复盘',
      '##### 21:15\n- 列表项 #运动\n- 重复标签 #工作 #运动\nhttps://example.com/page#anchor',
      '#首行单标签',
      '```ts\n// #not_skipped_unless_heading\n```\n### 三级标题不应作为标签\n正文 #阅读'
    ]

    for (const sample of samples) {
      const expected = parseDiaryEditorContent(sample)
      const actual = parseDiaryEditorContentFast(sample)
      expect(actual).toEqual(expected)
    }
  })

  it('compares tag arrays and tag color registries structurally to avoid redundant state updates', () => {
    expect(areDiaryTagsEqual(['工作', '健身'], ['工作', '健身'])).toBe(true)
    expect(areDiaryTagsEqual(['工作', '健身'], ['健身', '工作'])).toBe(false)
    expect(areDiaryTagsEqual([], [])).toBe(true)

    expect(areDiaryTagRegistriesEqual({ 工作: 0, 健身: 2 }, { 健身: 2, 工作: 0 })).toBe(true)
    expect(areDiaryTagRegistriesEqual({ 工作: 0 }, { 工作: 1 })).toBe(false)
    expect(areDiaryTagRegistriesEqual({ 工作: 0 }, { 工作: 0, 新增: 1 })).toBe(false)
  })

  it('increments externalContentRevision, syncs latestContentRef, and skips append timestamp on applyRestoredDiary', () => {
    let contentState = '旧草稿'
    let externalRevision = 0
    let savedAtState: Date | null = null
    let tagsState: string[] = []
    let dirtyState = true
    const latestContentRef = { current: '旧草稿' }
    const isNewEntryModeRef = { current: true }
    const selectedDateRef = { current: parseDateStr('2026-05-10') }
    const loadedDateKeyRef = { current: '2026-05-10' }
    const existingIdRef = { current: null as number | null }
    const isDirtyRef = { current: true }
    const metadataDirtyRef = { current: true }
    const savedEditorSnapshotRef = { current: { body: '旧草稿', tags: '' } }
    const originalTagsRef = { current: [] as string[] }
    const previousTagsRef = { current: [] as string[] }

    const { applyRestoredDiary } = createDiaryEditorLifecycleHandlers({
      isAppendMode: true,
      normalizeDiaryCalendarDate: (d) => parseDateStr('2026-05-10') ?? d,
      state: {
        setContent: (updater) => {
          contentState = typeof updater === 'function' ? updater(contentState) : updater
        },
        setTags: (updater) => {
          tagsState = typeof updater === 'function' ? updater(tagsState) : updater
        },
        setSelectedDate: vi.fn(),
        setExistingId: vi.fn(),
        setWeather: vi.fn(),
        setMood: vi.fn(),
        setIsFavorite: vi.fn(),
        setTagColorRegistry: vi.fn(),
        setOriginalContent: vi.fn(),
        setIsDirty: (updater) => {
          dirtyState = typeof updater === 'function' ? updater(dirtyState) : updater
        },
        setExternalContentRevision: (updater) => {
          externalRevision = typeof updater === 'function' ? updater(externalRevision) : updater
        },
        setLastSavedAt: (updater) => {
          savedAtState = typeof updater === 'function' ? updater(savedAtState) : updater
        }
      },
      refs: {
        selectedDateRef,
        loadedDateKeyRef,
        existingIdRef,
        isDirtyRef,
        metadataDirtyRef,
        savedEditorSnapshotRef,
        originalTagsRef,
        previousTagsRef,
        latestContentRef,
        isNewEntryModeRef
      },
      t: ((key: string, fallback?: string) => fallback ?? key) as never,
      toast: { showError: vi.fn() }
    })

    const restoredBody = '#阅读\n##### 09:15\n恢复的历史版本正文'
    applyRestoredDiary(
      {
        id: 42,
        date: parseDateStr('2026-05-10'),
        content: restoredBody,
        tags: '阅读',
        weather: 'sunny',
        mood: 'calm',
        isFavorite: true
      },
      { editorContent: restoredBody },
      parseDateStr('2026-05-10')
    )

    // 即使编辑器以 append=1 进入，恢复历史版本也不得额外拼接新的当前时间戳块
    expect(contentState).toBe(restoredBody)
    expect(latestContentRef.current).toBe(restoredBody)
    expect(externalRevision).toBe(1)
    expect(tagsState).toEqual(['阅读'])
    expect(dirtyState).toBe(false)
    expect(isDirtyRef.current).toBe(false)
    expect(metadataDirtyRef.current).toBe(false)
    expect(isNewEntryModeRef.current).toBe(false)
    expect(existingIdRef.current).toBe(42)
    expect(savedAtState).toBeInstanceOf(Date)
  })
})
