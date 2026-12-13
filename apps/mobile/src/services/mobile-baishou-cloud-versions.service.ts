import AsyncStorage from '@react-native-async-storage/async-storage'
import i18n from 'i18next'
import {
  parseJournalMarkdown,
  sanitizeVaultDirectoryName,
  type IFileSystem,
  type IStoragePathService
} from '@baishou/core-mobile'
import {
  assertSafeSyncRelPath,
  BaiShouCloudApiError,
  BAISHOU_CLOUD_SYNC_FILES_PAGE_LIMIT,
  decryptPayloadWithDekHex,
  isDiaryHistoryEligiblePath,
  isRecoverableCloudDiarySyncFile,
  mergeCurrentCloudFileIntoVersions,
  normalizeDiaryHistoryMaxSnapshots,
  parseCloudHeadVersionId,
  sha256HexAsyncCrossPlatform,
  type BaiShouCloudFileVersionItemDto,
  type BaiShouCloudPruneVersionsInput,
  type BaiShouCloudPruneVersionsResultDto,
  type BaiShouCloudSyncFileItemDto
} from '@baishou/shared'
import { emitSyncMutation } from '../cache/mobile-cache-coordinator'
import { captureMobileDiarySnapshot } from '../screens/DiaryScreen/diary-local-history.util'
import { readDiaryHistoryMaxSnapshotsPreference } from '../screens/DiaryScreen/diary-local-history-manage.util'
import { mobileBaiShouCloudSessionStore } from './mobile-baishou-cloud-session.store'
import { joinIncrementalPath } from './mobile-incremental-engine-path.util'
import type { MobileIncrementalSyncService } from './mobile-incremental-sync.service'

export type MobileCloudHistoryRetentionSyncStatus = 'synced' | 'skipped' | 'pending'

export interface SyncMobileCloudHistoryMaxVersionsResult {
  status: MobileCloudHistoryRetentionSyncStatus
  maxVersions?: number
  prunedCount?: number
  freedBytes?: number
  historyUsedBytes?: number
}

function createVersionsApiClient() {
  return mobileBaiShouCloudSessionStore.createApiClient(undefined, {
    fetchImpl: (input, init) => globalThis.fetch(input, init)
  })
}

async function fetchWithTimeout(url: string, init: RequestInit, timeoutMs = 45_000) {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  try {
    return await globalThis.fetch(url, { ...init, signal: controller.signal })
  } finally {
    clearTimeout(timer)
  }
}

async function ensureUnlockedDekHex(errMsg: string): Promise<string> {
  const session = await mobileBaiShouCloudSessionStore.ensureLoaded()
  if ((!session.accessToken && !session.refreshToken) || session.dekHex.length !== 64) {
    throw new Error(errMsg)
  }
  return session.dekHex
}

/**
 * 列出当前白守官方云中支持 30 天历史版本回退的全部日记文件记录（包含 `isDeleted: true` 已删日记，便于误删找回与彻底清除）。
 */
export async function listMobileCloudDiaryFiles(): Promise<BaiShouCloudSyncFileItemDto[]> {
  await ensureUnlockedDekHex(
    i18n.t(
      'official_cloud.err_unlock_before_versions',
      '请先登录白守云并解锁内容加密密码后再查询云端历史版本'
    )
  )

  const apiClient = createVersionsApiClient()
  let cursor: string | undefined
  const byPath = new Map<string, BaiShouCloudSyncFileItemDto>()

  for (let pageIdx = 0; pageIdx < 500; pageIdx++) {
    const page = await apiClient.listSyncFilesPage({
      limit: BAISHOU_CLOUD_SYNC_FILES_PAGE_LIMIT,
      sinceRevision: 0,
      cursor
    })

    for (const item of page.files) {
      const norm = item.filePath.replace(/\\/g, '/')
      byPath.set(norm, { ...item, filePath: norm })
    }

    if (
      !page.hasMore ||
      page.files.length === 0 ||
      !page.nextCursor ||
      page.nextCursor === cursor
    ) {
      break
    }
    cursor = page.nextCursor
  }

  return Array.from(byPath.values())
    .filter((item) => isRecoverableCloudDiarySyncFile(item))
    .sort((a, b) => b.filePath.localeCompare(a.filePath))
}

/**
 * 列出当前白守官方云中支持 30 天历史版本回退的日记文件相对路径（按路径倒序排列，含已删除日记）。
 */
export async function listMobileCloudDiaryCandidatePaths(): Promise<string[]> {
  const files = await listMobileCloudDiaryFiles()
  return files.map((item) => item.filePath)
}

/**
 * 查询指定日记相对路径在白守官方云的 30 天加密历史快照列表（统一走 `createApiClient()` 自动接入预刷新、401 重试与吊销广播）。
 */
export async function listMobileCloudFileVersionsByRelPath(
  relPath: string
): Promise<BaiShouCloudFileVersionItemDto[]> {
  await ensureUnlockedDekHex(
    i18n.t(
      'official_cloud.err_unlock_before_snapshots',
      '请先登录白守云并解锁内容加密密码后再读取历史快照'
    )
  )
  const safeRelPath = assertSafeSyncRelPath(relPath.trim().replace(/\\/g, '/'))
  const apiClient = createVersionsApiClient()
  const [res, currentFile] = await Promise.all([
    apiClient.listSyncFileVersions(safeRelPath),
    apiClient.findActiveSyncFileByPath(safeRelPath).catch(() => null)
  ])
  return mergeCurrentCloudFileIntoVersions(currentFile, res.versions ?? [])
}

/**
 * 从白守官方云下载指定历史快照并在本机完成 AES-256-GCM 解密写回工作区（覆盖前自动在本地备份当前文件）。
 */
export async function restoreMobileCloudFileVersionToLocal(params: {
  relPath: string
  versionId: string
  vaultKey?: string | null
  pathService: IStoragePathService
  fileSystem: IFileSystem
  incrementalSyncService?: MobileIncrementalSyncService | null
  resyncVaults?: (() => Promise<void>) | null
}): Promise<{ restoredRelPath: string; sizeBytes: number }> {
  const dekHex = await ensureUnlockedDekHex(
    i18n.t(
      'official_cloud.err_unlock_before_restore',
      '请先登录白守云并解锁内容加密密码后再执行历史版本恢复'
    )
  )
  const safeRelPath = assertSafeSyncRelPath(params.relPath.trim().replace(/\\/g, '/'))
  const versionId = (params.versionId || '').trim()
  if (!versionId) {
    throw new Error(i18n.t('official_cloud.err_empty_version_id', '历史快照版本标识不能为空'))
  }

  const apiClient = createVersionsApiClient()
  const headTarget = parseCloudHeadVersionId(versionId)
  const dlInfo = headTarget
    ? await apiClient.getSyncFileDownloadUrl(safeRelPath)
    : await apiClient.getSyncVersionDownloadUrl(versionId)

  const getRes = await fetchWithTimeout(dlInfo.downloadUrl, { method: 'GET' }, 45_000)
  if (!getRes.ok) {
    throw new Error(`[BaiShouCloud] Snapshot download failed (${getRes.status})`)
  }

  const cipherBytes = new Uint8Array(await getRes.arrayBuffer())
  if (
    (await sha256HexAsyncCrossPlatform(cipherBytes)).toLowerCase() !==
    dlInfo.contentSha256.toLowerCase()
  ) {
    throw new Error('[BaiShouCloud] Snapshot ciphertext SHA-256 verification failed')
  }
  if (!dlInfo.encryptionIvHex) {
    throw new Error('[BaiShouCloud] Missing encryptionIvHex on snapshot')
  }

  const plainBytes = await decryptPayloadWithDekHex(cipherBytes, dekHex, dlInfo.encryptionIvHex)
  const plainText = new TextDecoder('utf-8').decode(plainBytes)

  const syncRoot = await params.pathService.getRootDirectory()
  const localDestPath = joinIncrementalPath(syncRoot, safeRelPath)

  if (await params.fileSystem.exists(localDestPath)) {
    try {
      const currentContent = await params.fileSystem.readFile(localDestPath)
      const bakDir = joinIncrementalPath(syncRoot, '.baishou', 'cloud-restore-backups')
      if (!(await params.fileSystem.exists(bakDir))) {
        await params.fileSystem.mkdir(bakDir, { recursive: true })
      }
      const safeName = safeRelPath.replace(/[\\/]/g, '__')
      const bakPath = joinIncrementalPath(bakDir, `${Date.now()}_${safeName}`)
      await params.fileSystem.writeFile(bakPath, currentContent)

      const dateMatch = /(\d{4}-\d{2}-\d{2})\.md$/i.exec(safeRelPath)
      if (isDiaryHistoryEligiblePath(safeRelPath) && dateMatch?.[1] && /\S/.test(currentContent)) {
        const dateKey = dateMatch[1]
        const [baseDir, localId, vaultName] = await Promise.all([
          params.pathService.getGlobalRegistryDirectory(),
          params.pathService.getLocalActiveVaultId?.().catch(() => null) ?? Promise.resolve(null),
          params.pathService.getActiveVaultNameForContext?.().catch(() => 'Personal') ??
            Promise.resolve('Personal')
        ])
        const vaultKey =
          params.vaultKey?.trim() ||
          localId ||
          sanitizeVaultDirectoryName(vaultName || 'Personal') ||
          'Personal'
        const parsed = parseJournalMarkdown(currentContent, dateKey)
        const maxSnapshots = await readDiaryHistoryMaxSnapshotsPreference(AsyncStorage)
        await captureMobileDiarySnapshot({
          fileSystem: params.fileSystem,
          baseDir,
          vaultKey,
          dateStr: dateKey,
          content: parsed ? parsed.content : currentContent,
          tags: parsed ? parsed.tags : [],
          weather: parsed?.weather,
          mood: parsed?.mood,
          isFavorite: parsed?.isFavorite,
          reason: 'before-restore',
          maxSnapshots,
          journalFilePath: localDestPath
        }).catch(() => null)
      }
    } catch {
      // best-effort local backup
    }
  }

  const lastSlash = localDestPath.lastIndexOf('/')
  if (lastSlash > 0) {
    const parentDir = localDestPath.slice(0, lastSlash)
    if (!(await params.fileSystem.exists(parentDir))) {
      await params.fileSystem.mkdir(parentDir, { recursive: true })
    }
  }

  await params.fileSystem.writeFile(localDestPath, plainText)
  if (headTarget) {
    await params.incrementalSyncService?.refreshCheckpointForPaths([safeRelPath]).catch(() => {})
  }
  emitSyncMutation('complete', 'incremental-sync')
  await params.resyncVaults?.().catch(() => {})

  return {
    restoredRelPath: safeRelPath,
    sizeBytes: plainBytes.byteLength
  }
}

/**
 * 调用白守官方云 `POST /v1/sync/versions/prune` 删除指定历史归档版本或按上限清理（复用 `createApiClient` 统一鉴权链路）。
 */
export async function pruneMobileCloudFileVersion(
  input: BaiShouCloudPruneVersionsInput
): Promise<BaiShouCloudPruneVersionsResultDto> {
  const session = await mobileBaiShouCloudSessionStore.ensureLoaded()
  if (!session.accessToken.trim() && !session.refreshToken.trim()) {
    throw new Error(
      i18n.t('official_cloud.err_unlock_before_snapshots', '请先登录白守云后再操作云端历史版本')
    )
  }
  return createVersionsApiClient().pruneSyncVersions(input)
}

/**
 * 彻底清除指定日记在白守官方云的全部历史归档版本（`keepLatestOne: false, keepCount: 0`）。
 */
export async function purgeMobileCloudFileVersions(
  relPath: string,
  archivedVersionIds?: readonly string[]
): Promise<{ prunedCount: number; freedBytes: number }> {
  const safeRelPath = assertSafeSyncRelPath(relPath.trim().replace(/\\/g, '/'))
  const bulk = await pruneMobileCloudFileVersion({
    filePath: safeRelPath,
    keepLatestOne: false,
    keepCount: 0
  })
  let prunedCount = bulk.prunedCount ?? 0
  let freedBytes = bulk.freedBytes ?? 0

  const remainingIds = (archivedVersionIds ?? [])
    .map((id) => id.trim())
    .filter((id) => id.length > 0 && !parseCloudHeadVersionId(id))

  if (prunedCount === 0 && remainingIds.length > 0) {
    for (const versionId of remainingIds) {
      try {
        const res = await pruneMobileCloudFileVersion({
          filePath: safeRelPath,
          versionId
        })
        prunedCount += res.prunedCount ?? 0
        freedBytes += res.freedBytes ?? 0
      } catch {
        // 已被批量清理或已过期则忽略
      }
    }
  }

  return { prunedCount, freedBytes }
}

/**
 * 读取白守官方云保存的账号级历史版本共用保留上限。
 */
export async function fetchMobileCloudHistoryMaxVersions(): Promise<number | null> {
  const session = await mobileBaiShouCloudSessionStore.ensureLoaded()
  if (!session.accessToken.trim() && !session.refreshToken.trim()) return null
  try {
    const head = await createVersionsApiClient().getSyncHead()
    if (
      typeof head?.historyMaxVersions === 'number' &&
      Number.isInteger(head.historyMaxVersions) &&
      head.historyMaxVersions >= 1
    ) {
      return normalizeDiaryHistoryMaxSnapshots(head.historyMaxVersions)
    }
    return null
  } catch {
    return null
  }
}

/**
 * 将用户调整后的历史版本保留上限同步至白守官方云（`PUT /v1/sync/versions/settings`）。
 */
export async function syncMobileCloudHistoryMaxVersions(
  maxSnapshots: number
): Promise<SyncMobileCloudHistoryMaxVersionsResult> {
  const normalized = normalizeDiaryHistoryMaxSnapshots(maxSnapshots)
  const session = await mobileBaiShouCloudSessionStore.ensureLoaded()
  if (!session.accessToken.trim() && !session.refreshToken.trim()) {
    return { status: 'skipped' }
  }
  const subStatus =
    typeof mobileBaiShouCloudSessionStore.getSubscriptionStatus === 'function'
      ? mobileBaiShouCloudSessionStore.getSubscriptionStatus()
      : null
  if (subStatus !== null && subStatus !== 'active') {
    return { status: 'skipped' }
  }
  try {
    const res = await createVersionsApiClient().updateSyncHistorySettings(normalized)
    return {
      status: 'synced',
      maxVersions: res.maxVersions,
      prunedCount: res.prunedCount,
      freedBytes: res.freedBytes,
      historyUsedBytes: res.historyUsedBytes
    }
  } catch (err) {
    if (err instanceof BaiShouCloudApiError && err.status === 403) {
      return { status: 'skipped' }
    }
    return { status: 'pending' }
  }
}
