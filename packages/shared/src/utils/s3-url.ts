/** 规范化 S3 endpoint（去首尾空白、反斜杠转正斜杠、折叠路径重复斜杠、去末尾多余斜杠、补全协议） */
export function normalizeS3Endpoint(endpoint: string): string {
  let safe = (endpoint || '').trim().replace(/\\/g, '/')
  if (!safe) return 'http://localhost'
  if (!/^https?:\/\//i.test(safe)) {
    const host = (safe.split('/')[0] || '').toLowerCase().split(':')[0] || ''
    const isLocal =
      host === 'localhost' ||
      host === '127.0.0.1' ||
      host.endsWith('.local') ||
      /^10\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(host) ||
      /^192\.168\.\d{1,3}\.\d{1,3}$/.test(host) ||
      /^172\.(1[6-9]|2\d|3[0-1])\.\d{1,3}\.\d{1,3}$/.test(host)
    safe = `${isLocal ? 'http' : 'https'}://${safe.replace(/^\/+/, '')}`
  }
  const schemeMatch = /^(https?:\/\/)(.*)$/i.exec(safe)
  if (schemeMatch) {
    const scheme = schemeMatch[1]!.toLowerCase()
    const rest = schemeMatch[2]!.replace(/\/+/g, '/').replace(/^\/+/, '').replace(/\/+$/, '')
    return rest ? `${scheme}${rest}` : 'http://localhost'
  }
  return safe.replace(/\/+$/, '')
}

const IPV4_HOST = /^\d{1,3}(\.\d{1,3}){3}$/

/** 是否使用 path-style 寻址（localhost / 局域网 IP 等） */
export function shouldUseS3PathStyle(endpoint: string): boolean {
  try {
    const host = new URL(normalizeS3Endpoint(endpoint)).hostname.toLowerCase()
    if (host === 'localhost' || host === '127.0.0.1') return true
    return IPV4_HOST.test(host)
  } catch {
    return false
  }
}

/** 规范化桶内前缀，非空时保证单个 trailing slash；显式 `/`（或纯斜杠）规范为空根目录前缀 */
export function normalizeS3BasePath(path?: string): string {
  const trimmed = (path ?? '').trim()
  if (!trimmed) return 'backup_sync/'
  const cleaned = trimmed
    .replace(/\\/g, '/')
    .replace(/\/+/g, '/')
    .replace(/^\/+|\/+$/g, '')
  return cleaned ? `${cleaned}/` : ''
}

function s3Origin(endpoint: string): { origin: string; uri: URL; usePathStyle: boolean } {
  const uri = new URL(normalizeS3Endpoint(endpoint))
  const port = uri.port ? `:${uri.port}` : ''
  const origin = `${uri.protocol}//${uri.hostname}${port}`
  return { origin, uri, usePathStyle: shouldUseS3PathStyle(endpoint) }
}

/**
 * AWS Sig V4 对象 key 路径段编码。
 * 与 encodeURIComponent 不同：额外编码 !'()*，须与签名 canonical URI 一致。
 */
export function encodeS3ObjectKeySegment(segment: string): string {
  return encodeURIComponent(segment).replace(
    /[!'()*]/g,
    (ch) => `%${ch.charCodeAt(0).toString(16).toUpperCase()}`
  )
}

/** 构建 ListObjectsV2 URL */
export function buildS3ListUrl(options: {
  endpoint: string
  bucket: string
  prefix: string
  maxKeys?: number
  continuationToken?: string
}): string {
  const { origin, uri, usePathStyle } = s3Origin(options.endpoint)
  const port = uri.port ? `:${uri.port}` : ''
  const params = new URLSearchParams({ 'list-type': '2', prefix: options.prefix })
  if (options.maxKeys != null) {
    params.set('max-keys', String(options.maxKeys))
  }
  if (options.continuationToken) {
    params.set('continuation-token', options.continuationToken)
  }
  const query = params.toString()

  if (usePathStyle) {
    return `${origin}/${options.bucket}?${query}`
  }
  return `${uri.protocol}//${options.bucket}.${uri.hostname}${port}/?${query}`
}

/** 构建对象 URL（路径段逐段编码） */
export function buildS3ObjectUrl(options: {
  endpoint: string
  bucket: string
  objectKey: string
}): string {
  const { origin, uri, usePathStyle } = s3Origin(options.endpoint)
  const port = uri.port ? `:${uri.port}` : ''
  const encodedKey = options.objectKey
    .split('/')
    .map((seg) => encodeS3ObjectKeySegment(seg))
    .join('/')

  if (usePathStyle) {
    return `${origin}/${options.bucket}/${encodedKey}`
  }
  return `${uri.protocol}//${options.bucket}.${uri.hostname}${port}/${encodedKey}`
}

/** 构建带 query 的对象 URL（multipart initiate / uploadPart / complete 等） */
export function buildS3ObjectUrlWithQuery(options: {
  endpoint: string
  bucket: string
  objectKey: string
  query: Record<string, string>
}): string {
  const url = new URL(
    buildS3ObjectUrl({
      endpoint: options.endpoint,
      bucket: options.bucket,
      objectKey: options.objectKey
    })
  )
  for (const [key, value] of Object.entries(options.query)) {
    url.searchParams.set(key, value)
  }
  return url.toString()
}
