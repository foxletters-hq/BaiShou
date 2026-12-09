import { useCallback, useRef, useState } from 'react'
import { useFocusEffect } from 'expo-router'
import type { TFunction } from 'i18next'
import { sanitizeVaultDirectoryName } from '@baishou/core-mobile'
import {
  buildVaultDiaryHistoryIndex,
  formatBaiShouCloudOperationError,
  sanitizeDiaryHistoryVaultSegment,
  type BaiShouCloudSyncFileItemDto,
  type LocalVaultDescriptorLike,
  type VaultDiaryHistoryGroup
} from '@baishou/shared'
import type { BaishouContextValue } from '../../providers/BaishouProvider'
import { mobileBaiShouCloudSessionStore } from '../../services/mobile-baishou-cloud-session.store'
import { listMobileCloudDiaryFiles } from '../../services/mobile-baishou-cloud-versions.service'
import { joinDiaryHistoryPosixPath } from '../DiaryScreen/diary-local-history.util'
import { scanMobileLocalDiaryHistoryEntries } from '../DiaryScreen/diary-local-history-manage.util'

interface ToastLike {
  showError: (msg: string) => void
}

export function useOfficialCloudVersionsIndex(params: {
  services: BaishouContextValue['services']
  t: TFunction
  toast: ToastLike
}) {
  const { services, t, toast } = params
  const [loading, setLoading] = useState(true)
  const [refreshing, setRefreshing] = useState(false)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [canAccessVersions, setCanAccessVersions] = useState(true)
  const [groups, setGroups] = useState<VaultDiaryHistoryGroup[]>([])

  const reqSeqRef = useRef(0)
  const hasLoadedOnceRef = useRef(false)
  const tRef = useRef(t)
  const toastRef = useRef(toast)
  tRef.current = t
  toastRef.current = toast

  const loadHistoryIndex = useCallback(
    async (opts?: { silent?: boolean }) => {
      const seq = ++reqSeqRef.current
      if (!opts?.silent) {
        if (hasLoadedOnceRef.current) setRefreshing(true)
        else setLoading(true)
      }
      setLoadError(null)

      try {
        await mobileBaiShouCloudSessionStore.ensureLoaded()
        const session = mobileBaiShouCloudSessionStore.peekCached()
        const subStatus = mobileBaiShouCloudSessionStore.getSubscriptionStatus()
        const cloudAccessible = Boolean(
          session.accessToken &&
          session.dekHex.length === 64 &&
          (subStatus === 'active' || subStatus === 'expired_readonly')
        )
        setCanAccessVersions(cloudAccessible)

        let cloudFiles: BaiShouCloudSyncFileItemDto[] = []
        let cloudErrMsg: string | null = null
        if (cloudAccessible) {
          try {
            cloudFiles = await listMobileCloudDiaryFiles()
          } catch (err: unknown) {
            cloudErrMsg = formatBaiShouCloudOperationError(
              err,
              tRef.current,
              tRef.current('official_cloud.err_versions_load_candidates_failed')
            )
          }
        }

        const localVaults: LocalVaultDescriptorLike[] = []
        let activeVaultName: string | null = null
        let baseDir: string | null = null
        let syncRoot: string | null = null
        if (services) {
          const allVaults = services.vaultService.getAllVaults()
          const activeVault = services.vaultService.getActiveVault()
          const [globalDir, rootDir] = await Promise.all([
            services.pathService.getGlobalRegistryDirectory().catch(() => null),
            services.pathService.getRootDirectory().catch(() => null)
          ])
          activeVaultName = activeVault?.name ?? null
          baseDir = globalDir
          syncRoot = rootDir
          for (const v of allVaults) {
            localVaults.push({
              id: v.id,
              name: v.name,
              dirName: sanitizeVaultDirectoryName(v.name)
            })
          }
        }

        const localHistoryItems =
          services && baseDir
            ? await scanMobileLocalDiaryHistoryEntries({
                fileSystem: services.fileSystem,
                baseDir
              })
            : []

        const existingLocalDiaryKeys = new Set<string>()
        if (services && syncRoot && localHistoryItems.length > 0) {
          const vaultMetaByKey = new Map<string, { dirName: string; canonicalKey: string }>()
          for (const v of localVaults) {
            const dir = (v.dirName || v.name).trim()
            const canonicalKey = sanitizeDiaryHistoryVaultSegment(v.id?.trim() || dir)
            const meta = { dirName: dir, canonicalKey }
            vaultMetaByKey.set(canonicalKey.toLowerCase(), meta)
            vaultMetaByKey.set(sanitizeDiaryHistoryVaultSegment(dir).toLowerCase(), meta)
            vaultMetaByKey.set(sanitizeDiaryHistoryVaultSegment(v.name).toLowerCase(), meta)
          }
          await Promise.all(
            localHistoryItems.map(async (item) => {
              const normKey = sanitizeDiaryHistoryVaultSegment(item.vaultKey)
              const meta = vaultMetaByKey.get(normKey.toLowerCase())
              const dirName = meta?.dirName ?? item.vaultKey
              const year = item.dateKey.slice(0, 4)
              const month = item.dateKey.slice(5, 7)
              const candidates = [
                joinDiaryHistoryPosixPath(
                  syncRoot!,
                  dirName,
                  'Journals',
                  year,
                  month,
                  `${item.dateKey}.md`
                ),
                joinDiaryHistoryPosixPath(syncRoot!, dirName, 'Journals', `${item.dateKey}.md`)
              ]
              for (const fullPath of candidates) {
                if (await services.fileSystem.exists(fullPath).catch(() => false)) {
                  existingLocalDiaryKeys.add(`${normKey}::${item.dateKey}`)
                  if (meta?.canonicalKey) {
                    existingLocalDiaryKeys.add(`${meta.canonicalKey}::${item.dateKey}`)
                  }
                  break
                }
              }
            })
          )
        }

        if (seq !== reqSeqRef.current) return

        const built = buildVaultDiaryHistoryIndex({
          cloudFiles,
          localHistoryItems,
          localVaults,
          activeVaultName,
          ...(services && syncRoot ? { existingLocalDiaryKeys } : {}),
          restrictLocalHistoryToKnownVaults: true
        })

        setGroups(built)
        hasLoadedOnceRef.current = true
        if (cloudErrMsg) {
          setLoadError(cloudErrMsg)
          if (!opts?.silent) toastRef.current.showError(cloudErrMsg)
        }
      } catch (err: unknown) {
        if (seq !== reqSeqRef.current) return
        const msg = formatBaiShouCloudOperationError(
          err,
          tRef.current,
          tRef.current('official_cloud.err_versions_load_candidates_failed')
        )
        setLoadError(msg)
        if (!opts?.silent) toastRef.current.showError(msg)
      } finally {
        if (seq === reqSeqRef.current) {
          setLoading(false)
          setRefreshing(false)
        }
      }
    },
    [services]
  )

  useFocusEffect(
    useCallback(() => {
      void loadHistoryIndex({ silent: hasLoadedOnceRef.current })
    }, [loadHistoryIndex])
  )

  return {
    loading,
    refreshing,
    loadError,
    canAccessVersions,
    groups,
    loadHistoryIndex
  }
}
