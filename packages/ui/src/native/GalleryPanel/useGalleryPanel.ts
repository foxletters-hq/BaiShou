import { useState, useMemo, useEffect, useCallback } from 'react'
import type { NativeScrollEvent, NativeSyntheticEvent } from 'react-native'
import type { SummaryItem } from './gallery-panel.types'
import { parseGalleryDate, type SummaryTab } from './gallery-panel.utils'

const PAGE_STEP = 10
const SCROLL_BOTTOM_THRESHOLD = 24

interface UseGalleryPanelOptions {
  summaries: SummaryItem[]
  onOpen?: (id: string) => void
  onSave?: (id: string, content: string) => Promise<void>
}

interface IndexedSummaryRecord {
  item: SummaryItem
  startTime: number
  yearStr: string | null
}

export function useGalleryPanel({ summaries, onOpen, onSave }: UseGalleryPanelOptions) {
  const [activeTab, setActiveTab] = useState<SummaryTab>('weekly')
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [selectedYear, setSelectedYear] = useState<string>('all')
  const [pageSize, setPageSize] = useState(PAGE_STEP)
  const [isYearPickerOpen, setIsYearPickerOpen] = useState(false)
  const [isEditing, setIsEditing] = useState(false)
  const [editContent, setEditContent] = useState('')
  const [isSaving, setIsSaving] = useState(false)
  const [viewportHeight, setViewportHeight] = useState(0)
  const [contentHeight, setContentHeight] = useState(0)

  // 预解析日期与年份（O(N) 一次遍历，避免筛选与排序比较器中 O(N log N) 重复构建 Date）
  const indexedSummaries = useMemo<IndexedSummaryRecord[]>(
    () =>
      summaries.map((item) => {
        if (!item.startDate) {
          return { item, startTime: 0, yearStr: null }
        }
        const parsed = parseGalleryDate(item.startDate)
        const time = parsed.getTime()
        if (Number.isNaN(time)) {
          return { item, startTime: 0, yearStr: null }
        }
        return {
          item,
          startTime: time,
          yearStr: String(parsed.getFullYear())
        }
      }),
    [summaries]
  )

  const availableYears = useMemo(() => {
    const years = new Set<string>()
    for (const entry of indexedSummaries) {
      if (entry.yearStr) years.add(entry.yearStr)
    }
    return Array.from(years).sort((a, b) => b.localeCompare(a))
  }, [indexedSummaries])

  const filteredAndSortedSummaries = useMemo(() => {
    const matched: IndexedSummaryRecord[] = []
    for (const entry of indexedSummaries) {
      if (entry.item.type !== activeTab) continue
      if (selectedYear !== 'all' && entry.yearStr !== selectedYear) continue
      matched.push(entry)
    }
    matched.sort((a, b) => b.startTime - a.startTime)
    return matched.map((entry) => entry.item)
  }, [indexedSummaries, activeTab, selectedYear])

  const displayedSummaries = useMemo(() => {
    if (activeTab === 'weekly') return filteredAndSortedSummaries.slice(0, pageSize)
    return filteredAndSortedSummaries
  }, [filteredAndSortedSummaries, activeTab, pageSize])

  const selectedSummary = useMemo(() => {
    if (selectedId) {
      const found = filteredAndSortedSummaries.find((s) => String(s.id) === selectedId)
      if (found) return found
    }
    return filteredAndSortedSummaries[0]
  }, [filteredAndSortedSummaries, selectedId])

  useEffect(() => {
    setIsEditing(false)
    setEditContent('')
  }, [selectedSummary?.id, activeTab])

  const totalCount = filteredAndSortedSummaries.length
  const hasMoreWeekly = activeTab === 'weekly' && pageSize < totalCount

  const loadMore = useCallback(() => {
    setPageSize((prev) => (prev < totalCount ? prev + PAGE_STEP : prev))
  }, [totalCount])

  /** 大屏首屏内容撑不满时不会产生 scroll，需主动补页直到可滚动或没有更多 */
  useEffect(() => {
    if (!hasMoreWeekly) return
    if (viewportHeight <= 0 || contentHeight <= 0) return
    if (contentHeight <= viewportHeight + SCROLL_BOTTOM_THRESHOLD) {
      loadMore()
    }
  }, [hasMoreWeekly, viewportHeight, contentHeight, loadMore, displayedSummaries.length])

  const handleTabChange = useCallback((tab: SummaryTab) => {
    setActiveTab(tab)
    setSelectedId(null)
    setPageSize(PAGE_STEP)
    setIsYearPickerOpen(false)
  }, [])

  const handleYearChange = useCallback((year: string) => {
    setSelectedYear(year)
    setSelectedId(null)
    setPageSize(PAGE_STEP)
    setIsYearPickerOpen(false)
  }, [])

  const handleScroll = useCallback(
    (e: NativeSyntheticEvent<NativeScrollEvent>) => {
      if (activeTab !== 'weekly') return
      const { layoutMeasurement, contentOffset, contentSize } = e.nativeEvent
      if (
        layoutMeasurement.height + contentOffset.y >=
        contentSize.height - SCROLL_BOTTOM_THRESHOLD
      ) {
        loadMore()
      }
    },
    [activeTab, loadMore]
  )

  const handleViewportLayout = useCallback((height: number) => {
    setViewportHeight((prev) => (prev === height ? prev : height))
  }, [])

  const handleContentSizeChange = useCallback((height: number) => {
    setContentHeight((prev) => (prev === height ? prev : height))
  }, [])

  const handleSave = useCallback(async () => {
    if (!selectedSummary?.id || !onSave) return
    setIsSaving(true)
    try {
      await onSave(String(selectedSummary.id), editContent)
      setIsEditing(false)
    } finally {
      setIsSaving(false)
    }
  }, [editContent, onSave, selectedSummary?.id])

  const handleCancel = useCallback(() => {
    setIsEditing(false)
    setEditContent('')
  }, [])

  const handleStartInlineEdit = useCallback((content: string) => {
    setEditContent(content)
    setIsEditing(true)
  }, [])

  const handleItemClick = useCallback(
    (id: string) => {
      setSelectedId(id)
      onOpen?.(id)
    },
    [onOpen]
  )

  return {
    activeTab,
    selectedYear,
    isYearPickerOpen,
    setIsYearPickerOpen,
    isEditing,
    editContent,
    setEditContent,
    isSaving,
    availableYears,
    displayedSummaries,
    selectedSummary,
    handleTabChange,
    handleYearChange,
    handleScroll,
    handleViewportLayout,
    handleContentSizeChange,
    handleSave,
    handleCancel,
    handleStartInlineEdit,
    handleItemClick
  }
}
