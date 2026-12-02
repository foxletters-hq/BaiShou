import { describe, expect, it, vi } from 'vitest'
import { composeDiaryEditorContent, parseDateStr, parseDiaryEditorContent } from '@baishou/shared'

vi.mock('react-native', () => ({
  Animated: {
    Value: class {
      setValue = vi.fn()
    },
    timing: vi.fn(() => ({ start: (cb?: () => void) => cb?.() }))
  }
}))

vi.mock('@baishou/ui/native', () => ({
  isLikelyEditorBundleLeak: () => false
}))

vi.mock('../../../services/storage-permission.service', () => ({
  assertExternalStorageReady: vi.fn().mockResolvedValue(undefined),
  isExternalStorageRequiredError: () => false
}))

vi.mock('@baishou/shared/cache', () => ({
  notifyDiaryListAfterSave: vi.fn()
}))

import {
  createMobileDiarySaveExecutor,
  type MobileDiarySaveActionOptions,
  type MobileDiarySaveLockState,
  type MobileSavedDiaryEntity
} from '../useDiaryEditorSaveAction'
import { createDiaryEditorLifecycleHandlers } from '../diary-editor-lifecycle.helpers'

interface HarnessConfig {
  initialDiskDiary: MobileSavedDiaryEntity | null
  initialEditorContent: string
  isNewEntryMode: boolean
  isFocusFragmentMode: boolean
  existingId?: number | null
  loadedDateKey?: string | null
  weather?: string | null
  mood?: string | null
  isFavorite?: boolean
  saveDelayMs?: number
  leaveDelayMs?: number
}

function createMobileSaveHarness(cfg: HarnessConfig) {
  const targetDate = parseDateStr('2026-12-01')
  let diskDiary: MobileSavedDiaryEntity | null = cfg.initialDiskDiary
    ? { ...cfg.initialDiskDiary }
    : null

  let contentState = cfg.initialEditorContent
  let tagsState: string[] = []
  let weatherState = cfg.weather ?? null
  let moodState = cfg.mood ?? null
  let isFavoriteState = cfg.isFavorite ?? false
  let existingIdState: number | null = cfg.existingId ?? null
  let savePhaseState: 'idle' | 'saving' | 'leaving' = 'idle'
  let isDirtyState = true
  let externalRevision = 0
  let lastSavedAt: Date | null = null

  const selectedDateRef = { current: targetDate }
  const loadedDateKeyRef = { current: cfg.loadedDateKey ?? '2026-12-01' }
  const existingIdRef = { current: existingIdState }
  const isDirtyRef = { current: true }
  const metadataDirtyRef = { current: false }
  const savedEditorSnapshotRef = { current: { body: '', tags: '' } }
  const originalTagsRef = { current: [] as string[] }
  const previousTagsRef = { current: [] as string[] }
  const latestContentRef = { current: contentState }
  const isNewEntryModeRef = { current: cfg.isNewEntryMode }
  const isFocusFragmentModeRef = { current: cfg.isFocusFragmentMode }
  const templateConfigRef = { current: {} }

  const toast = {
    showSuccess: vi.fn(),
    showError: vi.fn(),
    showWarning: vi.fn()
  }
  const dialog = {
    confirm: vi.fn().mockResolvedValue(false)
  }
  const router = {
    back: vi.fn()
  }
  const captureSnapshot = vi.fn().mockResolvedValue(undefined)
  const dismissEditorKeyboard = vi.fn()

  // 模拟移动端 WebView 文档内容，支持 replaceContent 与 flushContent
  let webViewContent = cfg.initialEditorContent
  const replaceContent = vi.fn((next: string) => {
    webViewContent = next
  })
  const flushContent = vi.fn(async () => webViewContent)
  const diaryEditorRef = {
    current: {
      flushContent,
      replaceContent
    }
  }

  const { applyLoadedDiary } = createDiaryEditorLifecycleHandlers({
    isAppendMode: false,
    normalizeDiaryCalendarDate: (d) => d,
    state: {
      setContent: (updater) => {
        contentState = typeof updater === 'function' ? updater(contentState) : updater
      },
      setTags: (updater) => {
        tagsState = typeof updater === 'function' ? updater(tagsState) : updater
      },
      setSelectedDate: vi.fn(),
      setExistingId: (updater) => {
        existingIdState = typeof updater === 'function' ? updater(existingIdState) : updater
      },
      setWeather: (updater) => {
        weatherState = typeof updater === 'function' ? updater(weatherState) : updater
      },
      setMood: (updater) => {
        moodState = typeof updater === 'function' ? updater(moodState) : updater
      },
      setIsFavorite: (updater) => {
        isFavoriteState = typeof updater === 'function' ? updater(isFavoriteState) : updater
      },
      setTagColorRegistry: vi.fn(),
      setOriginalContent: vi.fn(),
      setIsDirty: (updater) => {
        isDirtyState = typeof updater === 'function' ? updater(isDirtyState) : updater
      },
      setExternalContentRevision: (updater) => {
        externalRevision = typeof updater === 'function' ? updater(externalRevision) : updater
      },
      setLastSavedAt: (updater) => {
        lastSavedAt = typeof updater === 'function' ? updater(lastSavedAt) : updater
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
      isNewEntryModeRef,
      isFocusFragmentModeRef
    },
    t: ((key: string, fallback?: string) => fallback ?? key) as never,
    toast
  })

  // 模拟真实 DiaryService.save(saveId, input)：saveId === null 时读盘合并，saveId !== null 时全量覆盖
  const saveMock = vi.fn(
    async (
      saveId: number | null,
      input: {
        content: string
        date: Date
        weather?: string
        mood?: string
        isFavorite?: boolean
        tagColors?: Record<string, number>
      }
    ) => {
      if (cfg.saveDelayMs) {
        await new Promise((resolve) => setTimeout(resolve, cfg.saveDelayMs))
      }
      if (saveId === null && diskDiary) {
        const mergedContent = `${diskDiary.content.trimEnd()}\n\n${input.content.trimEnd()}`
        const mergedTags = parseDiaryEditorContent(mergedContent).tags
        diskDiary = {
          ...diskDiary,
          content: mergedContent,
          tags: mergedTags.length > 0 ? mergedTags.join(',') : diskDiary.tags,
          weather: input.weather ?? diskDiary.weather,
          mood: input.mood ?? diskDiary.mood,
          isFavorite: input.isFavorite ?? diskDiary.isFavorite
        }
        return { ...diskDiary }
      }
      if (saveId === null) {
        const parsedTags = parseDiaryEditorContent(input.content).tags
        diskDiary = {
          id: 777,
          date: input.date,
          content: input.content,
          tags: parsedTags.length > 0 ? parsedTags.join(',') : undefined,
          weather: input.weather ?? null,
          mood: input.mood ?? null,
          isFavorite: Boolean(input.isFavorite)
        }
        return { ...diskDiary }
      }
      const parsedTags = parseDiaryEditorContent(input.content).tags
      diskDiary = {
        id: saveId,
        date: input.date,
        content: input.content,
        tags: parsedTags.length > 0 ? parsedTags.join(',') : undefined,
        weather: input.weather ?? null,
        mood: input.mood ?? null,
        isFavorite: Boolean(input.isFavorite)
      }
      return { ...diskDiary }
    }
  )

  const findByDateMock = vi.fn(async () => (diskDiary ? { ...diskDiary } : null))
  const findByIdMock = vi.fn(async (id: number) =>
    diskDiary && diskDiary.id === id ? { ...diskDiary } : null
  )

  const lock: MobileDiarySaveLockState = {
    saving: false,
    leaving: false,
    stalePreMergeContent: null
  }

  const getOptions = (): MobileDiarySaveActionOptions => ({
    services: {
      diaryService: {
        save: saveMock,
        findByDate: findByDateMock,
        findById: findByIdMock
      } as never
    },
    savePhase: savePhaseState,
    setSavePhase: (phase) => {
      savePhaseState = phase
    },
    weather: weatherState,
    mood: moodState,
    isFavorite: isFavoriteState,
    tagColorRegistry: {},
    templateConfigRef,
    diaryEditorRef,
    latestContentRef,
    selectedDateRef,
    isNewEntryModeRef,
    isFocusFragmentModeRef,
    existingIdRef,
    loadedDateKeyRef,
    savedEditorSnapshotRef,
    metadataDirtyRef,
    isDirtyRef,
    setExistingId: (id) => {
      existingIdState = id
    },
    setContent: (updater) => {
      contentState = typeof updater === 'function' ? updater(contentState) : updater
    },
    setIsDirty: (dirty) => {
      isDirtyState = dirty
    },
    setLastSavedAt: (date) => {
      lastSavedAt = date
    },
    applySavedMergedDiary: (saved, savedAt) =>
      applyLoadedDiary(saved, {}, savedAt, { skipAppendBlock: true, markSavedAt: savedAt }),
    normalizeDiaryCalendarDate: (d) => d,
    captureSnapshot,
    dismissEditorKeyboard,
    leaveOpacity: { setValue: vi.fn() } as never,
    router,
    t: ((key: string, fallback?: string) => fallback ?? key) as never,
    dialog,
    toast,
    requestStorage: vi.fn(),
    ensureStorageReady: vi.fn().mockResolvedValue(undefined),
    runLeaveTransition: async () => {
      if (cfg.leaveDelayMs) {
        await new Promise((resolve) => setTimeout(resolve, cfg.leaveDelayMs))
      }
    }
  })

  const executeSave = createMobileDiarySaveExecutor(getOptions, lock)

  return {
    executeSave,
    saveMock,
    captureSnapshot,
    toast,
    router,
    replaceContent,
    flushContent,
    getState: () => ({
      diskDiary,
      contentState,
      webViewContent,
      tagsState,
      weatherState,
      moodState,
      isFavoriteState,
      existingIdState,
      savePhaseState,
      isDirtyState,
      externalRevision,
      lastSavedAt,
      isNewEntryMode: isNewEntryModeRef.current,
      isFocusFragmentMode: isFocusFragmentModeRef.current
    }),
    setUserEdit: (next: string) => {
      webViewContent = next
      contentState = next
      latestContentRef.current = next
      isDirtyState = true
      isDirtyRef.current = true
    }
  }
}

describe('Mobile diary editor P0 overwrite fix & focus fragment mode', () => {
  it('blocks rapid concurrent double/ten-tap saves with synchronous saving lock', async () => {
    const harness = createMobileSaveHarness({
      initialDiskDiary: {
        id: 101,
        date: parseDateStr('2026-12-01'),
        content: '##### 09:00\n\n早起写下的前文',
        weather: 'sunny',
        mood: 'happy',
        isFavorite: true
      },
      initialEditorContent: '##### 23:54\n\n深夜新增片段',
      isNewEntryMode: true,
      isFocusFragmentMode: false,
      saveDelayMs: 20
    })

    const results = await Promise.all(
      Array.from({ length: 10 }, () => harness.executeSave(false, '##### 23:54\n\n深夜新增片段'))
    )

    expect(results.filter(Boolean)).toHaveLength(1)
    expect(harness.saveMock).toHaveBeenCalledTimes(1)
    expect(harness.getState().diskDiary?.content).toBe(
      '##### 09:00\n\n早起写下的前文\n\n##### 23:54\n\n深夜新增片段'
    )
  })

  it('never overwrites earlier same-day content when clicking Save a second or tenth time after append merge', async () => {
    const earlier = '##### 09:00\n\n上午的完整记录\n\n##### 14:20\n\n下午的补充思考'
    const fragment = '##### 23:54\n\n睡前写的新片段'
    const harness = createMobileSaveHarness({
      initialDiskDiary: {
        id: 101,
        date: parseDateStr('2026-12-01'),
        content: earlier,
        tags: '日常',
        weather: 'sunny',
        mood: 'calm',
        isFavorite: true
      },
      initialEditorContent: fragment,
      isNewEntryMode: true,
      isFocusFragmentMode: false
    })

    // 第 1 次保存：saveId=null 合并入当天已有日记，且先捕获写前 before-edit 快照
    const firstOk = await harness.executeSave(false, fragment)
    expect(firstOk).toBe(true)
    expect(harness.saveMock).toHaveBeenNthCalledWith(
      1,
      null,
      expect.objectContaining({ content: fragment })
    )

    const expectedMerged = composeDiaryEditorContent(`${earlier}\n\n${fragment}`, ['日常'])
    expect(harness.getState().diskDiary?.content).toBe(`${earlier}\n\n${fragment}`)
    expect(harness.getState().contentState).toBe(expectedMerged)
    expect(harness.getState().webViewContent).toBe(expectedMerged)
    expect(harness.getState().existingIdState).toBe(101)
    expect(harness.getState().isFavoriteState).toBe(true)
    expect(harness.getState().weatherState).toBe('sunny')
    expect(harness.getState().moodState).toBe('calm')
    expect(harness.getState().externalRevision).toBe(1)
    expect(harness.replaceContent).toHaveBeenCalledWith(expectedMerged)
    expect(harness.captureSnapshot).toHaveBeenCalledWith(
      expect.objectContaining({ reason: 'before-edit', content: earlier })
    )
    expect(harness.captureSnapshot).toHaveBeenCalledWith(
      expect.objectContaining({ reason: 'save', content: `${earlier}\n\n${fragment}` })
    )

    // 第 2 次保存（即使 WebView 过时回调仍传来了合并前短片段 fragment），也绝不能覆盖前文！
    const secondOk = await harness.executeSave(false, fragment)
    expect(secondOk).toBe(true)
    expect(harness.getState().diskDiary?.content).toContain('上午的完整记录')
    expect(harness.getState().diskDiary?.content).toContain('下午的补充思考')
    expect(harness.getState().diskDiary?.content).toContain('睡前写的新片段')

    // 连续再点第 3~10 次保存，前文依旧完好无损
    for (let i = 0; i < 8; i += 1) {
      await harness.executeSave(false)
    }
    expect(harness.getState().diskDiary?.content).toContain('上午的完整记录')
    expect(harness.getState().diskDiary?.content).toContain('下午的补充思考')
    expect(harness.getState().diskDiary?.content).toContain('睡前写的新片段')
    expect(harness.getState().diskDiary?.isFavorite).toBe(true)
  })

  it('merges blank focus fragment with timestamp into today diary, preserves metadata, toasts, and auto-exits safely', async () => {
    const earlier = '##### 08:30\n\n清晨慢跑 3 公里'
    const harness = createMobileSaveHarness({
      initialDiskDiary: {
        id: 202,
        date: parseDateStr('2026-12-01'),
        content: earlier,
        weather: 'cloudy',
        mood: 'grateful',
        isFavorite: true
      },
      // 模拟用户误删了初始模板头，只写了纯文字片段
      initialEditorContent: '晚上读完两章书，内心很平静。',
      isNewEntryMode: true,
      isFocusFragmentMode: true,
      leaveDelayMs: 30
    })

    // 模拟保存后离场动画期间狂点多次保存
    const firstPromise = harness.executeSave(false, '晚上读完两章书，内心很平静。')
    const secondDuringLeave = await harness.executeSave(false, '晚上读完两章书，内心很平静。')
    const firstResult = await firstPromise
    const thirdAfterLeave = await harness.executeSave(false, '晚上读完两章书，内心很平静。')

    expect(firstResult).toBe(true)
    expect(secondDuringLeave).toBe(false)
    expect(thirdAfterLeave).toBe(false)
    expect(harness.saveMock).toHaveBeenCalledTimes(1)
    expect(harness.router.back).toHaveBeenCalledTimes(1)
    expect(harness.toast.showSuccess).toHaveBeenCalledWith('已合并至今日日记')

    const savedContent = harness.getState().diskDiary?.content ?? ''
    expect(savedContent).toContain('清晨慢跑 3 公里')
    expect(savedContent).toMatch(/##### \d{2}:\d{2}\n\n晚上读完两章书，内心很平静。$/)
    expect(harness.getState().diskDiary?.weather).toBe('cloudy')
    expect(harness.getState().diskDiary?.mood).toBe('grateful')
    expect(harness.getState().diskDiary?.isFavorite).toBe(true)
  })

  it('creates today diary and auto-exits with saved toast in focus mode when today has no diary yet', async () => {
    const harness = createMobileSaveHarness({
      initialDiskDiary: null,
      initialEditorContent: '##### 10:15\n\n今日第一条记录',
      isNewEntryMode: true,
      isFocusFragmentMode: true
    })

    const ok = await harness.executeSave(false, '##### 10:15\n\n今日第一条记录')
    expect(ok).toBe(true)
    expect(harness.saveMock).toHaveBeenCalledTimes(1)
    expect(harness.toast.showSuccess).toHaveBeenCalledWith('已保存')
    expect(harness.router.back).toHaveBeenCalledTimes(1)
    expect(harness.getState().diskDiary?.content).toBe('##### 10:15\n\n今日第一条记录')
  })

  it('warns and refuses saving empty focus fragment without touching disk', async () => {
    const harness = createMobileSaveHarness({
      initialDiskDiary: {
        id: 202,
        date: parseDateStr('2026-12-01'),
        content: '##### 08:30\n\n已有前文'
      },
      initialEditorContent: '   \n\u200B  ',
      isNewEntryMode: true,
      isFocusFragmentMode: true
    })

    const ok = await harness.executeSave(false, '   \n\u200B  ')
    expect(ok).toBe(false)
    expect(harness.saveMock).not.toHaveBeenCalled()
    expect(harness.toast.showWarning).toHaveBeenCalledWith('请先写点内容再保存')
    expect(harness.router.back).not.toHaveBeenCalled()
    expect(harness.getState().savePhaseState).toBe('idle')
  })

  it('edits existing full diary in-place without leaving or confusing with focus fragment mode', async () => {
    const original = '##### 09:00\n\n旧全文第一段\n\n##### 18:00\n\n旧全文第二段'
    const edited = '##### 09:00\n\n修改后的全文第一段\n\n##### 18:00\n\n旧全文第二段'
    const harness = createMobileSaveHarness({
      initialDiskDiary: {
        id: 303,
        date: parseDateStr('2026-12-01'),
        content: original,
        weather: 'sunny',
        mood: 'happy',
        isFavorite: false
      },
      initialEditorContent: edited,
      isNewEntryMode: false,
      isFocusFragmentMode: false,
      existingId: 303,
      weather: 'sunny',
      mood: 'happy',
      isFavorite: false
    })

    const ok = await harness.executeSave(false, edited)
    expect(ok).toBe(true)
    expect(harness.saveMock).toHaveBeenCalledWith(303, expect.objectContaining({ content: edited }))
    expect(harness.router.back).not.toHaveBeenCalled()
    expect(harness.getState().savePhaseState).toBe('idle')
    expect(harness.getState().diskDiary?.content).toBe(edited)
  })
})
