import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { TFunction } from 'i18next'
import {
  formatBaiShouCloudOperationError,
  isCloudHeadCompositeOrVersionId,
  isRealLocalCalendarDate,
  type VaultDiaryHistoryEntry
} from '@baishou/shared'
import {
  computeDiaryLineDiff,
  formatHistoryTimestamp,
  type DiaryHistoryPreviewResult,
  type DiaryHistoryVersionItem
} from '@baishou/ui'
import {
  getDesktopCloudRestartRequiredMessage,
  invokeBaiShouCloudIpc,
  isBaiShouCloudStaleMainBridgeError
} from './official-cloud-ipc.util'
import {
  extractRawCloudVersionId,
  isTimeMachineVersionProtected,
  mapLegacyCloudVersionsToTimeline,
  requestTimeMachineVersionPreview,
  useOfficialCloudVersionsIndex
} from './useOfficialCloudVersionsIndex'

export { isTimeMachineVersionProtected }
export type TimeMachineFilterMode = 'all' | 'deleted'
export type TimeMachinePreviewMode = 'preview' | 'diff'

interface ToastLike {
  showSuccess: (msg: string) => void
  showError: (msg: string) => void
}

interface DialogLike {
  confirm: (message: string, title?: string) => Promise<boolean>
}

export function useOfficialCloudTimeMachine(params: {
  isOpen: boolean
  canAccessVersions: boolean
  t: TFunction
  toast: ToastLike
  dialog: DialogLike
  onVersionRestored?: () => void
}) {
  const { isOpen, canAccessVersions, t, toast, dialog, onVersionRestored } = params
  const tRef = useRef(t)
  tRef.current = t
  const toastRef = useRef(toast)
  toastRef.current = toast

  const indexState = useOfficialCloudVersionsIndex({
    isOpen,
    canAccessVersions,
    t,
    toast
  })

  const [activeEntry, setActiveEntry] = useState<VaultDiaryHistoryEntry | null>(null)
  const [isDeletedEntry, setIsDeletedEntry] = useState(false)
  const [loadingDetail, setLoadingDetail] = useState(false)
  const [detailError, setDetailError] = useState<string | null>(null)
  const [versions, setVersions] = useState<DiaryHistoryVersionItem[]>([])
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [previewCache, setPreviewCache] = useState<Record<string, DiaryHistoryPreviewResult>>({})
  const [loadingPreview, setLoadingPreview] = useState(false)
  const [previewError, setPreviewError] = useState<string | null>(null)
  const [viewMode, setViewMode] = useState<TimeMachinePreviewMode>('preview')
  const [currentDiskContent, setCurrentDiskContent] = useState<string | null>(null)
  const [busyAction, setBusyAction] = useState<'restore' | 'delete' | 'purge' | null>(null)
  const [isConfirming, setIsConfirming] = useState(false)

  const confirmWithGuard = useCallback(
    async (message: string, title?: string) => {
      setIsConfirming(true)
      try {
        return await dialog.confirm(message, title)
      } finally {
        setIsConfirming(false)
      }
    },
    [dialog]
  )

  const detailSeqRef = useRef(0)
  const previewCacheRef = useRef(previewCache)
  previewCacheRef.current = previewCache

  const timestampLabels = useMemo(
    () => ({
      today: t('diary.today', '今天'),
      yesterday: t('diary.yesterday', '昨天')
    }),
    [t]
  )

  useEffect(() => {
    if (!isOpen) setActiveEntry(null)
  }, [isOpen])

  const loadEntryVersions = useCallback(async (entry: VaultDiaryHistoryEntry) => {
    const seq = ++detailSeqRef.current
    setLoadingDetail(true)
    setDetailError(null)
    setPreviewError(null)

    try {
      try {
        const res = await invokeBaiShouCloudIpc<
          Awaited<ReturnType<BaiShouCloudAPI['listTimeMachineVersions']>>
        >('listTimeMachineVersions', 'baishouCloud:listTimeMachineVersions', {
          vaultKey: entry.vaultKey,
          vaultDirName: entry.vaultDirName,
          vaultName: entry.vaultName,
          relPath: entry.relPath,
          dateKey: entry.dateKey
        })
        if (seq !== detailSeqRef.current) return
        setIsDeletedEntry(res.isDeletedEntry)
        setCurrentDiskContent(res.currentDiskContent)
        setVersions(res.versions)
        setPreviewCache({})
        setSelectedId((prev) =>
          prev && res.versions.some((v) => v.id === prev) ? prev : (res.versions[0]?.id ?? null)
        )
        if (res.currentDiskContent === null) setViewMode('preview')
        if (res.cloudError && res.versions.length === 0) {
          const friendly = formatBaiShouCloudOperationError(
            new Error(res.cloudError),
            tRef.current,
            tRef.current('official_cloud.err_versions_query_failed')
          )
          setDetailError(friendly)
          toastRef.current.showError(friendly)
        }
        return
      } catch (err: unknown) {
        if (!isBaiShouCloudStaleMainBridgeError(err)) throw err
      }

      const cloudList = await window.api.baishouCloud.listCloudFileVersions(entry.relPath)
      if (seq !== detailSeqRef.current) return
      const merged = mapLegacyCloudVersionsToTimeline(entry.relPath, cloudList)
      const hasCloudHead = merged.some(
        (v) =>
          Boolean(v.isCloudHead) ||
          isCloudHeadCompositeOrVersionId(v.id) ||
          Boolean(v.cloudVersionId && isCloudHeadCompositeOrVersionId(v.cloudVersionId))
      )
      setIsDeletedEntry(Boolean(entry.isDeleted) && !hasCloudHead)
      setCurrentDiskContent(null)
      setViewMode('preview')
      setVersions(merged)
      setPreviewCache({})
      setSelectedId(merged[0]?.id ?? null)
    } catch (err: unknown) {
      if (seq !== detailSeqRef.current) return
      const friendly = formatBaiShouCloudOperationError(
        err,
        tRef.current,
        tRef.current('official_cloud.err_versions_query_failed')
      )
      setDetailError(friendly)
      setVersions([])
      toastRef.current.showError(friendly)
    } finally {
      if (seq === detailSeqRef.current) setLoadingDetail(false)
    }
  }, [])

  const openEntryDetail = useCallback(
    (entry: VaultDiaryHistoryEntry) => {
      setActiveEntry(entry)
      setIsDeletedEntry(entry.isDeleted)
      setVersions([])
      setSelectedId(null)
      setPreviewCache({})
      setCurrentDiskContent(null)
      setViewMode('preview')
      void loadEntryVersions(entry)
    },
    [loadEntryVersions]
  )

  const closeEntryDetail = useCallback(() => {
    detailSeqRef.current += 1
    setActiveEntry(null)
    setDetailError(null)
    setPreviewError(null)
  }, [])

  const selectedIndex = useMemo(
    () => versions.findIndex((v) => v.id === selectedId),
    [selectedId, versions]
  )
  const selectedVersion = selectedIndex >= 0 ? versions[selectedIndex]! : null
  const activePreview = selectedVersion ? (previewCache[selectedVersion.id] ?? null) : null

  useEffect(() => {
    if (!activeEntry || !selectedVersion) return
    if (previewCacheRef.current[selectedVersion.id]) {
      setPreviewError(null)
      return
    }

    let cancelled = false
    setLoadingPreview(true)
    setPreviewError(null)
    const validDateKey =
      activeEntry.dateKey && isRealLocalCalendarDate(activeEntry.dateKey)
        ? activeEntry.dateKey
        : null

    void requestTimeMachineVersionPreview({
      entry: activeEntry,
      validDateKey,
      version: selectedVersion
    })
      .then((outcome) => {
        if (cancelled) return
        if (outcome.kind === 'stale_main') {
          setPreviewError(
            ((t) =>
              t(
                'official_cloud.err_versions_restart_for_preview',
                '主进程接口已更新，请重启桌面端应用以加载完整预览'
              ))(tRef.current)
          )
          return
        }
        if (outcome.result) {
          setPreviewCache((prev) => ({ ...prev, [selectedVersion.id]: outcome.result! }))
        } else {
          setPreviewError(
            ((t) => t('diary.history_preview_empty', '无法读取该历史版本内容'))(tRef.current)
          )
        }
      })
      .catch((err: unknown) => {
        if (cancelled) return
        setPreviewError(
          formatBaiShouCloudOperationError(
            err,
            tRef.current,
            ((t) => t('diary.history_load_failed', '加载历史快照失败'))(tRef.current)
          )
        )
      })
      .finally(() => {
        if (!cancelled) setLoadingPreview(false)
      })

    return () => {
      cancelled = true
    }
  }, [activeEntry, selectedVersion])

  const isSelectedProtected = useMemo(
    () =>
      isTimeMachineVersionProtected({
        version: selectedVersion,
        index: selectedIndex,
        isDeletedEntry
      }),
    [isDeletedEntry, selectedIndex, selectedVersion]
  )
  const canRestoreSelected = Boolean(
    selectedVersion && (isDeletedEntry || currentDiskContent === null || selectedIndex !== 0)
  )
  const hasPurgeableHistory = useMemo(
    () =>
      versions.some(
        (v, idx) => !isTimeMachineVersionProtected({ version: v, index: idx, isDeletedEntry })
      ),
    [isDeletedEntry, versions]
  )
  const diffLines = useMemo(() => {
    if (viewMode !== 'diff' || !activePreview || currentDiskContent === null) return []
    return computeDiaryLineDiff(currentDiskContent, activePreview.editorContent)
  }, [activePreview, currentDiskContent, viewMode])

  const handleRestoreSelected = async () => {
    if (!activeEntry || !selectedVersion) return
    const timeText = formatHistoryTimestamp(selectedVersion.createdAt, new Date(), timestampLabels)
    const confirmed = await confirmWithGuard(
      isDeletedEntry
        ? t(
            'official_cloud.confirm_restore_deleted_version',
            '确定恢复「{{vault}}」中 {{name}}（{{time}}）的日记版本吗？恢复后将重新写入本地并自动同步回云端。',
            { vault: activeEntry.vaultName, name: activeEntry.displayName, time: timeText }
          )
        : t(
            'official_cloud.confirm_restore_version',
            '确定将该日记恢复至 {{time}} 的历史版本吗？当前本地文件会自动备份。',
            { time: timeText }
          ),
      t('official_cloud.versions_page_title', '历史版本时光机')
    )
    if (!confirmed) return

    setBusyAction('restore')
    try {
      let res: { restoredRelPath: string; localFilePath: string; sizeBytes: number }
      try {
        res = await invokeBaiShouCloudIpc<
          Awaited<ReturnType<BaiShouCloudAPI['restoreTimeMachineVersion']>>
        >('restoreTimeMachineVersion', 'baishouCloud:restoreTimeMachineVersion', {
          vaultKey: activeEntry.vaultKey,
          vaultDirName: activeEntry.vaultDirName,
          vaultName: activeEntry.vaultName,
          relPath: activeEntry.relPath,
          dateKey: activeEntry.dateKey,
          versionId: selectedVersion.id,
          localVersionId: selectedVersion.localVersionId,
          cloudVersionId: selectedVersion.cloudVersionId,
          isDeletedEntry
        })
      } catch (err: unknown) {
        if (!isBaiShouCloudStaleMainBridgeError(err)) throw err
        res = await window.api.baishouCloud.restoreCloudFileVersion({
          relPath: activeEntry.relPath,
          versionId:
            extractRawCloudVersionId(selectedVersion.cloudVersionId ?? selectedVersion.id) ??
            selectedVersion.id
        })
      }

      toast.showSuccess(
        t('official_cloud.toast_version_restored', '历史版本已解密恢复至 {{path}}', {
          path: res.restoredRelPath
        })
      )
      onVersionRestored?.()
      await Promise.all([
        loadEntryVersions(activeEntry),
        indexState.loadHistoryIndex({ silent: true })
      ])
    } catch (err: unknown) {
      toast.showError(
        formatBaiShouCloudOperationError(
          err,
          t,
          t('official_cloud.err_versions_restore_failed', '恢复历史版本失败，请稍后重试')
        )
      )
    } finally {
      setBusyAction(null)
    }
  }

  const handleDeleteSelected = async () => {
    if (!activeEntry || !selectedVersion || isSelectedProtected) return
    const confirmed = await confirmWithGuard(
      t(
        'official_cloud.confirm_delete_single_version',
        '确定彻底删除这一条历史版本吗？删除后将无法找回该时间点快照。'
      ),
      t('diary.history_delete_action', '删除此版本')
    )
    if (!confirmed) return

    setBusyAction('delete')
    try {
      await invokeBaiShouCloudIpc(
        'deleteTimeMachineVersion',
        'baishouCloud:deleteTimeMachineVersion',
        {
          vaultKey: activeEntry.vaultKey,
          vaultDirName: activeEntry.vaultDirName,
          vaultName: activeEntry.vaultName,
          relPath: activeEntry.relPath,
          dateKey: activeEntry.dateKey,
          versionId: selectedVersion.id,
          localVersionId: selectedVersion.localVersionId,
          cloudVersionId: selectedVersion.cloudVersionId,
          isDeletedEntry
        }
      )
      toast.showSuccess(t('diary.history_delete_success', '已删除该历史版本'))
      await Promise.all([
        loadEntryVersions(activeEntry),
        indexState.loadHistoryIndex({ silent: true })
      ])
    } catch (err: unknown) {
      toast.showError(
        isBaiShouCloudStaleMainBridgeError(err)
          ? getDesktopCloudRestartRequiredMessage(t)
          : formatBaiShouCloudOperationError(
              err,
              t,
              t('diary.history_delete_failed', '删除历史版本失败')
            )
      )
    } finally {
      setBusyAction(null)
    }
  }

  const handlePurgeAll = async () => {
    if (!activeEntry) return
    const confirmed = await confirmWithGuard(
      isDeletedEntry
        ? t(
            'official_cloud.confirm_purge_deleted_diary_history',
            '确定彻底清除「{{name}}」在白守云与本机的全部历史版本吗？该日记已删除，清除后将永久无法找回。',
            { name: activeEntry.displayName }
          )
        : t(
            'official_cloud.confirm_purge_diary_history',
            '确定彻底清除「{{name}}」在白守云与本机的全部历史归档快照吗？当前日记正文不会受影响，清除后不可恢复。',
            { name: activeEntry.displayName }
          ),
      t('official_cloud.btn_purge_all_history', '彻底清除历史')
    )
    if (!confirmed) return

    setBusyAction('purge')
    try {
      const archivedCloudVersionIds = versions
        .map((v) => extractRawCloudVersionId(v.cloudVersionId ?? v.id))
        .filter((id): id is string => Boolean(id && !isCloudHeadCompositeOrVersionId(id)))
      await invokeBaiShouCloudIpc(
        'purgeTimeMachineHistory',
        'baishouCloud:purgeTimeMachineHistory',
        {
          vaultKey: activeEntry.vaultKey,
          vaultDirName: activeEntry.vaultDirName,
          vaultName: activeEntry.vaultName,
          relPath: activeEntry.relPath,
          dateKey: activeEntry.dateKey,
          archivedCloudVersionIds
        }
      )
      toast.showSuccess(t('official_cloud.toast_history_purged', '已彻底清除该日记的历史版本'))
      if (isDeletedEntry) {
        closeEntryDetail()
        await indexState.loadHistoryIndex({ silent: true })
      } else {
        await Promise.all([
          loadEntryVersions(activeEntry),
          indexState.loadHistoryIndex({ silent: true })
        ])
      }
    } catch (err: unknown) {
      toast.showError(
        isBaiShouCloudStaleMainBridgeError(err)
          ? getDesktopCloudRestartRequiredMessage(t)
          : formatBaiShouCloudOperationError(
              err,
              t,
              t('official_cloud.err_history_purge_failed', '彻底清除历史版本失败，请稍后重试')
            )
      )
    } finally {
      setBusyAction(null)
    }
  }

  return {
    ...indexState,
    activeEntry,
    isDeletedEntry,
    loadingDetail,
    detailError,
    versions,
    selectedId,
    setSelectedId,
    selectedVersion,
    activePreview,
    loadingPreview,
    previewError,
    viewMode,
    setViewMode,
    currentDiskContent,
    busyAction,
    isConfirming,
    timestampLabels,
    isSelectedProtected,
    canRestoreSelected,
    hasPurgeableHistory,
    diffLines,
    loadEntryVersions,
    openEntryDetail,
    closeEntryDetail,
    handleRestoreSelected,
    handleDeleteSelected,
    handlePurgeAll
  }
}
