import { useCallback, useEffect, useRef, useState } from 'react'
import { normalizeDiaryContentForCompare, type DiaryEditorInitialState } from '@baishou/ui'

const LARGE_DIARY_DIRTY_COMPARE_THRESHOLD = 4096
const LARGE_DIARY_DIRTY_DEBOUNCE_MS = 100

export function useDiaryEditorDirtyState(
  initialStateRef: React.MutableRefObject<DiaryEditorInitialState | null>
) {
  const [content, setContent] = useState('')
  const [isDirty, setIsDirty] = useState(false)
  const latestContentRef = useRef('')
  const isDirtyRef = useRef(false)
  const dirtyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  isDirtyRef.current = isDirty

  const clearDirtyCompareTimer = useCallback(() => {
    if (dirtyTimerRef.current !== null) {
      clearTimeout(dirtyTimerRef.current)
      dirtyTimerRef.current = null
    }
  }, [])

  useEffect(() => clearDirtyCompareTimer, [clearDirtyCompareTimer])

  const syncCleanContent = useCallback(
    (nextContent: string) => {
      clearDirtyCompareTimer()
      latestContentRef.current = nextContent
      isDirtyRef.current = false
      setContent(nextContent)
      setIsDirty(false)
    },
    [clearDirtyCompareTimer]
  )

  const getLatestContent = useCallback(() => latestContentRef.current, [])

  const handleContentChange = useCallback(
    (newContent: string) => {
      latestContentRef.current = newContent
      setContent(newContent)
      const baseline = initialStateRef.current
      if (!baseline) return

      if (newContent === baseline.content) {
        clearDirtyCompareTimer()
        if (isDirtyRef.current) {
          isDirtyRef.current = false
          setIsDirty(false)
        }
        return
      }

      if (newContent.length <= LARGE_DIARY_DIRTY_COMPARE_THRESHOLD) {
        clearDirtyCompareTimer()
        const nextDirty = normalizeDiaryContentForCompare(newContent) !== baseline.normalizedContent
        isDirtyRef.current = nextDirty
        setIsDirty(nextDirty)
        return
      }

      if (!isDirtyRef.current) {
        isDirtyRef.current = true
        setIsDirty(true)
      }
      clearDirtyCompareTimer()
      dirtyTimerRef.current = setTimeout(() => {
        dirtyTimerRef.current = null
        const currentBaseline = initialStateRef.current
        if (!currentBaseline) return
        const nextDirty =
          normalizeDiaryContentForCompare(latestContentRef.current) !==
          currentBaseline.normalizedContent
        isDirtyRef.current = nextDirty
        setIsDirty(nextDirty)
      }, LARGE_DIARY_DIRTY_DEBOUNCE_MS)
    },
    [clearDirtyCompareTimer, initialStateRef]
  )

  return {
    content,
    setContent,
    isDirty,
    setIsDirty,
    latestContentRef,
    getLatestContent,
    clearDirtyCompareTimer,
    syncCleanContent,
    handleContentChange
  }
}
