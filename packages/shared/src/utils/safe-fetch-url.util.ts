/**
 * HTTP(S) 地址校验。
 * 知识库导入允许内网；代理发起的 url_read 仍走公网限制，降低 SSRF。
 */

/** 用户常省略协议；缺省补 https://，已有 scheme 的保持原样。 */
export function normalizeHttpUrl(url: string): string {
  const trimmed = url?.trim() ?? ''
  if (!trimmed) return trimmed
  if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(trimmed)) return trimmed
  return `https://${trimmed.replace(/^\/\//, '')}`
}

function assertHttpOrHttpsUrl(url: string): URL {
  const trimmed = normalizeHttpUrl(url)
  if (!trimmed) throw new Error('url is required')

  let parsed: URL
  try {
    parsed = new URL(trimmed)
  } catch {
    throw new Error('invalid url')
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('only http/https urls are allowed')
  }
  return parsed
}

function isIpv4(host: string): boolean {
  const parts = host.split('.')
  if (parts.length !== 4) return false
  return parts.every((part) => {
    if (!/^\d{1,3}$/.test(part)) return false
    const n = Number(part)
    return Number.isInteger(n) && n >= 0 && n <= 255
  })
}

function isBlockedIpv4(host: string): boolean {
  if (!isIpv4(host)) return false
  const octets = host.split('.').map(Number)
  const a = octets[0]!
  const b = octets[1]!
  if (a === 10) return true
  if (a === 127) return true
  if (a === 0) return true
  if (a === 172 && b >= 16 && b <= 31) return true
  if (a === 192 && b === 168) return true
  if (a === 169 && b === 254) return true // link-local / cloud metadata
  if (a === 100 && b >= 64 && b <= 127) return true // CGNAT
  return false
}

function extractMappedIpv4FromIpv6(host: string): string | null {
  if (!host.startsWith('::ffff:')) return null
  const tail = host.slice('::ffff:'.length)
  if (isIpv4(tail)) return tail
  const hexMatch = /^([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(tail)
  if (!hexMatch) return null
  const hi = Number.parseInt(hexMatch[1]!, 16)
  const lo = Number.parseInt(hexMatch[2]!, 16)
  return `${(hi >>> 8) & 0xff}.${hi & 0xff}.${(lo >>> 8) & 0xff}.${lo & 0xff}`
}

function isBlockedHostname(hostname: string): boolean {
  const host = hostname.replace(/^\[|\]$/g, '').toLowerCase()
  if (!host) return true
  if (host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local')) return true
  if (host === '::1' || host === '::' || host === '0.0.0.0') return true
  const mappedIpv4 = extractMappedIpv4FromIpv6(host)
  if (mappedIpv4) {
    return isBlockedIpv4(mappedIpv4)
  }
  if (host.includes(':') && (/^f[cd][0-9a-f]{2}:/.test(host) || /^fe[89ab][0-9a-f]:/.test(host))) {
    // IPv6 ULA (fc00::/7) / link-local (fe80::/10)
    return true
  }
  if (isBlockedIpv4(host)) return true
  return false
}

/**
 * 只要求 http/https，允许内网 / 本机（知识库用户主动导入）。
 */
export function assertSafeHttpUrl(url: string): void {
  assertHttpOrHttpsUrl(url)
}

/**
 * @throws Error 当 URL 非法或指向私网/本机
 */
export function assertSafePublicHttpUrl(url: string): void {
  const parsed = assertHttpOrHttpsUrl(url)
  if (isBlockedHostname(parsed.hostname)) {
    throw new Error('private or local network url is blocked')
  }
}
