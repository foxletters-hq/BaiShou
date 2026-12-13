import { useCallback, useMemo } from 'react'
import { DEFAULT_DIARY_HISTORY_MAX_SNAPSHOTS, formatLocalDate } from '@baishou/shared'
import type {
  DiaryEditorHistoryManagement,
  DiaryHistoryPreviewResult,
  DiaryHistorySettings,
  DiaryHistoryVersionItem
} from '@baishou/ui'

interface RendererDiaryHistoryBridge {
  getHistorySettings?: () => Promise<DiaryHistorySettings>
  setHistorySettings?: (args: { maxSnapshots: number }) => Promise<DiaryHistorySettings>
  listHistory?: (dateStr: string) => Promise<DiaryHistoryVersionItem[]>
  previewHistory?: (args: {
    dateStr: string
    versionId: string
    localVersionId?: string
    cloudVersionId?: string
  }) => Promise<DiaryHistoryPreviewResult | null>
  deleteHistory?: (args: {
    dateStr: string
    versionId: string
    localVersionId?: string
    cloudVersionId?: string
  }) => Promise<unknown>
  batchDeleteHistory?: (args: {
    dateStr: string
    items: Array<{
      versionId: string
      localVersionId?: string
      cloudVersionId?: string
    }>
  }) => Promise<unknown>
  restoreHistory?: (args: {
    dateStr: string
    versionId: string
    localVersionId?: string
    cloudVersionId?: string
    currentDraft?: {
      content?: string
      weather?: string
      mood?: string
      isFavorite?: boolean
    }
  }) => Promise<unknown>
}

function getDiaryHistoryBridge(): RendererDiaryHistoryBridge | undefined {
  if (typeof window === 'undefined') return undefined
  const win = window as unknown as { api?: { diary?: RendererDiaryHistoryBridge } }
  return win.api?.diary
}

export interface UseDiaryEditorHistoryOptions {
  getCurrentDraft: () => {
    content: string
    weather: string
    mood: string
    isFavorite: boolean
  }
  onApplyRestoredEntry: (
    restoredRaw: unknown,
    fallbackPreview: DiaryHistoryPreviewResult,
    date: Date
  ) => void
}

export function useDiaryEditorHistory({
  getCurrentDraft,
  onApplyRestoredEntry
}: UseDiaryEditorHistoryOptions) {
  const handleLoadHistoryVersions = useCallback(
    async (date: Date): Promise<DiaryHistoryVersionItem[]> => {
      const api = getDiaryHistoryBridge()
      if (!api?.listHistory) return []
      const items = await api.listHistory(formatLocalDate(date))
      return Array.isArray(items) ? items : []
    },
    []
  )

  const handlePreviewHistoryVersion = useCallback(
    async (
      version: DiaryHistoryVersionItem,
      date: Date
    ): Promise<DiaryHistoryPreviewResult | null> => {
      const api = getDiaryHistoryBridge()
      if (!api?.previewHistory) return null
      return await api.previewHistory({
        dateStr: formatLocalDate(date),
        versionId: version.id,
        localVersionId: version.localVersionId,
        cloudVersionId: version.cloudVersionId
      })
    },
    []
  )

  const handleRestoreHistoryVersion = useCallback(
    async (
      version: DiaryHistoryVersionItem,
      preview: DiaryHistoryPreviewResult,
      date: Date
    ): Promise<void> => {
      const api = getDiaryHistoryBridge()
      if (!api?.restoreHistory) {
        onApplyRestoredEntry(null, preview, date)
        return
      }
      const draft = getCurrentDraft()
      const restored = await api.restoreHistory({
        dateStr: formatLocalDate(date),
        versionId: version.id,
        localVersionId: version.localVersionId,
        cloudVersionId: version.cloudVersionId,
        currentDraft: draft
      })
      onApplyRestoredEntry(restored, preview, date)
    },
    [getCurrentDraft, onApplyRestoredEntry]
  )

  const handleGetHistorySettings = useCallback(async (): Promise<DiaryHistorySettings> => {
    const api = getDiaryHistoryBridge()
    if (!api?.getHistorySettings) {
      return { maxSnapshots: DEFAULT_DIARY_HISTORY_MAX_SNAPSHOTS }
    }
    return await api.getHistorySettings()
  }, [])

  const handleUpdateMaxSnapshots = useCallback(
    async (maxSnapshots: number): Promise<DiaryHistorySettings> => {
      const api = getDiaryHistoryBridge()
      if (!api?.setHistorySettings) {
        return { maxSnapshots }
      }
      return await api.setHistorySettings({ maxSnapshots })
    },
    []
  )

  const handleDeleteHistoryVersion = useCallback(
    async (version: DiaryHistoryVersionItem, date: Date): Promise<void> => {
      const api = getDiaryHistoryBridge()
      if (!api?.deleteHistory) return
      await api.deleteHistory({
        dateStr: formatLocalDate(date),
        versionId: version.id,
        localVersionId: version.localVersionId,
        cloudVersionId: version.cloudVersionId
      })
    },
    []
  )

  const handleDeleteHistoryVersions = useCallback(
    async (versions: DiaryHistoryVersionItem[], date: Date): Promise<void> => {
      if (versions.length === 0) return
      const api = getDiaryHistoryBridge()
      const dateStr = formatLocalDate(date)
      if (api?.batchDeleteHistory) {
        await api.batchDeleteHistory({
          dateStr,
          items: versions.map((v) => ({
            versionId: v.id,
            localVersionId: v.localVersionId,
            cloudVersionId: v.cloudVersionId
          }))
        })
        return
      }
      if (!api?.deleteHistory) return
      for (const version of versions) {
        await api.deleteHistory({
          dateStr,
          versionId: version.id,
          localVersionId: version.localVersionId,
          cloudVersionId: version.cloudVersionId
        })
      }
    },
    []
  )

  const historyManagement = useMemo<DiaryEditorHistoryManagement>(
    () => ({
      onGetSettings: handleGetHistorySettings,
      onUpdateMaxSnapshots: handleUpdateMaxSnapshots,
      onDeleteVersion: handleDeleteHistoryVersion,
      onDeleteVersions: handleDeleteHistoryVersions
    }),
    [
      handleDeleteHistoryVersion,
      handleDeleteHistoryVersions,
      handleGetHistorySettings,
      handleUpdateMaxSnapshots
    ]
  )

  return {
    handleLoadHistoryVersions,
    handlePreviewHistoryVersion,
    handleRestoreHistoryVersion,
    historyManagement
  }
}
