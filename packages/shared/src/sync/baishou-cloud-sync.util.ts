import {
  SYNC_MANIFEST_CAPABILITIES,
  SYNC_MANIFEST_FILENAME,
  SYNC_MANIFEST_VERSION
} from '../constants/incremental-sync.constants'
import type {
  ManifestEntry,
  RemovedManifestEntry,
  SyncManifest
} from '../types/version-control.types'
import { createEmptySyncManifest, pruneSyncManifestRemoved } from './sync-manifest-removed.util'
import {
  asNonNegativeHeadRevision,
  asPositiveHeadRevision,
  hasUsableBaiShouCloudBaseline,
  inspectBaiShouCloudBaselineUsability,
  isBaiShouCloudSubscriptionError,
  isSyncRevisionConflictError,
  isSyncRevisionConflictRemoteAbsentError,
  MAX_CONSECUTIVE_REVISION_CONFLICT_FOLLOW_UPS,
  resolveEffectiveBaiShouCloudSubscriptionStatus,
  resolvePostConflictSnapshotHeadRevision,
  type BaiShouCloudBaselineUsabilityReason,
  type BaiShouCloudBaselineUsabilityResult,
  type InspectBaiShouCloudBaselineOptions
} from './baishou-cloud-baseline.util'

export {
  hasUsableBaiShouCloudBaseline,
  inspectBaiShouCloudBaselineUsability,
  isBaiShouCloudSubscriptionError,
  isSyncRevisionConflictError,
  isSyncRevisionConflictRemoteAbsentError,
  MAX_CONSECUTIVE_REVISION_CONFLICT_FOLLOW_UPS,
  resolveEffectiveBaiShouCloudSubscriptionStatus,
  resolvePostConflictSnapshotHeadRevision,
  type BaiShouCloudBaselineUsabilityReason,
  type BaiShouCloudBaselineUsabilityResult,
  type InspectBaiShouCloudBaselineOptions
}

/** 官方云 GET /v1/sync/files 单页拉取上限（与 BaiShou-Cloud 后端 max(2000) 对齐） */
export const BAISHOU_CLOUD_SYNC_FILES_PAGE_LIMIT = 2000

export interface BaiShouCloudSyncHeadDto {
  headRevision: number
  storageUsedBytes: number
  storageQuotaBytes: number
  historyUsedBytes: number
  historyQuotaBytes: number
  historyMaxVersions?: number
  subscriptionStatus:
    | 'inactive'
    | 'active'
    | 'expired_readonly'
    | 'expired_frozen'
    | 'expired_purged'
}

export interface BaiShouCloudSyncFileItemDto {
  filename: string
  filePath: string
  size: number
  contentSha256: string
  revision: number
  changedAtHeadRevision: number
  encryptionIvHex: string | null
  clientContentHash?: string | null
  clientMtimeMs?: number | null
  isDeleted: boolean
  hasArchivedVersions?: boolean
  lastModified: string
}

export interface BaiShouCloudSyncFileListResponseDto {
  headRevision: number
  files: BaiShouCloudSyncFileItemDto[]
  hasMore?: boolean
  nextCursor?: string | null
}

export interface BaiShouCloudFileVersionItemDto {
  versionId: string
  revision: number
  sizeBytes: number
  contentSha256: string
  encryptionIvHex: string | null
  clientContentHash?: string | null
  clientMtimeMs?: number | null
  modifiedByDevice: string | null
  isLatestGuaranteed: boolean
  expiresAt: string | null
  createdAt: string
}

export interface BaiShouCloudPruneVersionsResultDto {
  prunedCount: number
  freedBytes: number
  historyUsedBytes: number
}

export interface BaiShouCloudUpdateHistorySettingsResultDto {
  maxVersions: number
  prunedCount: number
  freedBytes: number
  historyUsedBytes: number
}

/**
 * 根据本轮拉取的基线游标与本机已提交写入拿到的 `headRevision` 集合，计算可安全落盘的连续前缀游标：
 * - 若有基线游标 `base`，仅在 `base + 1, base + 2, ...` 连续存在于本机提交集合中时向前推进；
 *   一旦中间存在缺口（说明并发期间其它设备插入了修改或删除），立即停在缺口前，避免下轮 `?sinceRevision=` 永久跳过对端变更；
 * - 若未先拉取基线（如独立单次写操作调用），回退返回本机已提交的最大 `headRevision`。
 */
export function resolveContiguousBaiShouCloudHeadRevision(params: {
  baselineHeadRevision?: number | null
  committedHeadRevisions: ReadonlySet<number> | readonly number[]
}): { headRevision: number | undefined; hasRemoteGap: boolean } {
  const committedSet = new Set<number>()
  let maxCommitted: number | undefined
  for (const raw of params.committedHeadRevisions) {
    const valid = asPositiveHeadRevision(raw)
    if (valid === undefined) continue
    committedSet.add(valid)
    if (maxCommitted === undefined || valid > maxCommitted) {
      maxCommitted = valid
    }
  }

  const base = asNonNegativeHeadRevision(params.baselineHeadRevision)
  if (base === undefined) {
    return { headRevision: maxCommitted, hasRemoteGap: false }
  }

  let cursor = base
  while (committedSet.has(cursor + 1)) {
    cursor += 1
  }

  return {
    headRevision: cursor,
    hasRemoteGap: maxCommitted !== undefined && maxCommitted > cursor
  }
}

/**
 * 判断 `planSync` 算出 0 变更且无警告时，是否应将本地已知 `headRevision` 推进到云端最新游标，
 * 避免对端无净变更的游标递增导致本机永久击穿 `/v1/sync/head` 快路径空转巡检。
 * 当 `forceHealBaseline` 为 true（本地旧快照存在缺 revision 等脏条目并刚完成全量对账）时，同样落盘修复快照。
 */
export function shouldAdvanceNoOpRemoteHeadRevision(params: {
  changeCount: number
  warningCount: number
  localKnownHeadRevision?: number | null
  remoteHeadRevision?: number | null
  forceHealBaseline?: boolean
}): boolean {
  if (params.changeCount !== 0 || params.warningCount !== 0) return false
  const remoteHead = asPositiveHeadRevision(params.remoteHeadRevision)
  if (remoteHead === undefined) return false
  if (params.forceHealBaseline) return true
  const localHead = asPositiveHeadRevision(params.localKnownHeadRevision)
  if (localHead === undefined) return true
  return remoteHead > localHead
}

/**
 * 判断同步结束后若存在 409 版本冲突，是否应自动调度一次跟进补同步。
 */
export function shouldScheduleRevisionConflictFollowUp(params: {
  revisionConflictCount: number
  consecutiveFollowUpCount: number
  maxFollowUps?: number
}): boolean {
  const maxFollowUps = Math.max(
    0,
    Math.trunc(params.maxFollowUps ?? MAX_CONSECUTIVE_REVISION_CONFLICT_FOLLOW_UPS)
  )
  return (
    Number.isFinite(params.revisionConflictCount) &&
    params.revisionConflictCount > 0 &&
    Number.isFinite(params.consecutiveFollowUpCount) &&
    params.consecutiveFollowUpCount >= 0 &&
    params.consecutiveFollowUpCount < maxFollowUps
  )
}

function resolveRemoteItemHash(item: BaiShouCloudSyncFileItemDto): string {
  const clientHash = item.clientContentHash?.trim()
  return clientHash && clientHash.length > 0 ? clientHash : item.contentSha256
}

function resolveServerLastModifiedMs(item: BaiShouCloudSyncFileItemDto): number {
  const parsed = Date.parse(item.lastModified)
  if (Number.isFinite(parsed)) {
    return Math.trunc(parsed)
  }
  if (typeof item.clientMtimeMs === 'number' && Number.isFinite(item.clientMtimeMs)) {
    return Math.trunc(item.clientMtimeMs)
  }
  return Date.now()
}

function resolveRemoteItemLastModifiedMs(item: BaiShouCloudSyncFileItemDto): number {
  if (typeof item.clientMtimeMs === 'number' && Number.isFinite(item.clientMtimeMs)) {
    return Math.trunc(item.clientMtimeMs)
  }
  return resolveServerLastModifiedMs(item)
}

/**
 * 将 BaiShou-Cloud 服务端返回的增量或全量文件列表合并为客户端三路合并所需的权威 `remoteManifest`：
 * - 优先使用 `clientContentHash` 作为 `ManifestEntry.hash`（解决 E2EE 随机 IV 每次重加密导致密文 SHA-256 变化的问题）
 * - 活跃文件优先使用 `clientMtimeMs` 作为 `ManifestEntry.lastModified`（跨设备 LWW 时间戳对齐）
 * - `isDeleted: true` 墓碑的 `removedAt` 强制使用服务端 `lastModified`（删除/改名发生时刻），禁止错用旧文件历史 `clientMtimeMs`
 * - `remoteManifest.updatedAt` 综合纳入所有变更项的服务端 `lastModified`，并在 `headRevision` 推进时严格大于旧基线 `updatedAt`，避免接收端误触 `mass_delete`
 */
export function applyBaiShouCloudChangesToManifest(
  baseManifest: SyncManifest | null | undefined,
  response: { headRevision: number; files: readonly BaiShouCloudSyncFileItemDto[] },
  options?: {
    deviceId?: string
    /** 为 true 时忽略 baseManifest.files，以本次拉取结果重建全量快照 */
    isFullSnapshot?: boolean
  }
): SyncManifest {
  const isFull = options?.isFullSnapshot === true || !baseManifest
  const seed = isFull ? createEmptySyncManifest(options?.deviceId ?? 'baishou-cloud') : baseManifest

  const files: Record<string, ManifestEntry> = isFull ? {} : { ...(seed.files ?? {}) }
  const removed: Record<string, RemovedManifestEntry> = isFull ? {} : { ...(seed.removed ?? {}) }

  let maxUpdatedAt = seed.updatedAt || 0
  let appliedAnyChange = false

  for (const item of response.files) {
    const filePath = item.filePath.replace(/\\/g, '/').trim()
    if (
      !filePath ||
      filePath === SYNC_MANIFEST_FILENAME ||
      filePath === `.baishou/${SYNC_MANIFEST_FILENAME}`
    ) {
      continue
    }

    appliedAnyChange = true
    const hash = resolveRemoteItemHash(item)
    const serverModifiedMs = resolveServerLastModifiedMs(item)
    const entryLastModifiedMs = resolveRemoteItemLastModifiedMs(item)

    if (serverModifiedMs > maxUpdatedAt) {
      maxUpdatedAt = serverModifiedMs
    }
    if (!item.isDeleted && entryLastModifiedMs > maxUpdatedAt) {
      maxUpdatedAt = entryLastModifiedMs
    }

    if (item.isDeleted) {
      const prevEntry = files[filePath]
      delete files[filePath]
      removed[filePath] = {
        hash: prevEntry?.hash || hash,
        size: prevEntry?.size ?? item.size ?? 0,
        removedAt: serverModifiedMs,
        deviceId: options?.deviceId || seed.deviceId || 'baishou-cloud'
      }
    } else {
      delete removed[filePath]
      files[filePath] = {
        hash,
        size: item.size,
        lastModified: entryLastModifiedMs,
        revision: item.revision
      }
    }
  }

  const headAdvanced =
    !isFull && typeof seed.headRevision === 'number' && response.headRevision > seed.headRevision
  if (!isFull && (appliedAnyChange || headAdvanced) && maxUpdatedAt <= (seed.updatedAt || 0)) {
    maxUpdatedAt = (seed.updatedAt || 0) + 1
  }

  const nextManifest: SyncManifest = {
    version: SYNC_MANIFEST_VERSION,
    updatedAt: maxUpdatedAt || Date.now(),
    deviceId: options?.deviceId || seed.deviceId || 'baishou-cloud',
    files,
    removed,
    capabilities: [...SYNC_MANIFEST_CAPABILITIES],
    headRevision: response.headRevision
  }

  return pruneSyncManifestRemoved(nextManifest)
}

/**
 * 循环分页拉取 BaiShou-Cloud `GET /v1/sync/files` 的全部增量或全量变更（单页默认 2000 条）。
 * 优先使用服务端返回的复合游标 `nextCursor`（`<changedAtHeadRevision>:<id>`）翻页，
 * 避免小窝批量改名等同一 `changedAtHeadRevision` 下上千条变更跨页截断漏拉；对未返回 `nextCursor` 的旧响应降级推进 `sinceRevision`。
 */
export async function fetchAllBaiShouCloudChangedFiles(
  fetchPage: (params: {
    sinceRevision?: number
    limit: number
    prefix?: string
    cursor?: string
  }) => Promise<BaiShouCloudSyncFileListResponseDto>,
  options?: {
    sinceRevision?: number
    pageLimit?: number
    prefix?: string
  }
): Promise<{ headRevision: number; files: BaiShouCloudSyncFileItemDto[] }> {
  const limit = Math.min(
    BAISHOU_CLOUD_SYNC_FILES_PAGE_LIMIT,
    Math.max(1, options?.pageLimit ?? BAISHOU_CLOUD_SYNC_FILES_PAGE_LIMIT)
  )
  let currentSinceRevision = options?.sinceRevision
  let currentCursor: string | undefined
  let latestHeadRevision = 0
  const byPath = new Map<string, BaiShouCloudSyncFileItemDto>()
  const maxPages = 500

  for (let pageIdx = 0; pageIdx < maxPages; pageIdx += 1) {
    const page = await fetchPage({
      ...(currentSinceRevision !== undefined ? { sinceRevision: currentSinceRevision } : {}),
      limit,
      ...(options?.prefix ? { prefix: options.prefix } : {}),
      ...(currentCursor ? { cursor: currentCursor } : {})
    })
    latestHeadRevision = Math.max(latestHeadRevision, page.headRevision)

    let pageMaxChangedRev = currentSinceRevision ?? 0
    for (const item of page.files) {
      const normalizedPath = item.filePath.replace(/\\/g, '/')
      const existing = byPath.get(normalizedPath)
      if (
        !existing ||
        item.changedAtHeadRevision > existing.changedAtHeadRevision ||
        (item.changedAtHeadRevision === existing.changedAtHeadRevision &&
          item.revision >= existing.revision)
      ) {
        byPath.set(normalizedPath, { ...item, filePath: normalizedPath })
      }
      if (item.changedAtHeadRevision > pageMaxChangedRev) {
        pageMaxChangedRev = item.changedAtHeadRevision
      }
    }

    if (!page.hasMore || page.files.length === 0) {
      break
    }

    if (typeof page.nextCursor === 'string' && page.nextCursor.length > 0) {
      if (page.nextCursor === currentCursor) {
        break
      }
      currentCursor = page.nextCursor
      continue
    }

    const nextSince =
      currentSinceRevision !== undefined && pageMaxChangedRev > currentSinceRevision + 1
        ? pageMaxChangedRev - 1
        : pageMaxChangedRev

    if (currentSinceRevision !== undefined && nextSince <= currentSinceRevision) {
      break
    }
    currentSinceRevision = nextSince
  }

  return {
    headRevision: latestHeadRevision,
    files: Array.from(byPath.values())
  }
}
