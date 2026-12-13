import AsyncStorage from '@react-native-async-storage/async-storage'
import type { BaishouContextValue } from '../../providers/BaishouProvider'
import {
  fetchMobileCloudHistoryMaxVersions,
  syncMobileCloudHistoryMaxVersions
} from '../../services/mobile-baishou-cloud-versions.service'
import { resolveVaultHistoryContext } from './diary-cloud-history-preview.util'
import {
  pruneMobileVaultSnapshotsToLimit,
  readDiaryHistoryMaxSnapshotsPreference,
  readDiaryHistoryPendingCloudSync,
  writeDiaryHistoryMaxSnapshotsPreference,
  writeDiaryHistoryPendingCloudSync
} from './diary-local-history-manage.util'

let pendingMobileReconcilePromise: Promise<number> | null = null

export async function reconcileMobileHistoryMaxSnapshots(
  services: BaishouContextValue['services']
): Promise<number> {
  if (pendingMobileReconcilePromise) return pendingMobileReconcilePromise
  pendingMobileReconcilePromise = (async () => {
    const [localMax, pendingCloudSync] = await Promise.all([
      readDiaryHistoryMaxSnapshotsPreference(AsyncStorage),
      readDiaryHistoryPendingCloudSync(AsyncStorage)
    ])

    if (pendingCloudSync) {
      const pushed = await syncMobileCloudHistoryMaxVersions(localMax)
      if (pushed.status === 'synced' || pushed.status === 'skipped') {
        await writeDiaryHistoryPendingCloudSync(AsyncStorage, false)
      }
      return localMax
    }

    const cloudMax = await fetchMobileCloudHistoryMaxVersions()
    if (cloudMax !== null && cloudMax !== localMax) {
      const saved = await writeDiaryHistoryMaxSnapshotsPreference(AsyncStorage, cloudMax)
      if (services) {
        const ctx = await resolveVaultHistoryContext(services)
        await pruneMobileVaultSnapshotsToLimit({
          fileSystem: services.fileSystem,
          baseDir: ctx.baseDir,
          vaultKey: ctx.vaultKey,
          pruneAllVaults: true,
          syncRoot: ctx.syncRoot,
          maxSnapshots: saved
        }).catch(() => undefined)
      }
      return saved
    }

    return localMax
  })().finally(() => {
    pendingMobileReconcilePromise = null
  })
  return pendingMobileReconcilePromise
}
