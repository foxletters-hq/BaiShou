import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import AsyncStorage from '@react-native-async-storage/async-storage'
import type { TFunction } from 'i18next'
import {
  formatBaiShouCloudOperationError,
  type BaiShouCloudFileVersionItemDto
} from '@baishou/shared'
import {
  computeDiaryLineDiff,
  formatHistoryTimestamp,
  type DiaryHistoryPreviewResult,
  type DiaryHistoryVersionItem
} from '@baishou/ui/native'
import type { BaishouContextValue } from '../../providers/BaishouProvider'
import { mobileBaiShouCloudSessionStore } from '../../services/mobile-baishou-cloud-session.store'
import { listMobileCloudFileVersionsByRelPath } from '../../services/mobile-baishou-cloud-versions.service'
import {
  buildMobileMergedDiaryHistoryTimeline,
  previewMobileHistoryVersionItem
} from '../DiaryScreen/diary-history-timeline.util'
import {
  joinDiaryHistoryPosixPath,
  listMobileDiarySnapshots
} from '../DiaryScreen/diary-local-history.util'
import { readDiaryHistoryMaxSnapshotsPreference } from '../DiaryScreen/diary-local-history-manage.util'
import { resolveCurrentJournalDiskHashes } from '../DiaryScreen/diary-local-history-disk.util'
import {
  executeDeleteMobileHistoryVersion,
  executePurgeMobileDiaryHistory,
  executeRestoreMobileHistoryVersion,
  hasPurgeableHistoryVersions,
  isVersionProtectedForDeletion
} from './official-cloud-version-detail.actions'

export type PreviewViewMode = 'preview' | 'diff'

interface ToastLike {
  showSuccess: (msg: string) => void
  showError: (msg: string) => void
}

interface DialogLike {
  confirm: (message: string, title?: string) => Promise<boolean>
}

export function useOfficialCloudVersionDetail(params: {
  services: BaishouContextValue['services']
  vaultName: string
  vaultDirName: string
  vaultKey: string
  relPath: string
  dateKey: string
  displayName: string
  initialDeleted: boolean
  t: TFunction
  toast: ToastLike
  dialog: DialogLike
  onBack: () => void
}) {
  const {
    services,
    vaultName,
    vaultDirName,
    vaultKey,
    relPath,
    dateKey,
    displayName,
    initialDeleted,
    t,
    toast,
    dialog,
    onBack
  } = params

  const [isDeletedEntry, setIsDeletedEntry] = useState(initialDeleted)
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [versions, setVersions] = useState<DiaryHistoryVersionItem[]>([])
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [previewCache, setPreviewCache] = useState<Record<string, DiaryHistoryPreviewResult>>({})
  const [loadingPreview, setLoadingPreview] = useState(false)
  const [previewError, setPreviewError] = useState<string | null>(null)
  const [viewMode, setViewMode] = useState<PreviewViewMode>('preview')
  const [currentDiskContent, setCurrentDiskContent] = useState<string | null>(null)
  const [busyAction, setBusyAction] = useState<'restore' | 'delete' | 'purge' | null>(null)
  const [resolvedLocalVaultKey, setResolvedLocalVaultKey] = useState<string>(vaultKey)

  const previewCacheRef = useRef(previewCache)
  previewCacheRef.current = previewCache
  const reqSeqRef = useRef(0)
  const tRef = useRef(t)
  tRef.current = t

  const timestampLabels = useMemo(
    () => ({
      today: t('diary.today', '今天'),
      yesterday: t('diary.yesterday', '昨天'),
      unknown: t('official_cloud.time_unknown', '未知')
    }),
    [t]
  )

  const candidateVaultKeys = useMemo(() => {
    const keys = [vaultKey]
    if (vaultDirName && vaultDirName !== vaultKey) keys.push(vaultDirName)
    return keys
  }, [vaultDirName, vaultKey])

  const resolveStorageDirs = useCallback(async () => {
    if (!services) return { baseDir: null, syncRoot: null, journalFilePath: null }
    const [baseDir, syncRoot] = await Promise.all([
      services.pathService.getGlobalRegistryDirectory().catch(() => null),
      services.pathService.getRootDirectory().catch(() => null)
    ])
    const journalFilePath =
      syncRoot && relPath ? joinDiaryHistoryPosixPath(syncRoot, relPath) : null
    return { baseDir, syncRoot, journalFilePath }
  }, [relPath, services])

  const loadVersions = useCallback(async () => {
    if (!relPath) {
      setLoading(false)
      return
    }
    const seq = ++reqSeqRef.current
    setLoading(true)
    setLoadError(null)
    try {
      await mobileBaiShouCloudSessionStore.ensureLoaded()
      const session = mobileBaiShouCloudSessionStore.peekCached()
      const subStatus = mobileBaiShouCloudSessionStore.getSubscriptionStatus()
      const canQueryCloud = Boolean(
        session.accessToken &&
        session.dekHex.length === 64 &&
        (subStatus === 'active' || subStatus === 'expired_readonly')
      )

      let cloudVersions: BaiShouCloudFileVersionItemDto[] = []
      let cloudErr: string | null = null
      if (canQueryCloud) {
        try {
          cloudVersions = await listMobileCloudFileVersionsByRelPath(relPath)
        } catch (err: unknown) {
          cloudErr = formatBaiShouCloudOperationError(
            err,
            tRef.current,
            tRef.current('official_cloud.err_versions_query_failed')
          )
        }
      }

      const { baseDir, syncRoot, journalFilePath } = await resolveStorageDirs()
      const diskInfo =
        services && dateKey && journalFilePath
          ? await resolveCurrentJournalDiskHashes({
              fileSystem: services.fileSystem,
              journalFilePath,
              dateKey
            })
          : null
      const diskExists = Boolean(
        diskInfo ||
        (services &&
          journalFilePath &&
          (await services.fileSystem.exists(journalFilePath).catch(() => false)))
      )

      const maxSnapshots = await readDiaryHistoryMaxSnapshotsPreference(AsyncStorage)
      let activeLocalKey = vaultKey
      let localItems: Awaited<ReturnType<typeof listMobileDiarySnapshots>> = []
      if (services && baseDir && dateKey) {
        for (const keyCandidate of candidateVaultKeys) {
          const items = await listMobileDiarySnapshots({
            fileSystem: services.fileSystem,
            baseDir,
            vaultKey: keyCandidate,
            dateStr: dateKey,
            syncRoot,
            journalFilePath,
            maxSnapshots
          })
          if (items.length > 0) {
            localItems = items
            activeLocalKey = keyCandidate
            break
          }
        }
      }

      const merged = buildMobileMergedDiaryHistoryTimeline({
        localItems,
        cloudVersions,
        relPath
      })
      if (seq !== reqSeqRef.current) return

      const hasCloudHead = merged.some((v) => v.isCloudHead || v.isProtectedHead)
      setResolvedLocalVaultKey(activeLocalKey)
      setIsDeletedEntry(!diskExists && !hasCloudHead)
      setCurrentDiskContent(diskInfo?.editorContent ?? null)
      setVersions(merged)
      setPreviewCache({})
      setSelectedId((prev) =>
        prev && merged.some((v) => v.id === prev) ? prev : (merged[0]?.id ?? null)
      )
      if (!diskInfo) setViewMode('preview')
      if (cloudErr && merged.length === 0) setLoadError(cloudErr)
    } catch (err: unknown) {
      if (seq !== reqSeqRef.current) return
      setLoadError(
        formatBaiShouCloudOperationError(
          err,
          tRef.current,
          tRef.current('official_cloud.err_versions_query_failed')
        )
      )
      setVersions([])
    } finally {
      if (seq === reqSeqRef.current) setLoading(false)
    }
  }, [candidateVaultKeys, dateKey, relPath, resolveStorageDirs, services, vaultKey])

  useEffect(() => {
    void loadVersions()
  }, [loadVersions])

  const selectedIndex = useMemo(
    () => versions.findIndex((v) => v.id === selectedId),
    [selectedId, versions]
  )
  const selectedVersion = selectedIndex >= 0 ? versions[selectedIndex]! : null
  const activePreview = selectedVersion ? (previewCache[selectedVersion.id] ?? null) : null

  useEffect(() => {
    if (!selectedVersion || !services) return
    if (previewCacheRef.current[selectedVersion.id]) {
      setPreviewError(null)
      return
    }
    let cancelled = false
    setLoadingPreview(true)
    setPreviewError(null)
    void (async () => {
      try {
        const [{ baseDir, syncRoot, journalFilePath }, maxSnapshots] = await Promise.all([
          resolveStorageDirs(),
          readDiaryHistoryMaxSnapshotsPreference(AsyncStorage)
        ])
        const preview = await previewMobileHistoryVersionItem({
          version: selectedVersion,
          dateKey,
          fileSystem: services.fileSystem,
          baseDir: baseDir ?? '',
          vaultKey: resolvedLocalVaultKey,
          syncRoot,
          journalFilePath,
          maxSnapshots
        })
        if (cancelled) return
        if (preview) {
          setPreviewCache((prev) => ({ ...prev, [selectedVersion.id]: preview }))
        } else {
          setPreviewError(tRef.current('diary.history_preview_empty'))
        }
      } catch (err: unknown) {
        if (cancelled) return
        setPreviewError(
          formatBaiShouCloudOperationError(
            err,
            tRef.current,
            tRef.current('diary.history_load_failed')
          )
        )
      } finally {
        if (!cancelled) setLoadingPreview(false)
      }
    })()
    return () => {
      cancelled = true
    }
  }, [dateKey, resolvedLocalVaultKey, resolveStorageDirs, selectedVersion, services])

  const isSelectedProtected = useMemo(
    () =>
      isVersionProtectedForDeletion({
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
    () => hasPurgeableHistoryVersions(versions, isDeletedEntry),
    [isDeletedEntry, versions]
  )

  const diffLines = useMemo(() => {
    if (viewMode !== 'diff' || !activePreview || currentDiskContent === null) return []
    return computeDiaryLineDiff(currentDiskContent, activePreview.editorContent)
  }, [activePreview, currentDiskContent, viewMode])

  const handleRestoreSelected = async () => {
    if (!selectedVersion || !services) return
    const timeText = formatHistoryTimestamp(selectedVersion.createdAt, timestampLabels)
    const confirmed = await dialog.confirm(
      isDeletedEntry
        ? t(
            'official_cloud.confirm_restore_deleted_version',
            '确定恢复「{{vault}}」中 {{name}}（{{time}}）的日记版本吗？恢复后将重新写入本地并自动同步回云端。',
            { vault: vaultName, name: displayName, time: timeText }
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
      const dirs = await resolveStorageDirs()
      await executeRestoreMobileHistoryVersion({
        services,
        version: selectedVersion,
        isDeletedEntry,
        relPath,
        dateKey,
        resolvedLocalVaultKey,
        ...dirs,
        t
      })
      toast.showSuccess(
        t('official_cloud.toast_version_restored', '历史版本已解密恢复至 {{path}}', {
          path: relPath
        })
      )
      await loadVersions()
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
    if (!selectedVersion || isSelectedProtected || !services) return
    const confirmed = await dialog.confirm(
      t(
        'official_cloud.confirm_delete_single_version',
        '确定彻底删除这一条历史版本吗？删除后将无法找回该时间点快照。'
      ),
      t('diary.history_delete_action', '删除此版本')
    )
    if (!confirmed) return

    setBusyAction('delete')
    try {
      const { baseDir, syncRoot } = await resolveStorageDirs()
      await executeDeleteMobileHistoryVersion({
        services,
        version: selectedVersion,
        dateKey,
        resolvedLocalVaultKey,
        baseDir,
        syncRoot
      })
      toast.showSuccess(t('diary.history_delete_success', '已删除该历史版本'))
      await loadVersions()
    } catch (err: unknown) {
      toast.showError(
        formatBaiShouCloudOperationError(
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
    if (!services || !relPath) return
    const confirmed = await dialog.confirm(
      isDeletedEntry
        ? t(
            'official_cloud.confirm_purge_deleted_diary_history',
            '确定彻底清除「{{name}}」在白守云与本机的全部历史版本吗？该日记已删除，清除后将永久无法找回。',
            { name: displayName }
          )
        : t(
            'official_cloud.confirm_purge_diary_history',
            '确定彻底清除「{{name}}」在白守云与本机的全部历史归档快照吗？当前日记正文不会受影响，清除后不可恢复。',
            { name: displayName }
          ),
      t('official_cloud.btn_purge_all_history', '彻底清除历史')
    )
    if (!confirmed) return

    setBusyAction('purge')
    try {
      const { baseDir, syncRoot } = await resolveStorageDirs()
      await executePurgeMobileDiaryHistory({
        services,
        versions,
        relPath,
        dateKey,
        candidateVaultKeys,
        baseDir,
        syncRoot
      })
      toast.showSuccess(t('official_cloud.toast_history_purged', '已彻底清除该日记的历史版本'))
      if (isDeletedEntry) onBack()
      else await loadVersions()
    } catch (err: unknown) {
      toast.showError(
        formatBaiShouCloudOperationError(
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
    isDeletedEntry,
    loading,
    loadError,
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
    timestampLabels,
    isSelectedProtected,
    canRestoreSelected,
    hasPurgeableHistory,
    diffLines,
    loadVersions,
    handleRestoreSelected,
    handleDeleteSelected,
    handlePurgeAll
  }
}
