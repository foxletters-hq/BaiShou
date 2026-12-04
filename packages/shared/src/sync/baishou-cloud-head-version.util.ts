import type {
  BaiShouCloudFileVersionItemDto,
  BaiShouCloudSyncFileItemDto
} from './baishou-cloud-sync.util'
import { assertSafeSyncRelPath } from './sync-rel-path.util'

const CLOUD_HEAD_VERSION_PREFIX = 'head~r'

/**
 * 构造表示 `sync_files` 当前最新活跃修订版的合成历史快照 `versionId`（不含 `::`，与外层复合 ID 完全正交）。
 * 服务端 `sync_file_versions` 仅归档“被覆盖前的旧修订版”，最新一版保存在 `sync_files` 主表中；
 * 通过合并主表活跃修订，用户可在日记历史时光机中直接看到并预览/回退包括最新云端备份在内的完整时间线。
 */
export function buildCloudHeadVersionId(filePath: string, revision: number): string {
  const safePath = assertSafeSyncRelPath(filePath.trim().replace(/\\/g, '/'))
  const rev = Math.max(1, Math.trunc(revision || 1))
  return `${CLOUD_HEAD_VERSION_PREFIX}${rev}~${encodeURIComponent(safePath)}`
}

export function parseCloudHeadVersionId(
  versionId: string | null | undefined
): { revision: number; filePath: string } | null {
  const raw = (versionId || '').trim()
  if (!raw.startsWith(CLOUD_HEAD_VERSION_PREFIX)) return null
  const body = raw.slice(CLOUD_HEAD_VERSION_PREFIX.length)
  const tildeIdx = body.indexOf('~')
  if (tildeIdx <= 0) return null
  const revNum = Number.parseInt(body.slice(0, tildeIdx), 10)
  if (!Number.isFinite(revNum) || revNum <= 0) return null
  try {
    const decodedPath = decodeURIComponent(body.slice(tildeIdx + 1))
    const safePath = assertSafeSyncRelPath(decodedPath.trim().replace(/\\/g, '/'))
    return { revision: revNum, filePath: safePath }
  } catch {
    return null
  }
}

/**
 * 将 `sync_files` 主表当前活跃修订与 `sync_file_versions` 历史归档列表去重合并，按修订号降序返回。
 */
export function mergeCurrentCloudFileIntoVersions(
  currentFile: BaiShouCloudSyncFileItemDto | null | undefined,
  archivedVersions: readonly BaiShouCloudFileVersionItemDto[]
): BaiShouCloudFileVersionItemDto[] {
  const list = [...archivedVersions]
  if (
    currentFile &&
    !currentFile.isDeleted &&
    currentFile.revision > 0 &&
    !list.some((item) => item.revision === currentFile.revision)
  ) {
    const safePath = currentFile.filePath.trim().replace(/\\/g, '/')
    const createdAt =
      typeof currentFile.clientMtimeMs === 'number' && Number.isFinite(currentFile.clientMtimeMs)
        ? new Date(currentFile.clientMtimeMs).toISOString()
        : currentFile.lastModified
    list.unshift({
      versionId: buildCloudHeadVersionId(safePath, currentFile.revision),
      revision: currentFile.revision,
      sizeBytes: currentFile.size,
      contentSha256: currentFile.contentSha256,
      encryptionIvHex: currentFile.encryptionIvHex,
      clientContentHash: currentFile.clientContentHash ?? null,
      clientMtimeMs: currentFile.clientMtimeMs ?? null,
      modifiedByDevice: null,
      isLatestGuaranteed: true,
      expiresAt: null,
      createdAt
    })
  }

  return list.sort((a, b) => {
    if (b.revision !== a.revision) return b.revision - a.revision
    return Date.parse(b.createdAt) - Date.parse(a.createdAt)
  })
}
