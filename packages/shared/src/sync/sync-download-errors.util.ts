const REMOTE_NOT_FOUND_CODES = new Set([
  'NotFound',
  'NoSuchKey',
  'SYNC_FILE_NOT_FOUND',
  'FILE_NOT_FOUND'
])

/** 远端文件下载/删除失败是否应视为「远端对象不存在或已删除」 */
export function isIncrementalSyncRemoteFileNotFoundError(error: unknown, depth = 0): boolean {
  if (depth > 4) return false
  if (error == null) return false
  if (typeof error !== 'object') {
    const message = String(error)
    return (
      message.includes('404') ||
      message.includes('SYNC_FILE_NOT_FOUND') ||
      message.toLowerCase().includes('not found')
    )
  }
  const err = error as {
    code?: unknown
    status?: unknown
    statusCode?: unknown
    message?: unknown
    cause?: unknown
  }
  const code = typeof err.code === 'string' ? err.code.trim() : ''
  const message = typeof err.message === 'string' ? err.message : ''
  if (
    REMOTE_NOT_FOUND_CODES.has(code) ||
    err.status === 404 ||
    err.statusCode === 404 ||
    message.includes('SYNC_FILE_NOT_FOUND') ||
    message.includes('Not Found') ||
    message.includes('404') ||
    message.toLowerCase().includes('not found')
  ) {
    return true
  }
  return err.cause !== undefined
    ? isIncrementalSyncRemoteFileNotFoundError(err.cause, depth + 1)
    : false
}

/** 本地文件在扫描后至读取上传前是否已从磁盘消失（ENOENT 竞态） */
export function isIncrementalSyncLocalFileMissingError(error: unknown, depth = 0): boolean {
  if (depth > 4 || error == null) return false
  if (typeof error !== 'object') {
    return String(error).includes('ENOENT')
  }
  const err = error as { code?: unknown; message?: unknown; cause?: unknown }
  if (err.code === 'ENOENT') return true
  if (typeof err.message === 'string' && /\bENOENT\b/.test(err.message)) return true
  return err.cause !== undefined
    ? isIncrementalSyncLocalFileMissingError(err.cause, depth + 1)
    : false
}
