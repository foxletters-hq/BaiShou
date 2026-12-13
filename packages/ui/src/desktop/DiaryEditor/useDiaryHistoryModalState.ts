import { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import {
  countDiaryNetWords,
  DEFAULT_DIARY_HISTORY_MAX_SNAPSHOTS,
  formatBaiShouCloudOperationError,
  formatLocalDate,
  normalizeDiaryHistoryMaxSnapshots
} from '@baishou/shared'
import { toast } from '../Toast/useToast'
import type { PreviewViewMode } from './DiaryHistoryPreviewPane'
import {
  computeDiaryLineDiff,
  isProtectedCloudHeadVersion,
  isProtectedHistoryVersion,
  type DiaryEditorHistoryManagement,
  type DiaryHistoryPreviewResult,
  type DiaryHistorySettings,
  type DiaryHistoryVersionItem
} from './diary-history.types'

export interface UseDiaryHistoryModalStateParams extends DiaryEditorHistoryManagement {
  isOpen: boolean
  selectedDate: Date
  currentContent: string
  onClose: () => void
  onLoadVersions: (date: Date) => Promise<DiaryHistoryVersionItem[]>
  onPreviewVersion: (
    version: DiaryHistoryVersionItem,
    date: Date
  ) => Promise<DiaryHistoryPreviewResult | null>
  onRestoreVersion: (
    version: DiaryHistoryVersionItem,
    preview: DiaryHistoryPreviewResult,
    date: Date
  ) => Promise<void>
}

export function useDiaryHistoryModalState({
  isOpen,
  selectedDate,
  currentContent,
  onClose,
  onLoadVersions,
  onPreviewVersion,
  onRestoreVersion,
  onGetSettings,
  onUpdateMaxSnapshots,
  onDeleteVersion,
  onDeleteVersions
}: UseDiaryHistoryModalStateParams) {
  const { t } = useTranslation()
  const [versions, setVersions] = useState<DiaryHistoryVersionItem[]>([])
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [isLoadingList, setIsLoadingList] = useState(false)
  const [listError, setListError] = useState<string | null>(null)
  const [isLoadingPreview, setIsLoadingPreview] = useState(false)
  const [previewError, setPreviewError] = useState<string | null>(null)
  const [previewCache, setPreviewCache] = useState<Record<string, DiaryHistoryPreviewResult>>({})
  const [viewMode, setViewMode] = useState<PreviewViewMode>('preview')
  const [confirmingRestore, setConfirmingRestore] = useState(false)
  const [isRestoring, setIsRestoring] = useState(false)
  const [maxSnapshots, setMaxSnapshots] = useState<number>(DEFAULT_DIARY_HISTORY_MAX_SNAPSHOTS)
  const [isUpdatingRetention, setIsUpdatingRetention] = useState(false)
  const [confirmingDelete, setConfirmingDelete] = useState(false)
  const [isDeleting, setIsDeleting] = useState(false)
  const [isBatchMode, setIsBatchMode] = useState(false)
  const [selectedBatchIds, setSelectedBatchIds] = useState<string[]>([])
  const [confirmingBatchDelete, setConfirmingBatchDelete] = useState(false)
  const [isBatchDeleting, setIsBatchDeleting] = useState(false)
  const previewReqSeqRef = useRef(0)

  const dateLabel = useMemo(() => formatLocalDate(selectedDate), [selectedDate])
  const deferredCurrentContent = useDeferredValue(currentContent)
  const currentCharCount = useMemo(
    () => (isOpen ? countDiaryNetWords(currentContent || '') : 0),
    [isOpen, currentContent]
  )
  const isBusy = isRestoring || isDeleting || isBatchDeleting
  const canBatchManage = Boolean(onDeleteVersions || onDeleteVersion)

  const latestRef = useRef({
    selectedDate,
    onClose,
    onLoadVersions,
    onPreviewVersion,
    onGetSettings,
    isBatchMode,
    confirmingBatchDelete,
    isBusy,
    t
  })
  latestRef.current = {
    selectedDate,
    onClose,
    onLoadVersions,
    onPreviewVersion,
    onGetSettings,
    isBatchMode,
    confirmingBatchDelete,
    isBusy,
    t
  }
  const fmtCloudErr = (err: unknown, fb: string) =>
    formatBaiShouCloudOperationError(err, latestRef.current.t, fb)

  const loadPreviewForItem = useCallback(
    async (item: DiaryHistoryVersionItem, cachedMap: Record<string, DiaryHistoryPreviewResult>) => {
      if (cachedMap[item.id]) {
        setPreviewError(null)
        return
      }
      const seq = ++previewReqSeqRef.current
      setIsLoadingPreview(true)
      setPreviewError(null)
      try {
        const preview = await latestRef.current.onPreviewVersion(
          item,
          latestRef.current.selectedDate
        )
        if (previewReqSeqRef.current !== seq) return
        if (!preview) {
          setPreviewError(
            latestRef.current.t('diary.history_preview_empty', '无法读取该历史版本内容')
          )
          return
        }
        setPreviewCache((prev) => ({ ...prev, [item.id]: preview }))
      } catch (err) {
        if (previewReqSeqRef.current !== seq) return
        setPreviewError(fmtCloudErr(err, latestRef.current.t('diary.history_load_failed')))
      } finally {
        if (previewReqSeqRef.current === seq) setIsLoadingPreview(false)
      }
    },
    []
  )

  useEffect(() => {
    if (!isOpen) {
      setConfirmingRestore(false)
      setConfirmingDelete(false)
      setIsBatchMode(false)
      setSelectedBatchIds([])
      setConfirmingBatchDelete(false)
      setIsRestoring(false)
      setIsDeleting(false)
      setIsBatchDeleting(false)
      setViewMode('preview')
      return undefined
    }

    let cancelled = false
    setIsLoadingList(true)
    setListError(null)
    setPreviewError(null)
    setPreviewCache({})
    setSelectedId(null)
    setConfirmingRestore(false)
    setConfirmingDelete(false)
    setIsBatchMode(false)
    setSelectedBatchIds([])
    setConfirmingBatchDelete(false)

    void (async () => {
      try {
        const [items, settings] = await Promise.all([
          latestRef.current.onLoadVersions(latestRef.current.selectedDate),
          latestRef.current.onGetSettings
            ? latestRef.current.onGetSettings().catch((): DiaryHistorySettings | null => null)
            : Promise.resolve(null)
        ])
        if (cancelled) return
        if (settings) setMaxSnapshots(normalizeDiaryHistoryMaxSnapshots(settings.maxSnapshots))
        setVersions(items)
        if (items.length > 0) {
          const first = items[0]!
          setSelectedId(first.id)
          void loadPreviewForItem(first, {})
        }
      } catch (err) {
        if (cancelled) return
        setListError(fmtCloudErr(err, latestRef.current.t('diary.history_load_failed')))
      } finally {
        if (!cancelled) setIsLoadingList(false)
      }
    })()

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || latestRef.current.isBusy) return
      if (latestRef.current.confirmingBatchDelete) {
        setConfirmingBatchDelete(false)
        return
      }
      if (latestRef.current.isBatchMode) {
        setIsBatchMode(false)
        setSelectedBatchIds([])
        return
      }
      latestRef.current.onClose()
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => {
      cancelled = true
      window.removeEventListener('keydown', handleKeyDown)
    }
  }, [isOpen, dateLabel, loadPreviewForItem])

  const selectedIndex = useMemo(
    () => (selectedId ? versions.findIndex((v) => v.id === selectedId) : -1),
    [versions, selectedId]
  )
  const selectedVersion = useMemo(
    () => (selectedIndex >= 0 ? (versions[selectedIndex] ?? null) : null),
    [versions, selectedIndex]
  )
  const isSelectedLatest = selectedIndex === 0 || Boolean(selectedVersion?.isLatest)
  const isSelectedProtected = useMemo(
    () =>
      isProtectedHistoryVersion(selectedVersion, selectedIndex >= 0 ? selectedIndex : undefined),
    [selectedVersion, selectedIndex]
  )
  const deletableVersions = useMemo(
    () => versions.filter((item, index) => !isProtectedHistoryVersion(item, index)),
    [versions]
  )
  const deletableIdSet = useMemo(
    () => new Set(deletableVersions.map((item) => item.id)),
    [deletableVersions]
  )
  const effectiveSelectedBatchSet = useMemo(
    () => new Set(selectedBatchIds.filter((id) => deletableIdSet.has(id))),
    [selectedBatchIds, deletableIdSet]
  )
  const allDeletableSelected =
    deletableVersions.length > 0 && effectiveSelectedBatchSet.size === deletableVersions.length

  const activePreview = selectedId ? (previewCache[selectedId] ?? null) : null

  const applyReloadedVersions = useCallback(
    (
      nextItems: DiaryHistoryVersionItem[],
      preferredId: string | null,
      nextCache: Record<string, DiaryHistoryPreviewResult>
    ) => {
      setVersions(nextItems)
      if (nextItems.length === 0) {
        setSelectedId(null)
        setPreviewError(null)
        return
      }
      const nextTarget =
        (preferredId
          ? nextItems.find(
              (v) =>
                v.id === preferredId ||
                v.cloudVersionId === preferredId ||
                v.localVersionId === preferredId
            )
          : undefined) ?? nextItems[0]!
      setSelectedId(nextTarget.id)
      void loadPreviewForItem(nextTarget, nextCache)
    },
    [loadPreviewForItem]
  )

  const handleSelectVersion = (item: DiaryHistoryVersionItem) => {
    setSelectedId(item.id)
    setConfirmingRestore(false)
    setConfirmingDelete(false)
    void loadPreviewForItem(item, previewCache)
  }

  const handleChangeMaxSnapshots = async (rawNext: number) => {
    if (!onUpdateMaxSnapshots || isUpdatingRetention) return
    const normalized = normalizeDiaryHistoryMaxSnapshots(rawNext)
    setIsUpdatingRetention(true)
    try {
      const saved = await onUpdateMaxSnapshots(normalized)
      const effective = normalizeDiaryHistoryMaxSnapshots(saved?.maxSnapshots ?? normalized)
      setMaxSnapshots(effective)
      const refreshed = await onLoadVersions(selectedDate)
      applyReloadedVersions(refreshed, selectedId, previewCache)
      toast.showSuccess(
        saved?.cloudSyncStatus === 'pending'
          ? t(
              'diary.history_retention_saved_pending',
              '本机历史版本保留上限已设为 {{count}} 份，联网后将自动同步至云端',
              { count: effective }
            )
          : t(
              'diary.history_retention_saved',
              '历史版本保留上限已设为 {{count}} 份（本地与云端共用）',
              {
                count: effective
              }
            )
      )
    } catch (err) {
      toast.showError(fmtCloudErr(err, t('diary.history_load_failed', '读取历史版本失败')))
    } finally {
      setIsUpdatingRetention(false)
    }
  }

  const handleConfirmDelete = async () => {
    if (!selectedVersion || !onDeleteVersion || isBusy) return
    const currentIdx = versions.findIndex((v) => v.id === selectedVersion.id)
    if (currentIdx === 0 || selectedVersion.isLatest) {
      toast.showError(t('diary.history_err_latest_protected', '当前最新版本不可直接删除'))
      return
    }
    if (isProtectedCloudHeadVersion(selectedVersion)) {
      toast.showError(
        t('diary.history_cloud_head_protected', '当前云端在线主文件不可作为历史快照删除')
      )
      return
    }
    const fallbackNeighbor = versions[currentIdx + 1] ?? versions[currentIdx - 1] ?? null
    setIsDeleting(true)
    try {
      await onDeleteVersion(selectedVersion, selectedDate)
      const nextCache = { ...previewCache }
      delete nextCache[selectedVersion.id]
      if (selectedVersion.cloudVersionId) delete nextCache[selectedVersion.cloudVersionId]
      setPreviewCache(nextCache)
      setConfirmingDelete(false)
      setConfirmingRestore(false)
      const refreshed = await onLoadVersions(selectedDate)
      applyReloadedVersions(refreshed, fallbackNeighbor?.id ?? null, nextCache)
      toast.showSuccess(t('diary.history_delete_success', '已删除该历史版本'))
    } catch (err) {
      toast.showError(fmtCloudErr(err, t('diary.history_delete_failed', '删除历史版本失败')))
    } finally {
      setIsDeleting(false)
    }
  }

  const handleEnterBatchMode = () => {
    if (!canBatchManage || deletableVersions.length === 0 || isBusy) return
    setConfirmingRestore(false)
    setConfirmingDelete(false)
    setConfirmingBatchDelete(false)
    setSelectedBatchIds([])
    setIsBatchMode(true)
  }

  const handleExitBatchMode = () => {
    if (isBusy) return
    setConfirmingBatchDelete(false)
    setSelectedBatchIds([])
    setIsBatchMode(false)
  }

  const handleToggleBatchItem = (id: string) => {
    if (isBusy || !deletableIdSet.has(id)) return
    setSelectedBatchIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    )
  }

  const handleToggleSelectAll = () => {
    if (isBusy || deletableVersions.length === 0) return
    if (allDeletableSelected) {
      setSelectedBatchIds([])
    } else {
      setSelectedBatchIds(deletableVersions.map((item) => item.id))
    }
  }

  const handleRequestBatchDelete = () => {
    if (effectiveSelectedBatchSet.size === 0 || isBusy) return
    setConfirmingRestore(false)
    setConfirmingDelete(false)
    setConfirmingBatchDelete(true)
  }

  const handleConfirmBatchDelete = async () => {
    if (!canBatchManage || isBusy) return
    const targets = deletableVersions.filter((item) => effectiveSelectedBatchSet.has(item.id))
    if (targets.length === 0) return

    setIsBatchDeleting(true)
    try {
      if (onDeleteVersions) {
        await onDeleteVersions(targets, selectedDate)
      } else if (onDeleteVersion) {
        for (const target of targets) {
          await onDeleteVersion(target, selectedDate)
        }
      }
      const nextCache = { ...previewCache }
      for (const target of targets) {
        delete nextCache[target.id]
        if (target.cloudVersionId) delete nextCache[target.cloudVersionId]
        if (target.localVersionId) delete nextCache[target.localVersionId]
      }
      setPreviewCache(nextCache)
      setConfirmingBatchDelete(false)
      setSelectedBatchIds([])
      setIsBatchMode(false)
      const keepSelectedId =
        selectedId && !effectiveSelectedBatchSet.has(selectedId) ? selectedId : null
      const refreshed = await onLoadVersions(selectedDate)
      applyReloadedVersions(refreshed, keepSelectedId, nextCache)
      toast.showSuccess(
        t('diary.history_batch_deleted_toast', '已删除 {{count}} 份历史快照', {
          count: targets.length
        })
      )
    } catch (err) {
      toast.showError(fmtCloudErr(err, t('diary.history_delete_failed', '删除历史版本失败')))
    } finally {
      setIsBatchDeleting(false)
    }
  }

  const handleConfirmRestore = async () => {
    if (!selectedVersion || !activePreview || isBusy || isSelectedLatest) return
    setIsRestoring(true)
    try {
      await onRestoreVersion(selectedVersion, activePreview, selectedDate)
      toast.showSuccess(t('diary.history_restore_success', '已恢复到所选历史版本并保存'))
      onClose()
    } catch (err) {
      toast.showError(fmtCloudErr(err, t('diary.history_restore_failed', '恢复历史版本失败')))
    } finally {
      setIsRestoring(false)
    }
  }

  const diffLines = useMemo(() => {
    if (!isOpen || viewMode !== 'diff' || !activePreview) return []
    return computeDiaryLineDiff(deferredCurrentContent || '', activePreview.editorContent)
  }, [isOpen, viewMode, activePreview, deferredCurrentContent])

  return {
    t,
    dateLabel,
    versions,
    selectedId,
    selectedVersion,
    isSelectedLatest,
    isSelectedProtected,
    canBatchManage,
    isBatchMode,
    deletableCount: deletableVersions.length,
    selectedBatchIds: effectiveSelectedBatchSet,
    selectedBatchCount: effectiveSelectedBatchSet.size,
    allDeletableSelected,
    activePreview,
    charDelta: activePreview ? activePreview.charCount - currentCharCount : 0,
    diffLines,
    viewMode,
    setViewMode,
    previewCache,
    isLoadingList,
    listError,
    isLoadingPreview,
    previewError,
    maxSnapshots,
    isUpdatingRetention,
    confirmingRestore,
    setConfirmingRestore,
    isRestoring,
    confirmingDelete,
    setConfirmingDelete,
    isDeleting,
    confirmingBatchDelete,
    setConfirmingBatchDelete,
    isBatchDeleting,
    isBusy,
    handleSelectVersion,
    handleChangeMaxSnapshots,
    handleConfirmDelete,
    handleEnterBatchMode,
    handleExitBatchMode,
    handleToggleBatchItem,
    handleToggleSelectAll,
    handleRequestBatchDelete,
    handleConfirmBatchDelete,
    handleConfirmRestore
  }
}
