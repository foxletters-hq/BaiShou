/**
 * 日记附件 URL 规范化与本地协议路径转换（桌面/移动共用基础规则）
 */

const DIARY_ATTACHMENT_RELATIVE_RE = /^(?:\.\/)?attachment\//i
const WINDOWS_DRIVE_SEGMENT_RE = /^[a-zA-Z]:$/

/** 剥离 Markdown 尖括号目的地 `<...>` */
export function stripMarkdownImageAngleBrackets(raw: string): string {
  const trimmed = raw.trim()
  if (trimmed.startsWith('<') && trimmed.endsWith('>') && trimmed.length > 2) {
    return trimmed.slice(1, -1).trim()
  }
  return trimmed
}

/** 判断是否为日记相对附件路径（兼容 `attachment/...` 与 `./attachment/...`） */
export function isDiaryAttachmentRelativeSrc(src: string | null | undefined): boolean {
  if (!src) return false
  const cleaned = stripMarkdownImageAngleBrackets(src).replace(/\\/g, '/')
  return DIARY_ATTACHMENT_RELATIVE_RE.test(cleaned)
}

/** 判断图片 src 是否已解析为可加载地址（非空且非未解析的相对 attachment/ 路径） */
export function isResolvedDiaryImageSrc(src: string | null | undefined): boolean {
  if (!src) return false
  const cleaned = stripMarkdownImageAngleBrackets(src)
  if (!cleaned) return false
  return !isDiaryAttachmentRelativeSrc(cleaned)
}

/** 剥离 `./` 与 `attachment/` 前缀，返回附件目录内相对路径 */
export function stripDiaryAttachmentPrefix(src: string): string {
  return stripMarkdownImageAngleBrackets(src)
    .replace(/\\/g, '/')
    .replace(DIARY_ATTACHMENT_RELATIVE_RE, '')
}

function encodeOsPathSegment(segment: string, isFirstSegment: boolean): string {
  if (isFirstSegment && WINDOWS_DRIVE_SEGMENT_RE.test(segment)) {
    return segment
  }
  return encodeURIComponent(segment)
}

function encodeMarkdownPathSegment(segment: string): string {
  try {
    return encodeURIComponent(decodeURIComponent(segment))
  } catch {
    return encodeURIComponent(segment)
  }
}

/**
 * 将日记中的相对附件引用（`attachment/...` / `./attachment/...`）解析为桌面端 `local:///` URL：
 * - 非相对附件地址（`https://`、`data:`、`blob:`、`local://` 等）原样返回，避免误拼路径
 * - 统一编码 `#`、`?`、`%`、空格与中文，兼容已有 percent-encoding 而不二次编码
 * - POSIX 路径使用标准三斜杠 `local:///Users/...`，避免四斜杠 `local:////Users/...`
 */
export function resolveDesktopDiaryAttachmentUrl(rawSrc: string, basePath?: string | null): string {
  const cleaned = stripMarkdownImageAngleBrackets(rawSrc)
  if (!cleaned || !isDiaryAttachmentRelativeSrc(cleaned)) {
    return cleaned
  }

  const trimmedBase = basePath?.trim()
  if (!trimmedBase) {
    return cleaned
  }

  const normalizedBase = trimmedBase.replace(/\\/g, '/').replace(/\/+$/, '')
  const baseParts = normalizedBase
    .replace(/^\/+/, '')
    .split('/')
    .filter(Boolean)
    .map((seg, idx) => encodeOsPathSegment(seg, idx === 0))

  const relParts = stripDiaryAttachmentPrefix(cleaned)
    .split('/')
    .filter((seg) => seg.length > 0 && seg !== '.')
    .map((seg) => encodeMarkdownPathSegment(seg))

  if (baseParts.length === 0 || relParts.length === 0) {
    return cleaned
  }

  return `local:///${baseParts.join('/')}/${relParts.join('/')}`
}

function safeDecodePathSegment(segment: string): string {
  try {
    return decodeURIComponent(segment)
  } catch {
    return segment
  }
}

/**
 * 将桌面端 `local://` 图片 URL 还原为本机绝对路径（自动剥离 `?query` / `#hash` 并兼容 POSIX 与 Windows 盘符）
 */
export function localProtocolSrcToFilePath(src: string): string {
  const withoutQueryOrHash = src.split(/[?#]/)[0] ?? ''
  if (!withoutQueryOrHash.toLowerCase().startsWith('local://')) {
    return withoutQueryOrHash
  }

  // Chromium 对标准 scheme 会把 `local:///D:/a.png` 规范化成 `local://D/a.png`
  const driveHostMatch = /^local:\/\/([a-zA-Z])\/(.*)$/i.exec(withoutQueryOrHash)
  if (driveHostMatch) {
    const drive = driveHostMatch[1]!
    const rest = (driveHostMatch[2] ?? '').split('/').map(safeDecodePathSegment).join('/')
    return `${drive}:/${rest}`
  }

  const stripped = withoutQueryOrHash.replace(/^local:\/\/\/+/i, '')
  const decoded = stripped.split('/').map(safeDecodePathSegment).join('/')
  if (/^[a-zA-Z]:\//.test(decoded)) {
    return decoded
  }
  return `/${decoded.replace(/^\/+/, '')}`
}

/**
 * 仅在失败恢复/显式刷新时为 `local://` 图片附加轻量缓存破坏参数，触发浏览器重新发起本地协议请求
 */
export function appendLocalImageRetryParam(src: string, retryEpoch: number): string {
  if (retryEpoch <= 0 || !src.toLowerCase().startsWith('local://')) {
    return src
  }
  const [withoutHash, hash] = src.split('#')
  const separator = withoutHash!.includes('?') ? '&' : '?'
  const next = `${withoutHash}${separator}baishou_img_r=${retryEpoch}`
  return hash !== undefined ? `${next}#${hash}` : next
}
