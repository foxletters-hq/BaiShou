import { useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import {
  countDiaryNetWords,
  formatBaiShouCloudOperationError,
  formatLocalDate,
  normalizeDiaryHistoryMaxSnapshots
} from '@baishou/shared'
import { ToastContext } from '../Toast/toast-context'
import {
  isProtectedHistoryVersionItem,
  pickAdjacentVersionIdAfterRemoval,
  type DiaryHistoryPreviewResult,
  type DiaryHistoryRetentionUpdateResult,
  type DiaryHistoryVersionItem
} from './diary-history.types'
import {
  collectSelectableBatchIds,
  executeBatchDeleteVersions,
  filterDeletableHistoryVersionItems,
  pruneStaleBatchSelectionIds,
  resolveSelectedBatchVersions,
  toggleBatchSelectionId
} from './diary-history-batch.util'
import type { DiaryHistoryViewMode } from './DiaryHistoryPreviewPane'

export interface UseNativeDiaryHistoryModalStateOptions {
  visible: boolean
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
  onChangeMaxSnapshots?: (
    nextMax: number
  ) => Promise<DiaryHistoryRetentionUpdateResult | void> | DiaryHistoryRetentionUpdateResult | void
  onDeleteVersion?: (version: DiaryHistoryVersionItem, date: Date) => Promise<void>
  onDeleteVersions?: (versions: DiaryHistoryVersionItem[], date: Date) => Promise<void>
}

export function useNativeDiaryHistoryModalState(options: UseNativeDiaryHistoryModalStateOptions) {
  const {
    visible,
    selectedDate,
    currentContent,
    onClose,
    onLoadVersions,
    onPreviewVersion,
    onRestoreVersion,
    onChangeMaxSnapshots,
    onDeleteVersion,
    onDeleteVersions
  } = options

  const { t } = useTranslation()
  const toast = useContext(ToastContext)

  const [versions, setVersions] = useState<DiaryHistoryVersionItem[]>([])
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [isLoadingList, setIsLoadingList] = useState(false)
  const [listError, setListError] = useState<string | null>(null)
  const [isLoadingPreview, setIsLoadingPreview] = useState(false)
  const [previewError, setPreviewError] = useState<string | null>(null)
  const [previewCache, setPreviewCache] = useState<Record<string, DiaryHistoryPreviewResult>>({})
  const [viewMode, setViewMode] = useState<DiaryHistoryViewMode>('preview')
  const [confirmingRestore, setConfirmingRestore] = useState(false)
  const [isRestoring, setIsRestoring] = useState(false)
  const [confirmingDelete, setConfirmingDelete] = useState(false)
  const [isDeleting, setIsDeleting] = useState(false)
  const [isSavingRetention, setIsSavingRetention] = useState(false)
  const [isBatchMode, setIsBatchMode] = useState(false)
  const [selectedBatchIds, setSelectedBatchIds] = useState<Set<string>>(() => new Set())
  const [batchDeleteConfirmVisible, setBatchDeleteConfirmVisible] = useState(false)
  const [isBatchDeleting, setIsBatchDeleting] = useState(false)
  const previewReqSeqRef = useRef(0)

  const dateLabel = useMemo(() => formatLocalDate(selectedDate), [selectedDate])
  const currentCharCount = useMemo(() => countDiaryNetWords(currentContent || ''), [currentContent])
  const timestampLabels = useMemo(
    () => ({
      today: t('diary.today', '今天'),
      yesterday: t('diary.yesterday', '昨天')
    }),
    [t]
  )

  const latestRef = useRef({ selectedDate, onLoadVersions, onPreviewVersion, t })
  latestRef.current = { selectedDate, onLoadVersions, onPreviewVersion, t }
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
          setPreviewError(latestRef.current.t('diary.history_load_failed', '读取历史版本失败'))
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

  const reloadVersionsAfterMutation = useCallback(
    async (
      nextCache: Record<string, DiaryHistoryPreviewResult>,
      preferredId: string | null,
      fallbackIndex: number
    ) => {
      const items = await latestRef.current.onLoadVersions(latestRef.current.selectedDate)
      setVersions(items)
      setSelectedBatchIds((prev) => pruneStaleBatchSelectionIds(prev, items))
      const keepId =
        preferredId && items.some((v) => v.id === preferredId)
          ? preferredId
          : pickAdjacentVersionIdAfterRemoval(items, fallbackIndex)
      setSelectedId(keepId)
      if (keepId) {
        const nextTarget = items.find((v) => v.id === keepId)
        if (nextTarget) void loadPreviewForItem(nextTarget, nextCache)
      } else {
        setPreviewError(null)
      }
    },
    [loadPreviewForItem]
  )

  useEffect(() => {
    if (!visible) {
      setConfirmingRestore(false)
      setConfirmingDelete(false)
      setIsRestoring(false)
      setIsDeleting(false)
      setIsBatchMode(false)
      setSelectedBatchIds(new Set())
      setBatchDeleteConfirmVisible(false)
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
    setSelectedBatchIds(new Set())
    setBatchDeleteConfirmVisible(false)

    void (async () => {
      try {
        const items = await latestRef.current.onLoadVersions(latestRef.current.selectedDate)
        if (cancelled) return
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

    return () => {
      cancelled = true
    }
  }, [visible, dateLabel, loadPreviewForItem])

  const selectedIndex = useMemo(
    () => versions.findIndex((v) => v.id === selectedId),
    [versions, selectedId]
  )
  const selectedVersion = selectedIndex >= 0 ? (versions[selectedIndex] ?? null) : null
  const isSelectedLatest = selectedIndex === 0 || Boolean(selectedVersion?.isLatest)
  const activePreview = selectedId ? (previewCache[selectedId] ?? null) : null
  const isModalBusy = isRestoring || isDeleting || isBatchDeleting
  const canBatchManage = Boolean(onDeleteVersions || onDeleteVersion)

  const deletableCount = useMemo(
    () => filterDeletableHistoryVersionItems(versions).length,
    [versions]
  )
  const selectedBatchVersions = useMemo(
    () => resolveSelectedBatchVersions(versions, selectedBatchIds),
    [versions, selectedBatchIds]
  )
  const selectedBatchCount = selectedBatchVersions.length
  const allDeletableSelected = deletableCount > 0 && selectedBatchCount === deletableCount

  const handleSelectVersion = useCallback(
    (item: DiaryHistoryVersionItem) => {
      setSelectedId(item.id)
      setConfirmingRestore(false)
      setConfirmingDelete(false)
      void loadPreviewForItem(item, previewCache)
    },
    [loadPreviewForItem, previewCache]
  )

  const handleConfirmRestore = async () => {
    if (!selectedVersion || !activePreview || isModalBusy || isSelectedLatest) return
    setIsRestoring(true)
    try {
      await onRestoreVersion(selectedVersion, activePreview, selectedDate)
      toast?.showSuccess(
        t('diary.history_restore_success', '已恢复到所选历史版本（恢复前内容已自动留存快照）')
      )
      onClose()
    } catch (err) {
      toast?.showError(fmtCloudErr(err, t('diary.history_restore_failed', '恢复历史版本失败')))
    } finally {
      setIsRestoring(false)
    }
  }

  const handleChangeRetention = async (nextRaw: number) => {
    if (!onChangeMaxSnapshots || isSavingRetention || isModalBusy) return
    const nextMax = normalizeDiaryHistoryMaxSnapshots(nextRaw)
    setIsSavingRetention(true)
    try {
      const saved = await onChangeMaxSnapshots(nextMax)
      const effective = normalizeDiaryHistoryMaxSnapshots(saved?.maxSnapshots ?? nextMax)
      await reloadVersionsAfterMutation(previewCache, selectedId, 0)
      toast?.showSuccess(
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
      toast?.showError(fmtCloudErr(err, t('diary.history_load_failed', '读取历史版本失败')))
    } finally {
      setIsSavingRetention(false)
    }
  }

  const handleConfirmDelete = async () => {
    if (!selectedVersion || !onDeleteVersion || isModalBusy) return
    if (isProtectedHistoryVersionItem(selectedVersion, selectedIndex)) {
      const isCurrentProtected =
        isSelectedLatest ||
        selectedVersion.id === 'local:current' ||
        selectedVersion.localVersionId === 'local:current'
      toast?.showWarning(
        isCurrentProtected
          ? t('diary.history_err_latest_protected', '当前最新版本不可直接删除')
          : t('diary.history_cloud_head_protected', '当前云端在线主文件不可作为历史快照删除')
      )
      setConfirmingDelete(false)
      return
    }
    const removedIdx = selectedIndex >= 0 ? selectedIndex : 0
    setIsDeleting(true)
    try {
      await onDeleteVersion(selectedVersion, selectedDate)
      const nextCache = { ...previewCache }
      delete nextCache[selectedVersion.id]
      if (selectedVersion.cloudVersionId) delete nextCache[selectedVersion.cloudVersionId]
      setPreviewCache(nextCache)
      setConfirmingDelete(false)
      await reloadVersionsAfterMutation(nextCache, null, removedIdx)
      toast?.showSuccess(t('diary.history_delete_success', '已删除该历史版本'))
    } catch (err) {
      toast?.showError(fmtCloudErr(err, t('diary.history_delete_failed', '删除历史版本失败')))
    } finally {
      setIsDeleting(false)
    }
  }

  const handleEnterBatchMode = () => {
    if (!canBatchManage || isModalBusy || deletableCount === 0) return
    setConfirmingRestore(false)
    setConfirmingDelete(false)
    setBatchDeleteConfirmVisible(false)
    setSelectedBatchIds(new Set())
    setIsBatchMode(true)
  }

  const handleExitBatchMode = () => {
    if (isBatchDeleting) return
    setIsBatchMode(false)
    setSelectedBatchIds(new Set())
    setBatchDeleteConfirmVisible(false)
  }

  const handleToggleBatchSelect = (item: DiaryHistoryVersionItem, index: number) => {
    if (isProtectedHistoryVersionItem(item, index)) {
      handleSelectVersion(item)
      return
    }
    setSelectedBatchIds((prev) => toggleBatchSelectionId(prev, item, index))
  }

  const handleToggleSelectAll = () => {
    if (isModalBusy || deletableCount === 0) return
    setSelectedBatchIds((prev) => {
      const valid = resolveSelectedBatchVersions(versions, prev)
      return valid.length === deletableCount ? new Set() : collectSelectableBatchIds(versions)
    })
  }

  const handleRequestBatchDelete = () => {
    if (!canBatchManage || isModalBusy || selectedBatchCount === 0) return
    setBatchDeleteConfirmVisible(true)
  }

  const handleCancelBatchDelete = () => {
    if (!isBatchDeleting) setBatchDeleteConfirmVisible(false)
  }

  const handleConfirmBatchDelete = async () => {
    if (!canBatchManage || isModalBusy) return
    if (selectedBatchVersions.length === 0) {
      setBatchDeleteConfirmVisible(false)
      return
    }
    const fallbackIndex = selectedIndex >= 0 ? selectedIndex : 0
    setIsBatchDeleting(true)
    try {
      const deleted = await executeBatchDeleteVersions({
        versions: selectedBatchVersions,
        date: selectedDate,
        onDeleteVersions,
        onDeleteVersion
      })
      const nextCache = { ...previewCache }
      const deletedIds = new Set<string>()
      for (const ver of deleted) {
        deletedIds.add(ver.id)
        delete nextCache[ver.id]
        if (ver.cloudVersionId) delete nextCache[ver.cloudVersionId]
      }
      setPreviewCache(nextCache)
      setSelectedBatchIds(new Set())
      setBatchDeleteConfirmVisible(false)
      setConfirmingDelete(false)
      setIsBatchMode(false)
      const preferredNextId = selectedId && !deletedIds.has(selectedId) ? selectedId : null
      await reloadVersionsAfterMutation(nextCache, preferredNextId, fallbackIndex)
      toast?.showSuccess(
        t('diary.history_batch_deleted_toast', '已删除 {{count}} 份历史快照', {
          count: deleted.length
        })
      )
    } catch (err) {
      toast?.showError(fmtCloudErr(err, t('diary.history_delete_failed', '删除历史版本失败')))
    } finally {
      setIsBatchDeleting(false)
    }
  }

  return {
    dateLabel,
    versions,
    selectedId,
    selectedVersion,
    isSelectedLatest,
    activePreview,
    isLoadingList,
    listError,
    isLoadingPreview,
    previewError,
    previewCache,
    viewMode,
    setViewMode,
    confirmingRestore,
    setConfirmingRestore,
    isRestoring,
    confirmingDelete,
    setConfirmingDelete,
    isDeleting,
    isSavingRetention,
    isModalBusy,
    currentCharCount,
    timestampLabels,
    isBatchMode,
    selectedBatchIds,
    selectedBatchCount,
    deletableCount,
    allDeletableSelected,
    batchDeleteConfirmVisible,
    isBatchDeleting,
    canBatchManage,
    handleSelectVersion,
    handleConfirmRestore,
    handleChangeRetention,
    handleConfirmDelete,
    handleEnterBatchMode,
    handleExitBatchMode,
    handleToggleBatchSelect,
    handleToggleSelectAll,
    handleRequestBatchDelete,
    handleCancelBatchDelete,
    handleConfirmBatchDelete
  }
}
