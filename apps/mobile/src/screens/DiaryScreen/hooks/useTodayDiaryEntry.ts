import { useCallback, useEffect, useRef, useState } from 'react'
import { AppState } from 'react-native'
import { parseDateStr } from '@baishou/shared'
import type { DiaryService } from '@baishou/core-mobile'
import { formatDiaryDateStr } from '../diary-list-display.util'

export function useTodayDiaryEntry(options: {
  dbReady: boolean
  storageReady: boolean
  vaultRevision: number
  diaryService: DiaryService | undefined
  onDateChanged?: () => void
}) {
  const { dbReady, storageReady, vaultRevision, diaryService, onDateChanged } = options
  const [todayEntry, setTodayEntry] = useState<{ id: number } | null>(null)
  const todayDateKeyRef = useRef(formatDiaryDateStr())
  const todayEntryRequestIdRef = useRef(0)
  const onDateChangedRef = useRef(onDateChanged)
  onDateChangedRef.current = onDateChanged

  const refreshTodayEntry = useCallback(async () => {
    if (!dbReady || !diaryService || !storageReady) return
    const dateKey = formatDiaryDateStr()
    todayDateKeyRef.current = dateKey
    const requestId = ++todayEntryRequestIdRef.current
    try {
      const entry = await diaryService.findByDate(parseDateStr(dateKey))
      if (requestId !== todayEntryRequestIdRef.current) return
      setTodayEntry(entry?.id != null ? { id: entry.id } : null)
    } catch {
      if (requestId !== todayEntryRequestIdRef.current) return
      setTodayEntry(null)
    }
  }, [dbReady, diaryService, storageReady])

  const resolveFreshTodayEntry = useCallback(async () => {
    const dateKey = formatDiaryDateStr()
    let entry = todayDateKeyRef.current === dateKey ? todayEntry : null
    if (diaryService) {
      try {
        const requestId = ++todayEntryRequestIdRef.current
        const fresh = await diaryService.findByDate(parseDateStr(dateKey))
        entry = fresh?.id != null ? { id: fresh.id } : null
        todayDateKeyRef.current = dateKey
        if (requestId === todayEntryRequestIdRef.current) setTodayEntry(entry)
      } catch {
        // 查询失败时沿用当天缓存，避免误开昨天的日记
      }
    }
    return { dateKey, entry }
  }, [diaryService, todayEntry])

  useEffect(() => {
    void refreshTodayEntry()
  }, [refreshTodayEntry, vaultRevision])

  useEffect(() => {
    const subscription = AppState.addEventListener('change', (nextState) => {
      if (nextState !== 'active') return
      const dateKey = formatDiaryDateStr()
      const dateChanged = dateKey !== todayDateKeyRef.current
      void refreshTodayEntry()
      if (dateChanged) onDateChangedRef.current?.()
    })
    return () => subscription.remove()
  }, [refreshTodayEntry])

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined
    const schedule = () => {
      const now = new Date()
      const nextMidnight = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1, 0, 0, 1)
      timer = setTimeout(
        () => {
          const dateKey = formatDiaryDateStr()
          const dateChanged = dateKey !== todayDateKeyRef.current
          void refreshTodayEntry()
          if (dateChanged) onDateChangedRef.current?.()
          schedule()
        },
        Math.max(1000, nextMidnight.getTime() - now.getTime())
      )
    }
    schedule()
    return () => {
      if (timer) clearTimeout(timer)
    }
  }, [refreshTodayEntry])

  return { todayEntry, refreshTodayEntry, resolveFreshTodayEntry }
}
