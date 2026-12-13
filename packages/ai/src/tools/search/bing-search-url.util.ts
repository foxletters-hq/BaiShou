import { logger } from '@baishou/shared'

/**
 * 解析 Bing 搜索结果中的 ck/a 跳转链接，还原目标 URL。
 * Bing 在 `u` 查询参数里存放 Base64（可能为 URL-safe 无填充格式）编码的目标地址（前两字符为版本前缀）。
 */
export function resolveBingClickThroughUrl(href: string): string {
  const normalizedHref = href.replace(/&amp;/gi, '&').trim()
  try {
    const link = new URL(normalizedHref)
    const encodedTarget = link.searchParams.get('u')
    if (!encodedTarget || encodedTarget.length <= 2) {
      return normalizedHref
    }

    const decoded = decodeBase64Utf8(encodedTarget.slice(2))
    if (decoded.startsWith('http://') || decoded.startsWith('https://')) {
      return decoded
    }
    return normalizedHref
  } catch (error: unknown) {
    const detail = error instanceof Error ? error.message : String(error)
    logger.warn('[BingSearchUrl] failed to resolve redirect:', detail)
    return normalizedHref
  }
}

function decodeBase64Utf8(input: string): string {
  const standardBase64 = input.replace(/-/g, '+').replace(/_/g, '/')
  const paddingNeeded = (4 - (standardBase64.length % 4)) % 4
  const padded = standardBase64 + '='.repeat(paddingNeeded)

  if (typeof Buffer !== 'undefined') {
    return Buffer.from(padded, 'base64').toString('utf8')
  }

  if (typeof atob === 'function') {
    const binary = atob(padded)
    const bytes = new Uint8Array(binary.length)
    for (let i = 0; i < binary.length; i += 1) {
      bytes[i] = binary.charCodeAt(i)
    }
    if (typeof TextDecoder !== 'undefined') {
      return new TextDecoder('utf-8').decode(bytes)
    }
    return binary
  }

  throw new Error('Base64 decoder unavailable')
}
