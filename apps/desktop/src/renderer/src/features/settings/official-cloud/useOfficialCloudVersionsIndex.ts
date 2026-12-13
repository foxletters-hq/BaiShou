import { useCallback, useEffect, useRef, useState } from 'react'
import type { TFunction } from 'i18next'
import {
  buildVaultDiaryHistoryIndex,
  formatBaiShouCloudOperationError,
  isCloudHeadCompositeOrVersionId,
  mergeDiaryHistoryVersions,
  type BaiShouCloudFileVersionItemDto,
  type BaiShouCloudSyncFileItemDto,
  type DiaryHistoryCloudMergeCandidate,
  type VaultDiaryHistoryEntry,
  type VaultDiaryHistoryGroup
} from '@baishou/shared'
import type { DiaryHistoryPreviewResult, DiaryHistoryVersionItem } from '@baishou/ui'
import {
  invokeBaiShouCloudIpc,
  isBaiShouCloudStaleMainBridgeError
} from './official-cloud-ipc.util'

export function extractRawCloudVersionId(compositeOrRaw: string | undefined): string | null {
  if (!compositeOrRaw) return null
  if (!compositeOrRaw.startsWith('cloud:')) return compositeOrRaw.trim() || null
  const sep = compositeOrRaw.indexOf('::')
  if (sep <= 0) return null
  const verId = compositeOrRaw.slice(sep + 2).trim()
  return verId || null
}

export function isTimeMachineVersionProtected(params: {
  version: DiaryHistoryVersionItem | null
  index: number
  isDeletedEntry: boolean
}): boolean {
  const { version, index, isDeletedEntry } = params
  if (!version) return true
  if (
    version.id === 'local:current' ||
    version.localVersionId === 'local:current' ||
    version.isCloudHead ||
    isCloudHeadCompositeOrVersionId(version.id) ||
    (version.cloudVersionId && isCloudHeadCompositeOrVersionId(version.cloudVersionId))
  ) {
    return true
  }
  return !isDeletedEntry && index === 0
}

export function mapLegacyCloudVersionsToTimeline(
  relPath: string,
  cloudList: readonly BaiShouCloudFileVersionItemDto[]
): DiaryHistoryVersionItem[] {
  const cloudCandidates: DiaryHistoryCloudMergeCandidate[] = cloudList.map((v) => ({
    id: `cloud:${encodeURIComponent(relPath)}::${v.versionId}`,
    createdAt:
      typeof v.clientMtimeMs === 'number' && Number.isFinite(v.clientMtimeMs)
        ? new Date(v.clientMtimeMs).toISOString()
        : v.createdAt,
    sizeBytes: v.sizeBytes,
    summaryLabel: v.modifiedByDevice
      ? `r${v.revision} · ${v.modifiedByDevice.slice(0, 16)}`
      : `r${v.revision}`,
    plainHash: v.clientContentHash ?? null,
    clientMtimeMs: v.clientMtimeMs ?? null,
    isCloudHead: isCloudHeadCompositeOrVersionId(v.versionId),
    revision: v.revision
  }))
  return mergeDiaryHistoryVersions([], cloudCandidates)
}

export async function requestTimeMachineVersionPreview(params: {
  entry: VaultDiaryHistoryEntry
  validDateKey: string | null
  version: DiaryHistoryVersionItem
}): Promise<{ kind: 'ok'; result: DiaryHistoryPreviewResult | null } | { kind: 'stale_main' }> {
  const { entry, validDateKey, version } = params
  try {
    const result = await invokeBaiShouCloudIpc<DiaryHistoryPreviewResult | null>(
      'previewTimeMachineVersion',
      'baishouCloud:previewTimeMachineVersion',
      {
        vaultKey: entry.vaultKey,
        vaultDirName: entry.vaultDirName,
        vaultName: entry.vaultName,
        relPath: entry.relPath,
        dateKey: validDateKey,
        versionId: version.id,
        localVersionId: version.localVersionId,
        cloudVersionId: version.cloudVersionId
      }
    )
    return { kind: 'ok', result }
  } catch (err: unknown) {
    if (!isBaiShouCloudStaleMainBridgeError(err)) throw err
  }
  const diaryApi = (
    window.api as { diary?: { previewHistory?: (a: Record<string, unknown>) => Promise<unknown> } }
  ).diary
  if (validDateKey && typeof diaryApi?.previewHistory === 'function') {
    const result = (await diaryApi.previewHistory({
      dateStr: validDateKey,
      versionId: version.id,
      localVersionId: version.localVersionId,
      cloudVersionId: version.cloudVersionId
    })) as DiaryHistoryPreviewResult | null
    return { kind: 'ok', result }
  }
  return { kind: 'stale_main' }
}

interface ToastErrorLike {
  showError: (msg: string) => void
}

export function useOfficialCloudVersionsIndex(params: {
  isOpen: boolean
  canAccessVersions: boolean
  t: TFunction
  toast: ToastErrorLike
}) {
  const { isOpen, canAccessVersions, t, toast } = params
  const tRef = useRef(t)
  tRef.current = t
  const toastRef = useRef(toast)
  toastRef.current = toast

  const [loadingIndex, setLoadingIndex] = useState(false)
  const [refreshingIndex, setRefreshingIndex] = useState(false)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [groups, setGroups] = useState<VaultDiaryHistoryGroup[]>([])

  const indexSeqRef = useRef(0)
  const hasLoadedIndexRef = useRef(false)

  const loadHistoryIndex = useCallback(
    async (opts?: { silent?: boolean }) => {
      const seq = ++indexSeqRef.current
      if (!opts?.silent) {
        if (hasLoadedIndexRef.current) setRefreshingIndex(true)
        else setLoadingIndex(true)
      }
      setLoadError(null)

      try {
        try {
          const res = await invokeBaiShouCloudIpc<
            Awaited<ReturnType<BaiShouCloudAPI['getTimeMachineIndex']>>
          >('getTimeMachineIndex', 'baishouCloud:getTimeMachineIndex')
          if (seq !== indexSeqRef.current) return
          setGroups(res.groups)
          hasLoadedIndexRef.current = true
          if (res.cloudError) {
            const friendly = formatBaiShouCloudOperationError(
              new Error(res.cloudError),
              tRef.current,
              tRef.current('official_cloud.err_versions_load_candidates_failed')
            )
            setLoadError(friendly)
            if (!opts?.silent) toastRef.current.showError(friendly)
          }
          return
        } catch (err: unknown) {
          if (!isBaiShouCloudStaleMainBridgeError(err)) throw err
        }

        if (!canAccessVersions) {
          setGroups([])
          hasLoadedIndexRef.current = true
          return
        }
        const paths = await window.api.baishouCloud.listCloudDiaryCandidates()
        if (seq !== indexSeqRef.current) return
        const nowIso = new Date().toISOString()
        const cloudFiles: BaiShouCloudSyncFileItemDto[] = paths.map((filePath) => ({
          filename: filePath,
          filePath,
          size: 0,
          contentSha256: '',
          revision: 1,
          changedAtHeadRevision: 1,
          encryptionIvHex: null,
          isDeleted: false,
          lastModified: nowIso
        }))
        setGroups(buildVaultDiaryHistoryIndex({ cloudFiles }))
        hasLoadedIndexRef.current = true
      } catch (err: unknown) {
        if (seq !== indexSeqRef.current) return
        const friendly = formatBaiShouCloudOperationError(
          err,
          tRef.current,
          tRef.current('official_cloud.err_versions_load_candidates_failed')
        )
        setGroups([])
        setLoadError(friendly)
        if (!opts?.silent) toastRef.current.showError(friendly)
      } finally {
        if (seq === indexSeqRef.current) {
          setLoadingIndex(false)
          setRefreshingIndex(false)
        }
      }
    },
    [canAccessVersions]
  )

  useEffect(() => {
    if (!isOpen) {
      hasLoadedIndexRef.current = false
      return
    }
    void loadHistoryIndex()
  }, [isOpen, loadHistoryIndex])

  return {
    loadingIndex,
    refreshingIndex,
    loadError,
    groups,
    loadHistoryIndex
  }
}
