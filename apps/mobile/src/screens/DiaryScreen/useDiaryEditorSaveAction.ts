import { useCallback, useRef, type MutableRefObject } from 'react'
import { Animated } from 'react-native'
import type { Router } from 'expo-router'
import {
  isLikelyEditorBundleLeak,
  type DiaryEditorHandle,
  type useDialog,
  type useNativeToast
} from '@baishou/ui/native'
import type { TFunction } from 'i18next'
import {
  buildDiaryListSavedPatch,
  composeDiaryEditorContent,
  didDiarySaveMergeExistingContent,
  formatLocalDate,
  type DiaryTagColorRegistry,
  type DiaryTemplateConfig
} from '@baishou/shared'
import { notifyDiaryListAfterSave } from '@baishou/shared/cache'
import { sharedTokens } from '@baishou/ui/theme/tokens'
import { assertExternalStorageReady } from '../../services/storage-permission.service'
import {
  buildMobileDiarySaveRequest,
  handleMobileDiarySaveFailure
} from './diary-editor-lifecycle.helpers'
import type { MobileLocalSnapshotReason } from './diary-local-history.util'
import type { useBaishou } from '../../providers/BaishouProvider'

type BaishouServices = NonNullable<ReturnType<typeof useBaishou>['services']>

export interface MobileSavedDiaryEntity {
  id?: number | null
  date: Date
  title?: string | null
  content: string
  tags?: string | string[] | null
  tagColors?: string | Record<string, number> | null
  weather?: string | null
  mood?: string | null
  isFavorite?: boolean
  mediaPaths?: string[] | null
}

export interface MobileDiarySaveActionOptions {
  services: Pick<BaishouServices, 'diaryService'> | null | undefined
  savePhase: 'idle' | 'saving' | 'leaving'
  setSavePhase: (phase: 'idle' | 'saving' | 'leaving') => void
  title?: string
  weather: string | null
  mood: string | null
  isFavorite: boolean
  tagColorRegistry: DiaryTagColorRegistry
  templateConfigRef: MutableRefObject<DiaryTemplateConfig>
  diaryEditorRef: React.RefObject<DiaryEditorHandle | null>
  latestContentRef: MutableRefObject<string>
  selectedDateRef: MutableRefObject<Date>
  isNewEntryModeRef: MutableRefObject<boolean>
  isFocusFragmentModeRef: MutableRefObject<boolean>
  existingIdRef: MutableRefObject<number | null>
  loadedDateKeyRef: MutableRefObject<string | null>
  savedEditorSnapshotRef: MutableRefObject<{ body: string; tags: string }>
  metadataDirtyRef: MutableRefObject<boolean>
  isDirtyRef: MutableRefObject<boolean>
  setExistingId: (id: number | null) => void
  setContent: React.Dispatch<React.SetStateAction<string>>
  setIsDirty: (dirty: boolean) => void
  setLastSavedAt: (date: Date) => void
  applySavedMergedDiary: (saved: MobileSavedDiaryEntity, savedAt: Date) => void
  normalizeDiaryCalendarDate: (date: Date) => Date
  captureSnapshot: (params: {
    date: Date
    content: string
    tags?: string[] | string | null
    weather?: string | null
    mood?: string | null
    isFavorite?: boolean | null
    reason: MobileLocalSnapshotReason
  }) => Promise<void>
  dismissEditorKeyboard: () => void
  leaveOpacity: Animated.Value
  router: Pick<Router, 'back'>
  t: TFunction
  dialog: Pick<ReturnType<typeof useDialog>, 'confirm'>
  toast: Pick<ReturnType<typeof useNativeToast>, 'showSuccess' | 'showError' | 'showWarning'>
  requestStorage: () => Promise<boolean> | void
  /** 可选：测试覆盖写盘前存储权限校验 */
  ensureStorageReady?: () => Promise<void>
  /** 可选：测试覆盖离场渐变动画 */
  runLeaveTransition?: (leaveOpacity: Animated.Value) => Promise<void>
}

export interface MobileDiarySaveLockState {
  saving: boolean
  leaving: boolean
  /** 最近一次合并保存前编辑器中的单片段原文，用于拦截合并前发出的过时 flushContent 回包 */
  stalePreMergeContent: string | null
}

function defaultRunLeaveTransition(leaveOpacity: Animated.Value): Promise<void> {
  return new Promise<void>((resolve) => {
    Animated.timing(leaveOpacity, {
      toValue: 0,
      duration: sharedTokens.animation.moderate,
      useNativeDriver: true
    }).start(() => resolve())
  })
}

function parseSavedTagsArray(raw: string | string[] | null | undefined): string[] {
  if (!raw) return []
  if (Array.isArray(raw)) return raw
  return raw
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean)
}

async function resolveLiveContentSafely(
  cur: MobileDiarySaveActionOptions,
  lock: MobileDiarySaveLockState,
  explicitContent?: string
): Promise<string> {
  if (cur.isDirtyRef.current) {
    lock.stalePreMergeContent = null
  }

  if (
    explicitContent !== undefined &&
    !cur.isDirtyRef.current &&
    lock.stalePreMergeContent !== null &&
    explicitContent === lock.stalePreMergeContent
  ) {
    const freshFlushed = await cur.diaryEditorRef.current?.flushContent()
    if (freshFlushed !== undefined && freshFlushed !== lock.stalePreMergeContent) {
      return freshFlushed
    }
    return cur.latestContentRef.current
  }

  if (explicitContent !== undefined) {
    return explicitContent
  }

  const flushed = await cur.diaryEditorRef.current?.flushContent()
  if (
    flushed !== undefined &&
    !cur.isDirtyRef.current &&
    lock.stalePreMergeContent !== null &&
    flushed === lock.stalePreMergeContent
  ) {
    return cur.latestContentRef.current
  }
  return flushed ?? cur.latestContentRef.current
}

/**
 * 移动端日记保存核心执行器：
 * - 在任何 `await` 之前通过同步互斥锁 `lock.saving` / `lock.leaving` 拦截快速连点并发写盘；
 * - 写盘前先对目标日期磁盘现存内容留存 `before-edit` 本地快照；
 * - 专注片段模式保存成功后永久保持 leaving 锁直至退出返回列表，绝不重复追加或覆盖；
 * - 非专注原地保存发生合并时，先将编辑器视图（含 WebView `replaceContent`）与状态无损同步为完整全文，
 *   再切换 `existingId` 并释放互斥锁，杜绝二次点击拿单片段覆写当天前文。
 */
export function createMobileDiarySaveExecutor(
  getOptions: () => MobileDiarySaveActionOptions,
  lock: MobileDiarySaveLockState
) {
  return async (leaveAfterSave = false, explicitContent?: string): Promise<boolean> => {
    const cur = getOptions()
    if (!cur.services || lock.saving || lock.leaving || cur.savePhase !== 'idle') {
      return false
    }

    lock.saving = true
    cur.setSavePhase('saving')

    try {
      const liveContent = await resolveLiveContentSafely(cur, lock, explicitContent)
      if (isLikelyEditorBundleLeak(liveContent)) {
        lock.saving = false
        cur.setSavePhase('idle')
        cur.toast.showError(
          cur.t('diary.content_corrupted_hint', '日记正文异常，已阻止保存损坏内容')
        )
        return false
      }

      const checkStorage = cur.ensureStorageReady ?? assertExternalStorageReady
      await checkStorage()

      const targetDate = cur.normalizeDiaryCalendarDate(cur.selectedDateRef.current)
      const isFocusFragment = cur.isFocusFragmentModeRef.current
      const isNewEntry = cur.isNewEntryModeRef.current
      const preliminarySaveId =
        !isNewEntry &&
        !isFocusFragment &&
        cur.existingIdRef.current !== null &&
        cur.loadedDateKeyRef.current === formatLocalDate(targetDate)
          ? cur.existingIdRef.current
          : null

      const existingOnDisk =
        preliminarySaveId !== null
          ? ((await cur.services.diaryService.findById(preliminarySaveId).catch(() => null)) ??
            (await cur.services.diaryService.findByDate(targetDate).catch(() => null)))
          : await cur.services.diaryService.findByDate(targetDate).catch(() => null)

      const { saveId, parsedTags, body, isEmptyFocusFragment, input } = buildMobileDiarySaveRequest(
        {
          liveContent,
          title: cur.title,
          targetDate,
          tagColorRegistry: cur.tagColorRegistry,
          weather: cur.weather,
          mood: cur.mood,
          isFavorite: cur.isFavorite,
          isNewEntryMode: isNewEntry,
          isFocusFragmentMode: isFocusFragment,
          existingId: cur.existingIdRef.current,
          loadedDateKey: cur.loadedDateKeyRef.current,
          existingDiary: existingOnDisk,
          templateConfig: cur.templateConfigRef.current
        }
      )

      if (isEmptyFocusFragment) {
        lock.saving = false
        cur.setSavePhase('idle')
        cur.toast.showWarning(cur.t('diary.focus_fragment_empty_hint', '请先写点内容再保存'))
        return false
      }

      if (existingOnDisk?.content && /\S/.test(existingOnDisk.content)) {
        await cur.captureSnapshot({
          date: existingOnDisk.date,
          content: existingOnDisk.content,
          tags: existingOnDisk.tags,
          weather: existingOnDisk.weather,
          mood: existingOnDisk.mood,
          isFavorite: existingOnDisk.isFavorite,
          reason: 'before-edit'
        })
      }

      const saved = await cur.services.diaryService.save(saveId, input)
      const savedAt = new Date()
      void cur.captureSnapshot({
        date: saved.date,
        content: saved.content,
        tags: saved.tags,
        weather: saved.weather,
        mood: saved.mood,
        isFavorite: saved.isFavorite,
        reason: 'save'
      })

      const patch = buildDiaryListSavedPatch(saved)
      if (patch) notifyDiaryListAfterSave(patch)

      const shouldLeave = leaveAfterSave || isFocusFragment
      if (shouldLeave) {
        lock.leaving = true
        cur.metadataDirtyRef.current = false
        cur.setIsDirty(false)
        cur.isDirtyRef.current = false
        cur.setLastSavedAt(savedAt)
        cur.dismissEditorKeyboard()
        const mergedExistingInFocus = Boolean(
          isFocusFragment && existingOnDisk?.content && /\S/.test(existingOnDisk.content)
        )
        cur.toast.showSuccess(
          mergedExistingInFocus
            ? cur.t('diary.fragment_merged_toast', '已合并至今日日记')
            : cur.t('common.saved', '已保存')
        )
        cur.setSavePhase('leaving')
        const animateLeave = cur.runLeaveTransition ?? defaultRunLeaveTransition
        await animateLeave(cur.leaveOpacity)
        cur.router.back()
        return true
      }

      const mergedWithExisting =
        saveId === null || didDiarySaveMergeExistingContent(body, saved.content)
      if (mergedWithExisting && typeof saved.content === 'string') {
        const syncedComposed = composeDiaryEditorContent(
          saved.content,
          parseSavedTagsArray(saved.tags)
        )
        lock.stalePreMergeContent = didDiarySaveMergeExistingContent(liveContent, syncedComposed)
          ? liveContent
          : null
        cur.isNewEntryModeRef.current = false
        cur.isFocusFragmentModeRef.current = false
        cur.applySavedMergedDiary(saved, savedAt)
        cur.diaryEditorRef.current?.replaceContent(syncedComposed)
      } else {
        lock.stalePreMergeContent = null
        cur.loadedDateKeyRef.current = formatLocalDate(cur.normalizeDiaryCalendarDate(saved.date))
        cur.existingIdRef.current = saved.id ?? null
        cur.setExistingId(saved.id ?? null)
        cur.isNewEntryModeRef.current = false
        cur.isFocusFragmentModeRef.current = false
        cur.latestContentRef.current = liveContent
        cur.setContent((prev) => (prev === liveContent ? prev : liveContent))
        cur.savedEditorSnapshotRef.current = { body, tags: parsedTags.join(',') }
        cur.metadataDirtyRef.current = false
        cur.setIsDirty(false)
        cur.isDirtyRef.current = false
        cur.setLastSavedAt(savedAt)
      }

      cur.dismissEditorKeyboard()
      cur.toast.showSuccess(cur.t('common.saved', '已保存'))
      lock.saving = false
      cur.setSavePhase('idle')
      return true
    } catch (e) {
      lock.saving = false
      lock.leaving = false
      cur.setSavePhase('idle')
      cur.leaveOpacity.setValue(1)
      await handleMobileDiarySaveFailure({
        error: e,
        t: cur.t,
        dialog: cur.dialog,
        toast: cur.toast,
        requestStorage: cur.requestStorage
      })
      return false
    }
  }
}

export function useDiaryEditorSaveAction(options: MobileDiarySaveActionOptions) {
  const optsRef = useRef(options)
  optsRef.current = options

  const lockRef = useRef<MobileDiarySaveLockState>({
    saving: false,
    leaving: false,
    stalePreMergeContent: null
  })

  const executorRef = useRef<
    ((leaveAfterSave?: boolean, explicitContent?: string) => Promise<boolean>) | null
  >(null)
  if (!executorRef.current) {
    executorRef.current = createMobileDiarySaveExecutor(() => optsRef.current, lockRef.current)
  }

  const performSaveInPlace = useCallback(
    async (leaveAfterSave = false, explicitContent?: string): Promise<boolean> => {
      return (await executorRef.current?.(leaveAfterSave, explicitContent)) ?? false
    },
    []
  )

  const handleSave = useCallback(
    (flushedContent?: string) => {
      void performSaveInPlace(false, flushedContent)
    },
    [performSaveInPlace]
  )

  return { performSaveInPlace, handleSave }
}
