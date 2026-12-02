/**
 * 同步相对路径安全校验：拒绝绝对路径与 `..` 穿越。
 * 供 renameFile / manifest 键等入口共用。
 */

export class UnsafeSyncRelPathError extends Error {
  readonly path: string

  constructor(path: string, reason?: string) {
    super(reason ?? `Unsafe sync relative path: ${path}`)
    this.name = 'UnsafeSyncRelPathError'
    this.path = path
  }
}

/** 云同步虚拟路径最大字符长度（与 BaiShou-Cloud syncVirtualPathSchema 对齐） */
export const SYNC_VIRTUAL_PATH_MAX_LENGTH = 1024

const SYNC_CONTROL_CHAR_RE = /[\x00-\x1f\x7f]/

/**
 * 校验同步相对虚拟路径是否符合后端 `syncVirtualPathSchema`：
 * - 非空且长度 <= 1024
 * - 禁止首尾空白、段首尾空白与控制字符（`\x00-\x1f`, `\x7f`）
 * - 禁止反斜杠 `\`、首尾 `/`、连续 `//`、盘符前缀、`.` 或 `..` 段
 */
export function isValidSyncVirtualRelPath(relPath: string): boolean {
  if (
    typeof relPath !== 'string' ||
    relPath.length === 0 ||
    relPath.length > SYNC_VIRTUAL_PATH_MAX_LENGTH
  ) {
    return false
  }
  if (relPath !== relPath.trim() || SYNC_CONTROL_CHAR_RE.test(relPath)) {
    return false
  }
  if (
    relPath.includes('\\') ||
    relPath.startsWith('/') ||
    relPath.endsWith('/') ||
    relPath.includes('//') ||
    /^[A-Za-z]:/.test(relPath)
  ) {
    return false
  }
  const segments = relPath.split('/')
  return (
    segments.length > 0 &&
    !segments.some((seg) => seg.length === 0 || seg === '.' || seg === '..' || seg !== seg.trim())
  )
}

/**
 * 规范化并断言同步相对路径安全（与 BaiShou-Cloud `syncVirtualPathSchema` 对齐）。
 * - 统一 `/` 分隔并去掉前导 `/`
 * - 严禁首尾空白或路径段首尾空白（防止 `.trim()` 导致云端路径与本地磁盘真实文件名脱节）
 * - 严禁控制字符（`\x00-\x1f`, `\x7f`）、超长路径（> 1024）、盘符绝对路径、尾随 `/`、空段（`a//b`）、`.` / `..` 段
 */
export function assertSafeSyncRelPath(relPath: string): string {
  if (typeof relPath !== 'string') {
    throw new UnsafeSyncRelPathError(String(relPath), 'Sync relative path must be a string')
  }
  if (!relPath || !relPath.trim()) {
    throw new UnsafeSyncRelPathError(relPath, 'Sync relative path must not be empty')
  }
  if (SYNC_CONTROL_CHAR_RE.test(relPath)) {
    throw new UnsafeSyncRelPathError(
      relPath,
      `Sync relative path must not contain control characters: ${JSON.stringify(relPath)}`
    )
  }
  if (relPath !== relPath.trim()) {
    throw new UnsafeSyncRelPathError(
      relPath,
      `Sync relative path must not have leading or trailing whitespace: ${JSON.stringify(relPath)}`
    )
  }
  const slashNormalized = relPath.replace(/\\/g, '/')
  if (/^[A-Za-z]:/.test(slashNormalized)) {
    throw new UnsafeSyncRelPathError(relPath, 'Sync relative path must not be absolute')
  }
  if (slashNormalized.endsWith('/')) {
    throw new UnsafeSyncRelPathError(
      relPath,
      `Sync relative path must not end with '/': ${relPath}`
    )
  }
  if (slashNormalized.replace(/^\/+/, '').includes('//')) {
    throw new UnsafeSyncRelPathError(
      relPath,
      `Sync relative path must not contain empty '//' segments: ${relPath}`
    )
  }
  const normalized = slashNormalized.replace(/^\/+/, '')
  if (!normalized) {
    throw new UnsafeSyncRelPathError(relPath, 'Sync relative path must not be empty')
  }
  if (normalized.length > SYNC_VIRTUAL_PATH_MAX_LENGTH) {
    throw new UnsafeSyncRelPathError(
      relPath,
      `Sync relative path exceeds max length ${SYNC_VIRTUAL_PATH_MAX_LENGTH}: ${relPath.length}`
    )
  }
  const segments = normalized.split('/')
  for (const seg of segments) {
    if (!seg || seg === '.' || seg === '..') {
      throw new UnsafeSyncRelPathError(
        relPath,
        `Sync relative path must not contain '.' or '..' segments: ${relPath}`
      )
    }
    if (seg !== seg.trim()) {
      throw new UnsafeSyncRelPathError(
        relPath,
        `Sync relative path segment must not have leading or trailing whitespace: ${JSON.stringify(relPath)}`
      )
    }
  }
  return normalized
}
