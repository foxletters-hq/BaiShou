import { useCallback, useEffect, useState, type MutableRefObject } from 'react'
import { formatLocalDate, logger, safeParseDate } from '@baishou/shared'
import {
  isDiarySnapshotDirty,
  normalizeLoadedDiaryEntry,
  type DiaryEditorInitialState,
  type NormalizedLoadedDiary
} from '@baishou/ui'

interface DiarySyncSnapshot {
  title?: string
  selectedDate: Date
  weather: string
  mood: string
  isFavorite: boolean
  mediaPaths: string[]
}

export interface UseDiaryRemoteUpdateSyncParams {
  isLoading: boolean
  disabled?: boolean
  savePhase: 'idle' | 'saving' | 'leaving'
  savePhaseRef: MutableRefObject<'idle' | 'saving' | 'leaving'>
  initialStateRef: MutableRefObject<DiaryEditorInitialState | null>
  latestContentRef: MutableRefObject<string>
  stateSnapshotRef: MutableRefObject<DiarySyncSnapshot>
  applyLoadedEntry: (
    loaded: NormalizedLoadedDiary,
    targetDate: Date,
    appendBlock?: string,
    forceReset?: boolean
  ) => void
  /** 附件落盘或全量/增量同步完成后通知编辑器重试加载失败/未就绪图片 */
  onAttachmentRefresh?: () => void
}

/**
 * 监听桌面端外部文件改动 / 官方云同步落盘事件：
 * - 先比对磁盘真值与当前基线，过滤掉其他日期同步触发的无关事件；
 * - 编辑器无未保存改动时自动刷新；存在未保存改动时展示顶部非阻塞提醒条；
 * - 附件落盘或整仓同步完成时即使 `.md` 文本未变，也触发图片原地重试加载。
 */
export function useDiaryRemoteUpdateSync(params: UseDiaryRemoteUpdateSyncParams) {
  const {
    isLoading,
    disabled = false,
    savePhase,
    savePhaseRef,
    initialStateRef,
    latestContentRef,
    stateSnapshotRef,
    applyLoadedEntry,
    onAttachmentRefresh
  } = params

  const [hasRemoteUpdate, setHasRemoteUpdate] = useState(false)

  useEffect(() => {
    if (disabled) {
      setHasRemoteUpdate(false)
      return
    }
    if (isLoading || savePhase !== 'idle') return
    const api = typeof window !== 'undefined' ? (window as any).api?.diary : undefined
    if (!api?.onSyncEvent || !api?.findByDate) return

    let cancelled = false
    const unsubscribe = api.onSyncEvent(
      (event: {
        type?: string
        date?: string
        yearMonths?: string[]
        entry?: { date?: string | Date }
      }) => {
        if (
          cancelled ||
          savePhaseRef.current !== 'idle' ||
          event?.type === 'indexing-progress' ||
          event?.type === 'embed-pending-changed' ||
          event?.type === 'saved'
        ) {
          return
        }

        const snap = stateSnapshotRef.current
        const currentEditorDate = formatLocalDate(snap.selectedDate)
        const currentEditorYearMonth = currentEditorDate.slice(0, 7)

        if (event?.type === 'attachment-changed') {
          const changedYearMonths = Array.isArray(event.yearMonths) ? event.yearMonths : []
          if (
            changedYearMonths.length === 0 ||
            changedYearMonths.includes(currentEditorYearMonth)
          ) {
            onAttachmentRefresh?.()
          }
          return
        }

        const isSyncCompletionEvent =
          event?.type === 'vault-resync-complete' || event?.type === 'indexing-complete'
        if (isSyncCompletionEvent) {
          onAttachmentRefresh?.()
        }

        const eventDate =
          typeof event?.date === 'string' && event.date.trim()
            ? event.date.split('T')[0]!
            : event?.entry?.date
              ? formatLocalDate(safeParseDate(String(event.entry.date)))
              : null

        if (eventDate && eventDate !== currentEditorDate) return

        void (async () => {
          try {
            const diary = await api.findByDate(currentEditorDate)
            if (cancelled || savePhaseRef.current !== 'idle' || !diary) return
            const normalized = normalizeLoadedDiaryEntry(diary)
            const diskChangedFromBaseline = isDiarySnapshotDirty(
              initialStateRef.current,
              normalized.composedContent,
              {
                title: normalized.title,
                selectedDate: snap.selectedDate,
                weather: normalized.weather,
                mood: normalized.mood,
                isFavorite: normalized.isFavorite,
                mediaPaths: normalized.mediaPaths
              }
            )
            if (!diskChangedFromBaseline) return

            const latestSnap = stateSnapshotRef.current
            if (
              isDiarySnapshotDirty(initialStateRef.current, latestContentRef.current, latestSnap)
            ) {
              setHasRemoteUpdate(true)
              return
            }
            setHasRemoteUpdate(false)
            applyLoadedEntry(normalized, latestSnap.selectedDate)
            onAttachmentRefresh?.()
          } catch (e) {
            logger.warn('[useDiaryEditorPage] Reload after external sync event failed', {
              error: e
            })
          }
        })()
      }
    )

    return () => {
      cancelled = true
      if (typeof unsubscribe === 'function') unsubscribe()
    }
  }, [
    disabled,
    isLoading,
    savePhase,
    applyLoadedEntry,
    onAttachmentRefresh,
    initialStateRef,
    latestContentRef,
    savePhaseRef,
    stateSnapshotRef
  ])

  const reloadRemoteUpdate = useCallback(async () => {
    const api = typeof window !== 'undefined' ? (window as any).api?.diary : undefined
    if (!api?.findByDate) {
      setHasRemoteUpdate(false)
      return
    }
    const snap = stateSnapshotRef.current
    const currentEditorDate = formatLocalDate(snap.selectedDate)
    try {
      const diary = await api.findByDate(currentEditorDate)
      if (diary) {
        applyLoadedEntry(normalizeLoadedDiaryEntry(diary), snap.selectedDate, undefined, true)
      }
      setHasRemoteUpdate(false)
    } catch (e) {
      logger.warn('[useDiaryEditorPage] Manual reload from remote update failed', { error: e })
    }
  }, [applyLoadedEntry, stateSnapshotRef])

  const dismissRemoteUpdate = useCallback(() => {
    setHasRemoteUpdate(false)
  }, [])

  return {
    hasRemoteUpdate,
    clearRemoteUpdate: dismissRemoteUpdate,
    reloadRemoteUpdate,
    dismissRemoteUpdate
  }
}
