import {
  MAX_DIARY_HISTORY_MAX_SNAPSHOTS,
  MIN_DIARY_HISTORY_MAX_SNAPSHOTS
} from '../utils/diary-history-retention.util'
import {
  BaiShouCloudApiClient,
  type BaiShouCloudApiClientOptions
} from './baishou-cloud-api.client'
import { parseCloudHeadVersionId } from './baishou-cloud-head-version.util'
import type {
  BaiShouCloudPruneVersionsResultDto,
  BaiShouCloudUpdateHistorySettingsResultDto
} from './baishou-cloud-sync.util'
import { assertSafeSyncRelPath } from './sync-rel-path.util'

export interface BaiShouCloudPruneVersionsInput {
  filePath?: string
  versionId?: string
  keepLatestOne?: boolean
  keepCount?: number
}

export class BaiShouCloudHeadProtectedError extends Error {
  public readonly code = 'CLOUD_HEAD_VERSION_PROTECTED'

  constructor(message = '当前云端在线主文件不可作为历史快照删除') {
    super(message)
    this.name = 'BaiShouCloudHeadProtectedError'
  }
}

/**
 * 判断传入的 `versionId` 或复合历史 ID（如 `cloud:<encodedRelPath>::head~r...` / `cloud-head:...`）
 * 是否指向当前云端在线主文件（非 `sync_file_versions` 历史归档快照，禁止删除）。
 */
export function isCloudHeadCompositeOrVersionId(id: string | null | undefined): boolean {
  const raw = (id ?? '').trim()
  if (!raw) return false
  if (raw.startsWith('cloud-head:')) return true
  if (parseCloudHeadVersionId(raw)) return true
  if (raw.startsWith('cloud:')) {
    const body = raw.slice('cloud:'.length)
    const sepIdx = body.indexOf('::')
    if (sepIdx > 0) {
      const innerVersionId = body.slice(sepIdx + 2).trim()
      if (innerVersionId.startsWith('cloud-head:') || parseCloudHeadVersionId(innerVersionId)) {
        return true
      }
    }
  }
  return false
}

/**
 * 校验并构造 `POST /v1/sync/versions/prune` 请求体：
 * - 若 `versionId` 命中 `head~r...`（或 `cloud-head:`），立即抛出 `BaiShouCloudHeadProtectedError` 拒绝删除当前在线主文件；
 * - 若传入 `filePath`，统一规范化正斜杠并执行安全相对路径校验；
 * - 未传 `versionId` 与 `keepCount` 时默认 `keepLatestOne: true`，兼容原有保底清理语义。
 */
export function buildBaiShouCloudPruneVersionsBody(
  input?: BaiShouCloudPruneVersionsInput
): Record<string, unknown> {
  const body: Record<string, unknown> = {}

  if (input?.versionId !== undefined) {
    const trimmedVersionId = input.versionId.trim()
    if (!trimmedVersionId || trimmedVersionId.length > 128) {
      throw new Error('历史快照版本标识长度非法')
    }
    if (isCloudHeadCompositeOrVersionId(trimmedVersionId)) {
      throw new BaiShouCloudHeadProtectedError()
    }
    body.versionId = trimmedVersionId
  }

  if (input?.filePath !== undefined && input.filePath.trim().length > 0) {
    body.filePath = assertSafeSyncRelPath(input.filePath.trim().replace(/\\/g, '/'))
  }

  if (input?.keepCount !== undefined) {
    if (
      !Number.isInteger(input.keepCount) ||
      input.keepCount < 0 ||
      input.keepCount > MAX_DIARY_HISTORY_MAX_SNAPSHOTS
    ) {
      throw new Error(
        `云端历史保留份数 keepCount 必须为 0..${MAX_DIARY_HISTORY_MAX_SNAPSHOTS} 的整数`
      )
    }
    body.keepCount = input.keepCount
  }

  if (input?.keepLatestOne !== undefined) {
    body.keepLatestOne = Boolean(input.keepLatestOne)
  } else if (body.versionId === undefined && body.keepCount === undefined) {
    body.keepLatestOne = true
  }

  return body
}

type PruneVersionsClientLike = Pick<BaiShouCloudApiClient, 'pruneSyncVersions'>

function isPruneVersionsClient(
  candidate: PruneVersionsClientLike | BaiShouCloudApiClientOptions
): candidate is PruneVersionsClientLike {
  return (
    Boolean(candidate) &&
    'pruneSyncVersions' in candidate &&
    typeof candidate.pruneSyncVersions === 'function'
  )
}

/**
 * 校验并构造 `PUT /v1/sync/versions/settings` 请求体（单篇日记含当前最新版 1..100 份）。
 */
export function buildBaiShouCloudUpdateHistorySettingsBody(maxVersions: number): {
  maxVersions: number
} {
  if (
    !Number.isInteger(maxVersions) ||
    maxVersions < MIN_DIARY_HISTORY_MAX_SNAPSHOTS ||
    maxVersions > MAX_DIARY_HISTORY_MAX_SNAPSHOTS
  ) {
    throw new Error(
      `历史版本保留上限 maxVersions 必须为 ${MIN_DIARY_HISTORY_MAX_SNAPSHOTS}..${MAX_DIARY_HISTORY_MAX_SNAPSHOTS} 的整数`
    )
  }
  return { maxVersions }
}

/**
 * 调用白守云 `POST /v1/sync/versions/prune` 执行单条历史归档删除或按保留份数批量清理。
 * 支持直接传入已实例化的 `BaiShouCloudApiClient`，或传入 `BaiShouCloudApiClientOptions` 按需构造客户端。
 */
export async function pruneBaiShouCloudFileVersions(
  clientOrOptions: PruneVersionsClientLike | BaiShouCloudApiClientOptions,
  input?: BaiShouCloudPruneVersionsInput
): Promise<BaiShouCloudPruneVersionsResultDto> {
  if (isPruneVersionsClient(clientOrOptions)) {
    return clientOrOptions.pruneSyncVersions(input)
  }
  const client = new BaiShouCloudApiClient(clientOrOptions)
  return client.pruneSyncVersions(input)
}

type UpdateHistorySettingsClientLike = Pick<BaiShouCloudApiClient, 'updateSyncHistorySettings'>

function isUpdateHistorySettingsClient(
  candidate: UpdateHistorySettingsClientLike | BaiShouCloudApiClientOptions
): candidate is UpdateHistorySettingsClientLike {
  return (
    Boolean(candidate) &&
    'updateSyncHistorySettings' in candidate &&
    typeof candidate.updateSyncHistorySettings === 'function'
  )
}

/**
 * 调用白守云 `PUT /v1/sync/versions/settings` 更新云端共用历史版本保留上限并立即裁剪全库超限归档。
 */
export async function updateBaiShouCloudHistorySettings(
  clientOrOptions: UpdateHistorySettingsClientLike | BaiShouCloudApiClientOptions,
  maxVersions: number
): Promise<BaiShouCloudUpdateHistorySettingsResultDto> {
  if (isUpdateHistorySettingsClient(clientOrOptions)) {
    return clientOrOptions.updateSyncHistorySettings(maxVersions)
  }
  const client = new BaiShouCloudApiClient(clientOrOptions)
  return client.updateSyncHistorySettings(maxVersions)
}
