import type { TFunction } from 'i18next'
import { isCloudHeadCompositeOrVersionId, parseCloudHeadVersionId } from '@baishou/shared'
import type { DiaryHistoryVersionItem } from '@baishou/ui/native'
import type { BaishouContextValue } from '../../providers/BaishouProvider'
import { emitSyncMutation } from '../../cache/mobile-cache-coordinator'
import { emitMobileCloudAutoSyncTrigger } from '../../services/mobile-baishou-cloud-session.store'
import {
  pruneMobileCloudFileVersion,
  purgeMobileCloudFileVersions,
  restoreMobileCloudFileVersionToLocal
} from '../../services/mobile-baishou-cloud-versions.service'
import { resolveMobileHistoryTargets } from '../DiaryScreen/diary-history-timeline.util'
import {
  CURRENT_SAVED_STATE_SNAPSHOT_ID,
  getMobileDiarySnapshotPreview
} from '../DiaryScreen/diary-local-history.util'
import {
  clearMobileDiaryLocalSnapshots,
  deleteMobileDiaryLocalSnapshot,
  restoreMobileLocalDiarySnapshotToDisk
} from '../DiaryScreen/diary-local-history-manage.util'

export function isVersionProtectedForDeletion(params: {
  version: DiaryHistoryVersionItem | null
  index: number
  isDeletedEntry: boolean
}): boolean {
  const { version, index, isDeletedEntry } = params
  if (!version) return true
  if (
    version.id === CURRENT_SAVED_STATE_SNAPSHOT_ID ||
    version.localVersionId === CURRENT_SAVED_STATE_SNAPSHOT_ID ||
    version.isCloudHead ||
    version.isProtectedHead
  ) {
    return true
  }
  const { cloudTarget } = resolveMobileHistoryTargets(version)
  if (cloudTarget && isCloudHeadCompositeOrVersionId(cloudTarget.versionId)) {
    return true
  }
  return !isDeletedEntry && index === 0
}

export function hasPurgeableHistoryVersions(
  versions: readonly DiaryHistoryVersionItem[],
  isDeletedEntry: boolean
): boolean {
  return versions.some(
    (v, idx) => !isVersionProtectedForDeletion({ version: v, index: idx, isDeletedEntry })
  )
}

export async function executeRestoreMobileHistoryVersion(params: {
  services: NonNullable<BaishouContextValue['services']>
  version: DiaryHistoryVersionItem
  isDeletedEntry: boolean
  relPath: string
  dateKey: string
  resolvedLocalVaultKey: string
  baseDir: string | null
  syncRoot: string | null
  journalFilePath: string | null
  t: TFunction
}): Promise<void> {
  const {
    services,
    version,
    isDeletedEntry,
    relPath,
    dateKey,
    resolvedLocalVaultKey,
    baseDir,
    syncRoot,
    journalFilePath,
    t
  } = params
  const { localVersionId, cloudTarget } = resolveMobileHistoryTargets(version)
  if (cloudTarget) {
    await restoreMobileCloudFileVersionToLocal({
      relPath: cloudTarget.relPath,
      versionId: cloudTarget.versionId,
      vaultKey: resolvedLocalVaultKey,
      pathService: services.pathService,
      fileSystem: services.fileSystem,
      incrementalSyncService: services.incrementalSyncService,
      resyncVaults: () => services.bootstrapper.resyncFromDisk()
    })
    if (isDeletedEntry || !parseCloudHeadVersionId(cloudTarget.versionId)) {
      emitMobileCloudAutoSyncTrigger('diary-saved')
    }
    return
  }

  if (localVersionId && baseDir && syncRoot && dateKey) {
    const localSnap = await getMobileDiarySnapshotPreview({
      fileSystem: services.fileSystem,
      baseDir,
      vaultKey: resolvedLocalVaultKey,
      dateStr: dateKey,
      id: localVersionId,
      syncRoot,
      journalFilePath
    })
    if (!localSnap) {
      throw new Error(t('diary.history_preview_empty', '无法读取该历史版本内容'))
    }
    await restoreMobileLocalDiarySnapshotToDisk({
      fileSystem: services.fileSystem,
      syncRoot,
      relPath,
      dateKey,
      bodyContent: localSnap.bodyContent,
      tags: localSnap.tags,
      weather: localSnap.weather,
      mood: localSnap.mood,
      isFavorite: localSnap.isFavorite
    })
    emitSyncMutation('complete', 'incremental-sync')
    await services.bootstrapper.resyncFromDisk().catch(() => {})
    emitMobileCloudAutoSyncTrigger('diary-saved')
    return
  }

  throw new Error(t('official_cloud.err_versions_restore_failed', '恢复历史版本失败，请稍后重试'))
}

export async function executeDeleteMobileHistoryVersion(params: {
  services: NonNullable<BaishouContextValue['services']>
  version: DiaryHistoryVersionItem
  dateKey: string
  resolvedLocalVaultKey: string
  baseDir: string | null
  syncRoot: string | null
}): Promise<void> {
  const { services, version, dateKey, resolvedLocalVaultKey, baseDir, syncRoot } = params
  const { localVersionId, cloudTarget } = resolveMobileHistoryTargets(version)
  if (cloudTarget && !isCloudHeadCompositeOrVersionId(cloudTarget.versionId)) {
    await pruneMobileCloudFileVersion({
      filePath: cloudTarget.relPath,
      versionId: cloudTarget.versionId
    })
  }
  if (localVersionId && baseDir && dateKey) {
    await deleteMobileDiaryLocalSnapshot({
      fileSystem: services.fileSystem,
      baseDir,
      vaultKey: resolvedLocalVaultKey,
      dateStr: dateKey,
      id: localVersionId,
      syncRoot
    })
  }
}

export async function executePurgeMobileDiaryHistory(params: {
  services: NonNullable<BaishouContextValue['services']>
  versions: readonly DiaryHistoryVersionItem[]
  relPath: string
  dateKey: string
  candidateVaultKeys: readonly string[]
  baseDir: string | null
  syncRoot: string | null
}): Promise<void> {
  const { services, versions, relPath, dateKey, candidateVaultKeys, baseDir, syncRoot } = params
  const archivedIds: string[] = []
  let hasCloudEntries = false
  for (const item of versions) {
    const { cloudTarget } = resolveMobileHistoryTargets(item)
    if (cloudTarget) {
      hasCloudEntries = true
      if (!isCloudHeadCompositeOrVersionId(cloudTarget.versionId)) {
        archivedIds.push(cloudTarget.versionId)
      }
    }
  }

  if (hasCloudEntries || archivedIds.length > 0) {
    await purgeMobileCloudFileVersions(relPath, archivedIds).catch((err) => {
      if (archivedIds.length > 0) throw err
    })
  }

  if (baseDir && dateKey) {
    for (const keyCandidate of candidateVaultKeys) {
      await clearMobileDiaryLocalSnapshots({
        fileSystem: services.fileSystem,
        baseDir,
        vaultKey: keyCandidate,
        dateStr: dateKey,
        syncRoot
      })
    }
  }
}
