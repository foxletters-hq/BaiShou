import { AssistantRepository, InsertAssistantInput, UpdateAssistantInput } from '@baishou/database'
import {
  deriveLegacyVaultId,
  isVaultId,
  logger,
  normalizeAssistantAvatarPath,
  normalizePersistedAvatarPath
} from '@baishou/shared'
import type { AssistantFileService } from './assistant-file.service'
import {
  normalizeDiskAssistantRecord,
  pickDefinedAssistantUpdate,
  shouldApplyDiskAssistantRecord
} from './assistant-persist.util'
import type { DiskResyncOptions } from '../vault/disk-resync.types'

/**
 * 将磁盘 JSON 反序列化出的时间字段安全转换为有效的 `Date` 实例。
 * 支持合法 `Date`、有限数值毫秒时间戳与非空日期字符串；遇到非法值时回退到 `fallback`。
 */
export function coercePersistedDate(value: unknown, fallback?: Date): Date | undefined {
  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? fallback : value
  }
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) return fallback
    const fromEpoch = new Date(value)
    return Number.isNaN(fromEpoch.getTime()) ? fallback : fromEpoch
  }
  if (typeof value === 'string') {
    const trimmed = value.trim()
    if (!trimmed) return fallback
    const numericEpoch = Number(trimmed)
    const candidate =
      /^-?\d+$/.test(trimmed) && Number.isFinite(numericEpoch)
        ? new Date(numericEpoch)
        : new Date(trimmed)
    return Number.isNaN(candidate.getTime()) ? fallback : candidate
  }
  return fallback
}

function normalizeVaultId(raw: string | null | undefined): string | null {
  const value = String(raw ?? '').trim()
  if (!value) return null
  return isVaultId(value) ? value : deriveLegacyVaultId(value)
}

function resolveVaultIdForName(vaultName: string, options?: DiskResyncOptions): string {
  const mapped = options?.vaultIdByName?.[vaultName]
  const fromMap = normalizeVaultId(mapped)
  if (fromMap) return fromMap
  return deriveLegacyVaultId(vaultName)
}

export async function upsertAssistantFromDiskFile(
  deps: { repo: AssistantRepository; fileService: AssistantFileService },
  fileId: string,
  vaultId: string,
  vaultName?: string | null
): Promise<boolean> {
  const raw = await deps.fileService.readAssistant(fileId, vaultName)
  const data = normalizeDiskAssistantRecord(raw)
  if (!data?.id || typeof data.name !== 'string') {
    return false
  }

  const normalizedCreatedAt = coercePersistedDate(data.createdAt)
  const normalizedUpdatedAt = coercePersistedDate(data.updatedAt, normalizedCreatedAt)
  if (normalizedCreatedAt) {
    data.createdAt = normalizedCreatedAt
  } else {
    delete data.createdAt
  }
  if (normalizedUpdatedAt) {
    data.updatedAt = normalizedUpdatedAt
  } else {
    delete data.updatedAt
  }

  if (data.avatarPath != null) {
    data.avatarPath =
      normalizePersistedAvatarPath(data.avatarPath) ?? normalizeAssistantAvatarPath(data.avatarPath)
  }

  const existing = await deps.repo.findById(fileId, vaultId)
  if (existing) {
    if (!shouldApplyDiskAssistantRecord(data.updatedAt, existing.updatedAt)) {
      return true
    }
    await deps.repo.update(
      fileId,
      pickDefinedAssistantUpdate(data) as UpdateAssistantInput,
      vaultId
    )
  } else {
    await deps.repo.create({ ...(data as InsertAssistantInput), vaultId })
  }
  return true
}

export async function fullResyncAssistantsFromDisks(
  deps: {
    repo: AssistantRepository
    fileService: AssistantFileService
    fallbackVaultId: string | null
  },
  options?: DiskResyncOptions
): Promise<void> {
  const vaultNames = [
    ...new Set((options?.diskVaultNames ?? []).map((n) => n.trim()).filter(Boolean))
  ]

  if (vaultNames.length > 0) {
    const allFiles = await deps.fileService.listAssistantsAcrossVaults(vaultNames)
    const scannedVaultIds = new Set<string>()

    if (allFiles.length === 0) {
      logger.warn(
        '[AssistantManager] cross-vault rescan found 0 assistant files; skip ghost cleanup',
        { diskVaultNames: vaultNames }
      )
    }

    for (const f of allFiles) {
      const vaultId = resolveVaultIdForName(f.vaultName, options)
      scannedVaultIds.add(vaultId)
      await upsertAssistantFromDiskFile(deps, f.id, vaultId, f.vaultName)
    }

    for (const vaultId of scannedVaultIds) {
      const fileIds = new Set(
        allFiles
          .filter((f) => resolveVaultIdForName(f.vaultName, options) === vaultId)
          .map((f) => f.id)
      )
      const dbRows = await deps.repo.findAll(vaultId)
      for (const dbRecord of dbRows) {
        if (!fileIds.has(dbRecord.id)) {
          await deps.repo.delete(dbRecord.id, vaultId)
        }
      }
    }
    return
  }

  const vaultId =
    normalizeVaultId(options?.activeVaultId) ??
    (options?.activeVaultName
      ? resolveVaultIdForName(options.activeVaultName, options)
      : deps.fallbackVaultId)
  if (!vaultId) return

  const allFiles = await deps.fileService.listAllAssistants()
  const allDb = await deps.repo.findAll(vaultId)

  if (allFiles.length === 0 && allDb.length > 0) {
    logger.warn(
      '[AssistantManager] active-vault rescan found 0 assistant files; skip ghost cleanup',
      { vaultId, dbCount: allDb.length }
    )
    return
  }

  for (const f of allFiles) {
    await upsertAssistantFromDiskFile(deps, f.id, vaultId)
  }

  const fileIds = new Set(allFiles.map((f) => f.id))
  for (const dbRecord of allDb) {
    if (!fileIds.has(dbRecord.id)) {
      await deps.repo.delete(dbRecord.id, vaultId)
    }
  }
}
