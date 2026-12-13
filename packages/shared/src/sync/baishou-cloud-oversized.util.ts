import type { TFunction } from 'i18next'

export interface SyncOversizedFileItem {
  filePath: string
  sizeBytes: number
  maxSingleFileSizeBytes?: number
}

export interface FileTooLargeForPlanErrorShape {
  code?: unknown
  relPath?: unknown
  sizeBytes?: unknown
  maxSingleFileSizeBytes?: unknown
  details?: {
    sizeBytes?: unknown
    maxSingleFileSizeBytes?: unknown
  }
  message?: unknown
}

const OVERSIZED_BATCH_SUMMARY_RE =
  /以下文件超出当前套餐单文件上限未上传：([\s\S]+?)，请移除超大文件或升级套餐/

const OVERSIZED_SINGLE_SUMMARY_RE = /—\s*超限文件：(.+?)(?:\s*\[reqId=[^\]]+\])?\s*\)?\s*$/

const REQ_ID_SUFFIX_RE = /(\s*\[reqId=[^\]]+\])\s*$/i

function toPositiveFiniteInt(val: unknown): number | undefined {
  if (typeof val === 'number' && Number.isFinite(val) && val > 0) {
    return Math.trunc(val)
  }
  return undefined
}

/**
 * 将字节数格式化为易读 MB（整数不带 `.0`，如 `100 MB`，非整数保留 1 位小数，如 `107.2 MB`）。
 */
export function formatSyncSizeMb(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 MB'
  const mb = bytes / (1024 * 1024)
  if (mb < 0.1) return '0.1 MB'
  const rounded = Math.round(mb * 10) / 10
  return Number.isInteger(rounded) ? `${rounded} MB` : `${rounded.toFixed(1)} MB`
}

export function formatSyncOversizedFileEntry(
  item: SyncOversizedFileItem,
  limitLabel = '上限'
): string {
  const sizeMb = item.sizeBytes > 0 ? formatSyncSizeMb(item.sizeBytes) : ''
  const maxMb =
    item.maxSingleFileSizeBytes && item.maxSingleFileSizeBytes > 0
      ? formatSyncSizeMb(item.maxSingleFileSizeBytes)
      : ''
  if (sizeMb && maxMb) {
    return `${item.filePath} (${sizeMb} / ${limitLabel} ${maxMb})`
  }
  if (sizeMb) {
    return `${item.filePath} (${sizeMb})`
  }
  return item.filePath
}

export function formatSyncOversizedFilesSummary(
  items: readonly SyncOversizedFileItem[],
  options?: { maxVisible?: number; limitLabel?: string }
): string {
  const maxVisible = Math.max(1, options?.maxVisible ?? 3)
  const limitLabel = options?.limitLabel ?? '上限'
  const head = items
    .slice(0, maxVisible)
    .map((item) => formatSyncOversizedFileEntry(item, limitLabel))
  if (items.length > maxVisible) {
    return `${head.join('、')} 等 ${items.length} 个文件`
  }
  return head.join('、')
}

export function isFileTooLargeForPlanError(err: unknown): boolean {
  if (typeof err === 'string') {
    return err.includes('FILE_TOO_LARGE_FOR_PLAN')
  }
  if (!err || typeof err !== 'object') return false
  const rec = err as FileTooLargeForPlanErrorShape & { cause?: unknown }
  if (typeof rec.code === 'string' && rec.code.trim().toUpperCase() === 'FILE_TOO_LARGE_FOR_PLAN') {
    return true
  }
  if (typeof rec.message === 'string' && rec.message.includes('FILE_TOO_LARGE_FOR_PLAN')) {
    return true
  }
  if (rec.cause && rec.cause !== err) {
    return isFileTooLargeForPlanError(rec.cause)
  }
  return false
}

/**
 * 在 `/v1/sync/upload-prepare` 抛出 `403 FILE_TOO_LARGE_FOR_PLAN` 时，补齐 `code`、`relPath`、`sizeBytes` 与 `maxSingleFileSizeBytes` 元数据。
 */
export function attachFileTooLargeForPlanMetadata<T>(
  err: T,
  fallback: {
    relPath: string
    sizeBytes: number
    maxSingleFileSizeBytes?: number
  }
): T & {
  code: 'FILE_TOO_LARGE_FOR_PLAN'
  relPath: string
  sizeBytes: number
  maxSingleFileSizeBytes?: number
} {
  if (!err || typeof err !== 'object') {
    return err as T & {
      code: 'FILE_TOO_LARGE_FOR_PLAN'
      relPath: string
      sizeBytes: number
      maxSingleFileSizeBytes?: number
    }
  }
  const rec = err as Record<string, unknown> & FileTooLargeForPlanErrorShape
  rec.code = 'FILE_TOO_LARGE_FOR_PLAN'
  const resolvedRelPath =
    typeof rec.relPath === 'string' && rec.relPath.trim().length > 0
      ? rec.relPath.trim()
      : fallback.relPath
  const resolvedSizeBytes =
    toPositiveFiniteInt(rec.sizeBytes) ??
    toPositiveFiniteInt(rec.details?.sizeBytes) ??
    Math.max(0, Math.trunc(fallback.sizeBytes || 0))
  const resolvedMaxBytes =
    toPositiveFiniteInt(rec.maxSingleFileSizeBytes) ??
    toPositiveFiniteInt(rec.details?.maxSingleFileSizeBytes) ??
    toPositiveFiniteInt(fallback.maxSingleFileSizeBytes)

  rec.relPath = resolvedRelPath
  rec.sizeBytes = resolvedSizeBytes
  if (resolvedMaxBytes !== undefined) {
    rec.maxSingleFileSizeBytes = resolvedMaxBytes
  }

  if (typeof rec.message === 'string' && !rec.message.includes('— 超限文件：')) {
    const entryText = formatSyncOversizedFileEntry({
      filePath: resolvedRelPath,
      sizeBytes: resolvedSizeBytes,
      maxSingleFileSizeBytes: resolvedMaxBytes
    })
    if (REQ_ID_SUFFIX_RE.test(rec.message)) {
      rec.message = rec.message.replace(REQ_ID_SUFFIX_RE, ` — 超限文件：${entryText}$1`)
    } else {
      rec.message = `${rec.message} — 超限文件：${entryText}`
    }
  }
  return err as T & {
    code: 'FILE_TOO_LARGE_FOR_PLAN'
    relPath: string
    sizeBytes: number
    maxSingleFileSizeBytes?: number
  }
}

export function extractOversizedFileItem(
  err: unknown,
  fallbackFilePath: string,
  fallbackSizeBytes = 0
): SyncOversizedFileItem {
  if (err && typeof err === 'object') {
    const rec = err as FileTooLargeForPlanErrorShape
    const filePath =
      typeof rec.relPath === 'string' && rec.relPath.trim().length > 0
        ? rec.relPath.trim()
        : fallbackFilePath
    const sizeBytes =
      toPositiveFiniteInt(rec.sizeBytes) ??
      toPositiveFiniteInt(rec.details?.sizeBytes) ??
      Math.max(0, Math.trunc(fallbackSizeBytes || 0))
    const maxSingleFileSizeBytes =
      toPositiveFiniteInt(rec.maxSingleFileSizeBytes) ??
      toPositiveFiniteInt(rec.details?.maxSingleFileSizeBytes)
    return {
      filePath,
      sizeBytes,
      ...(maxSingleFileSizeBytes !== undefined ? { maxSingleFileSizeBytes } : {})
    }
  }
  return {
    filePath: fallbackFilePath,
    sizeBytes: Math.max(0, Math.trunc(fallbackSizeBytes || 0))
  }
}

/**
 * 当本轮增量同步其余正常文件已完成传输并保存基线、仅存在部分单文件因超出当前套餐单文件上限被跳过时抛出。
 */
export class SyncOversizedFilesError<TPartialResult = unknown> extends Error {
  public readonly code = 'FILE_TOO_LARGE_FOR_PLAN' as const
  public readonly oversizedFiles: readonly SyncOversizedFileItem[]
  public readonly partialResult?: TPartialResult

  constructor(oversizedFiles: readonly SyncOversizedFileItem[], partialResult?: TPartialResult) {
    const summary = formatSyncOversizedFilesSummary(oversizedFiles)
    super(
      `[FILE_TOO_LARGE_FOR_PLAN] 其余文件已同步完成；以下文件超出当前套餐单文件上限未上传：${summary}，请移除超大文件或升级套餐`
    )
    this.name = 'SyncOversizedFilesError'
    this.oversizedFiles = [...oversizedFiles]
    this.partialResult = partialResult
  }
}

export function extractOversizedFilesSummaryFromError(rawOrErr: unknown): string | null {
  if (rawOrErr && typeof rawOrErr === 'object') {
    const rec = rawOrErr as {
      oversizedFiles?: unknown
      cause?: unknown
      relPath?: unknown
      sizeBytes?: unknown
      maxSingleFileSizeBytes?: unknown
    }
    if (Array.isArray(rec.oversizedFiles) && rec.oversizedFiles.length > 0) {
      return formatSyncOversizedFilesSummary(rec.oversizedFiles as SyncOversizedFileItem[])
    }
    if (rec.cause && rec.cause !== rawOrErr) {
      const fromCause = extractOversizedFilesSummaryFromError(rec.cause)
      if (fromCause) return fromCause
    }
    if (typeof rec.relPath === 'string' && rec.relPath.trim().length > 0) {
      return formatSyncOversizedFileEntry(extractOversizedFileItem(rec, rec.relPath.trim()))
    }
  }

  const rawText =
    typeof rawOrErr === 'string'
      ? rawOrErr
      : rawOrErr instanceof Error
        ? rawOrErr.message
        : rawOrErr && typeof rawOrErr === 'object' && 'message' in rawOrErr
          ? String((rawOrErr as { message?: unknown }).message ?? '')
          : ''
  if (!rawText) return null

  const batchMatch = OVERSIZED_BATCH_SUMMARY_RE.exec(rawText)
  if (batchMatch?.[1]?.trim()) {
    return batchMatch[1].trim()
  }

  const singleMatch = OVERSIZED_SINGLE_SUMMARY_RE.exec(rawText)
  if (singleMatch?.[1]?.trim()) {
    return singleMatch[1].trim()
  }

  return null
}

/**
 * 统一解析 `FILE_TOO_LARGE_FOR_PLAN` 友好文案：
 * - 若包含具体超限文件名与体积摘要，清晰提示“其余文件已同步完成；以下文件超出当前套餐单文件上限未上传：<摘要>，请移除超大文件或升级套餐”；
 * - 若无具体文件信息（如纯错误码兜底），回退通用套餐单文件上限说明。
 */
export function resolveBaiShouCloudOversizedFilesError(
  rawOrErr: unknown,
  t: TFunction,
  genericFallback = '单个文件大小超出当前会员套餐上限，请压缩附件体积或升级更高档位会员套餐。'
): string {
  const filesSummary = extractOversizedFilesSummaryFromError(rawOrErr)
  if (filesSummary) {
    const defaultMsg = `其余文件已同步完成；以下文件超出当前套餐单文件上限未上传：${filesSummary}，请移除超大文件或升级套餐`
    const translated = t('data_sync.error_cloud_file_too_large_with_files', defaultMsg, {
      files: filesSummary
    })
    return typeof translated === 'string' && translated.includes('{{files}}')
      ? translated.replace(/\{\{\s*files\s*\}\}/g, filesSummary)
      : translated
  }
  return t('data_sync.error_cloud_file_too_large', genericFallback)
}
