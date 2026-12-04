import type { SyncManifest } from '../types/version-control.types'
import type { BaiShouCloudSubscriptionStatus } from './baishou-cloud-account.types'
import { extractBaiShouCloudErrorCode } from './baishou-cloud-error.util'

/** 单轮同步触发 409 版本冲突后允许自动补同步的最大连续次数（防止异常场景下无限循环） */
export const MAX_CONSECUTIVE_REVISION_CONFLICT_FOLLOW_UPS = 2

export function asPositiveHeadRevision(value: number | null | undefined): number | undefined {
  if (typeof value !== 'number' || !Number.isFinite(value)) return undefined
  const intVal = Math.trunc(value)
  return intVal > 0 ? intVal : undefined
}

export function asNonNegativeHeadRevision(value: number | null | undefined): number | undefined {
  if (typeof value !== 'number' || !Number.isFinite(value)) return undefined
  const intVal = Math.trunc(value)
  return intVal >= 0 ? intVal : undefined
}

/**
 * 计算 409 `SYNC_REVISION_CONFLICT` 发生后应写入本地远端快照的 `headRevision`：
 * - 当所有冲突路径均已在本次 `remoteManifest` 中存在（即冲突必定发生在拉取基线之后的新提交上）
 *   且存在有效历史基线游标时，回退到 `min(ancestorHead, baselineRemoteHead)`，
 *   保证下轮仍可走 `?sinceRevision=` 增量拉取而不退化为全量快照；
 * - 若存在本地清单未知的新文件冲突（可能是旧快照漏项）或尚无基线游标，则省略 `headRevision` 触发全量对账自愈。
 */
export function resolvePostConflictSnapshotHeadRevision(params: {
  ancestorHeadRevision?: number | null
  baselineRemoteHeadRevision?: number | null
  allConflictsKnownInRemote: boolean
}): number | undefined {
  if (!params.allConflictsKnownInRemote) return undefined
  const ancestorHead = asPositiveHeadRevision(params.ancestorHeadRevision)
  const baselineHead = asPositiveHeadRevision(params.baselineRemoteHeadRevision)
  if (ancestorHead === undefined || baselineHead === undefined) return undefined
  return Math.min(ancestorHead, baselineHead)
}

export type BaiShouCloudBaselineUsabilityReason =
  | 'empty'
  | 'head_ahead_of_remote'
  | 'remote_purged'
  | 'remote_storage_empty'
  | 'missing_file_revision'

export type BaiShouCloudBaselineUsabilityResult =
  | { usable: true; missingRevisionCount: 0 }
  | {
      usable: false
      reason: BaiShouCloudBaselineUsabilityReason
      missingRevisionCount: number
    }

export interface InspectBaiShouCloudBaselineOptions {
  remoteStorageUsedBytes?: number | null
}

/**
 * 校验本地缓存的远端基线快照是否可安全用于白守云快路径或 `?sinceRevision=` 增量拉取：
 * 1. 当远端 `headRevision === 0` 且本地 `baseline` 非空（有历史 `files`/`removed` 条目或 `(baselineHeadRev ?? 0) > 0`）时，返回 `usable: false`；
 * 2. 当 `remoteHeadRevision < (baselineHeadRev ?? 0)`（云端满 37 天 `expired_purged` 重置/回档）时，返回 `usable: false`；
 * 3. 当 `remoteStorageUsedBytes === 0 && Object.keys(baseline.files).length > 0 && remoteHeadRevision === baselineHeadRev`
 *    （防新设备恰好传回相同 revision 的极端巧合且云端已被清空）时，返回 `usable: false`；
 * 4. 基线须包含有效的正整数 `headRevision` 与至少一条 `files` 或 `removed` 记录；
 * 5. `baseline.files` 中所有条目均须带有服务端颁发的正整数 `revision`（缺失说明快照混入过未落库幽灵条目，必须全量对账自愈）。
 */
export function inspectBaiShouCloudBaselineUsability(
  baseline: SyncManifest | null | undefined,
  remoteHeadOrDto?:
    | number
    | null
    | { headRevision?: number | null; storageUsedBytes?: number | null },
  options?: InspectBaiShouCloudBaselineOptions
): BaiShouCloudBaselineUsabilityResult {
  const files = baseline?.files ?? {}
  const removed = baseline?.removed ?? {}
  const fileCount = Object.keys(files).length
  const removedCount = Object.keys(removed).length
  const baselineHead = asPositiveHeadRevision(baseline?.headRevision)
  const rawBaselineHead = asNonNegativeHeadRevision(baseline?.headRevision)
  const hasAnyBaselineHistory = fileCount > 0 || removedCount > 0 || (rawBaselineHead ?? 0) > 0

  if (!baseline || !hasAnyBaselineHistory) {
    return { usable: false, reason: 'empty', missingRevisionCount: 0 }
  }

  const rawRemoteHead: number | null | undefined =
    typeof remoteHeadOrDto === 'number'
      ? remoteHeadOrDto
      : remoteHeadOrDto
        ? remoteHeadOrDto.headRevision
        : undefined
  const rawRemoteStorageBytes: number | null | undefined =
    options?.remoteStorageUsedBytes !== undefined
      ? options.remoteStorageUsedBytes
      : typeof remoteHeadOrDto === 'object' && remoteHeadOrDto !== null
        ? remoteHeadOrDto.storageUsedBytes
        : undefined

  const remoteHead = asNonNegativeHeadRevision(rawRemoteHead)
  const remoteStorageUsedBytes = asNonNegativeHeadRevision(rawRemoteStorageBytes)

  if (remoteHead !== undefined && remoteHead < (rawBaselineHead ?? 0)) {
    return { usable: false, reason: 'head_ahead_of_remote', missingRevisionCount: 0 }
  }

  if (remoteHead === 0 && hasAnyBaselineHistory) {
    return { usable: false, reason: 'remote_purged', missingRevisionCount: 0 }
  }

  if (baselineHead === undefined || (fileCount === 0 && removedCount === 0)) {
    return { usable: false, reason: 'empty', missingRevisionCount: 0 }
  }

  if (remoteStorageUsedBytes === 0 && fileCount > 0 && remoteHead === baselineHead) {
    return { usable: false, reason: 'remote_storage_empty', missingRevisionCount: 0 }
  }

  let missingRevisionCount = 0
  for (const entry of Object.values(files)) {
    const rev = entry?.revision
    if (typeof rev !== 'number' || !Number.isSafeInteger(rev) || rev <= 0) {
      missingRevisionCount += 1
    }
  }
  if (missingRevisionCount > 0) {
    return { usable: false, reason: 'missing_file_revision', missingRevisionCount }
  }

  return { usable: true, missingRevisionCount: 0 }
}

/** 快捷判定本地远端基线快照是否可安全用于白守云快路径/增量拉取 */
export function hasUsableBaiShouCloudBaseline(
  baseline: SyncManifest | null | undefined,
  remoteHeadRevision?:
    | number
    | null
    | { headRevision?: number | null; storageUsedBytes?: number | null },
  options?: InspectBaiShouCloudBaselineOptions
): boolean {
  return inspectBaiShouCloudBaselineUsability(baseline, remoteHeadRevision, options).usable
}

/** 判断异常是否为云端乐观锁版本冲突（409 SYNC_REVISION_CONFLICT） */
export function isSyncRevisionConflictError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false
  const rec = err as { status?: unknown; code?: unknown; message?: unknown }
  if (rec.code === 'SYNC_REVISION_CONFLICT') return true
  if (rec.status === 409) return true
  if (typeof rec.message === 'string' && rec.message.includes('SYNC_REVISION_CONFLICT')) {
    return true
  }
  return false
}

const REMOTE_CURRENT_REVISION_ZERO_RE =
  /云端当前版本\s*[:：=]?\s*0(?!\d)|current\s*revision\s*[:=]?\s*0(?!\d)|"currentRevision"\s*:\s*0(?!\d)/i

/**
 * 判断单文件上传遇到的 `409 SYNC_REVISION_CONFLICT` 是否为「本地误持旧 `expectedRevision > 0` 而云端当前版本为 0（云端无此文件）」。
 * 命中时上传方应清空该路径旧 `fileRevisions` 并安全降级以 `expectedRevision: 0` 自愈重传，不会覆盖任何云端活跃文件。
 */
export function isSyncRevisionConflictRemoteAbsentError(
  err: unknown,
  sentExpectedRevision?: number
): boolean {
  if (!isSyncRevisionConflictError(err)) return false
  if (sentExpectedRevision !== undefined && sentExpectedRevision <= 0) return false
  const rec = err as {
    currentRevision?: unknown
    details?: { currentRevision?: unknown }
    message?: unknown
  }
  if (rec.currentRevision === 0 || rec.details?.currentRevision === 0) {
    return true
  }
  if (typeof rec.message === 'string' && REMOTE_CURRENT_REVISION_ZERO_RE.test(rec.message)) {
    return true
  }
  return false
}

/**
 * 解析白守官方云订阅实时有效状态：
 * 若服务端返回 `status === 'active'` 但 `currentPeriodEnd` 已小于当前时间，
 * 客户端本地实时将其视作 `'expired_readonly'`（双保险防服务端状态转移滞后）。
 */
export function resolveEffectiveBaiShouCloudSubscriptionStatus(
  sub:
    | {
        status?: BaiShouCloudSubscriptionStatus | string | null
        currentPeriodEnd?: string | null
      }
    | null
    | undefined,
  nowMs = Date.now()
): BaiShouCloudSubscriptionStatus {
  const raw = sub?.status
  const status: BaiShouCloudSubscriptionStatus =
    raw === 'active' ||
    raw === 'expired_readonly' ||
    raw === 'expired_frozen' ||
    raw === 'expired_purged' ||
    raw === 'inactive'
      ? raw
      : 'inactive'

  if (status !== 'active') {
    return status
  }

  const endRaw = sub?.currentPeriodEnd
  if (typeof endRaw === 'string' && endRaw.trim().length > 0) {
    const parsedEndMs = Date.parse(endRaw)
    if (Number.isFinite(parsedEndMs) && parsedEndMs < nowMs) {
      return 'expired_readonly'
    }
  }

  return 'active'
}

const SUBSCRIPTION_ERROR_CODE_RE = /\bSUBSCRIPTION_[A-Z0-9_]+\b/

/** 判断异常是否为官方云 `403 SUBSCRIPTION_*` 订阅受限/到期错误 */
export function isBaiShouCloudSubscriptionError(err: unknown): boolean {
  const extracted = extractBaiShouCloudErrorCode(err)
  if (extracted.startsWith('SUBSCRIPTION_')) return true
  const rawMsg =
    typeof err === 'string'
      ? err
      : err instanceof Error
        ? err.message || ''
        : err && typeof err === 'object' && 'message' in err
          ? String((err as { message?: unknown }).message ?? '')
          : ''
  return SUBSCRIPTION_ERROR_CODE_RE.test(rawMsg)
}
