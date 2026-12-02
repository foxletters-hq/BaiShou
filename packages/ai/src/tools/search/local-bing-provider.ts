import { logger } from '@baishou/shared'
import { resolveBingClickThroughUrl } from './bing-search-url.util'
import {
  LocalSearchProvider,
  LOCAL_SEARCH_MAX_URL_RESULTS,
  type SearchItem
} from './local-search-provider'

function decodeHtmlEntities(raw: string): string {
  return raw
    .replace(/&amp;/gi, '&')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&#x27;|&apos;/gi, "'")
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&#(\d+);/g, (_m, dec: string) => {
      const code = Number.parseInt(dec, 10)
      return Number.isFinite(code) ? String.fromCodePoint(code) : _m
    })
    .replace(/&#x([0-9a-f]+);/gi, (_m, hex: string) => {
      const code = Number.parseInt(hex, 16)
      return Number.isFinite(code) ? String.fromCodePoint(code) : _m
    })
}

function stripHtmlTags(raw: string): string {
  return decodeHtmlEntities(raw.replace(/<[^>]+>/g, ' '))
    .replace(/\s+/g, ' ')
    .trim()
}

function extractBingBlockSnippet(blockHtml: string): string | undefined {
  const captionMatch = blockHtml.match(
    /<div[^>]*class="[^"]*\bb_caption\b[^"]*"[^>]*>([\s\S]*?)<\/div>/i
  )
  const searchArea = captionMatch?.[1] ?? blockHtml
  const pMatch = searchArea.match(/<p[^>]*>([\s\S]*?)<\/p>/i)
  if (pMatch?.[1]) {
    const cleaned = stripHtmlTags(pMatch[1])
    if (cleaned) return cleaned
  }
  const algoSlugMatch = blockHtml.match(
    /<div[^>]*class="[^"]*\bb_algoSlug\b[^"]*"[^>]*>([\s\S]*?)<\/div>/i
  )
  if (algoSlugMatch?.[1]) {
    const cleaned = stripHtmlTags(algoSlugMatch[1])
    if (cleaned) return cleaned
  }
  return undefined
}

/**
 * Bing 国内直连搜索提供者
 * 支持 Electron 隐藏窗口或纯 HTTP 直连抓取 cn.bing.com 搜索页面并解析标题、链接与摘要
 */
export class LocalBingProvider extends LocalSearchProvider {
  constructor(fetchSearchPageFn?: (url: string) => Promise<string>) {
    super('local-bing', 'https://cn.bing.com/search?q=%s', fetchSearchPageFn)
  }

  protected buildSearchUrl(query: string, maxResults: number): string {
    const count = Math.min(Math.max(maxResults, 1), LOCAL_SEARCH_MAX_URL_RESULTS)
    return `https://cn.bing.com/search?q=${encodeURIComponent(query)}&count=${count}`
  }

  /**
   * 解析 Bing 搜索结果 HTML（兼容桌面版与移动版 b_algo 结构，并同步提取摘要）
   */
  protected parseSearchResults(html: string): SearchItem[] {
    const results: SearchItem[] = []
    const seenUrls = new Set<string>()

    try {
      // 按 li.b_algo 起点切分，避免结果块内部嵌套子列表 <li> 导致非贪婪匹配提前截断
      const algoStartRegex = /<li[^>]*class="[^"]*\bb_algo\b[^"]*"[^>]*>/gi
      const startIndices: number[] = []
      let startMatch: RegExpExecArray | null
      while ((startMatch = algoStartRegex.exec(html)) !== null) {
        startIndices.push(startMatch.index)
      }

      for (let i = 0; i < startIndices.length; i += 1) {
        const start = startIndices[i]!
        const nextStart = startIndices[i + 1] ?? html.length
        const rawSlice = html.slice(start, nextStart)
        const listEndIdx = rawSlice.search(/<\/ol>/i)
        const block = listEndIdx >= 0 ? rawSlice.slice(0, listEndIdx) : rawSlice

        const anchorMatch = block.match(
          /<h2[^>]*>[\s\S]*?<a[^>]*href="([^"]*)"[^>]*>([\s\S]*?)<\/a>[\s\S]*?<\/h2>/i
        )
        if (!anchorMatch) continue

        const rawHref = decodeHtmlEntities(anchorMatch[1] ?? '').trim()
        const title = stripHtmlTags(anchorMatch[2] ?? '')
        if (
          !rawHref ||
          !title ||
          (!rawHref.startsWith('http://') && !rawHref.startsWith('https://'))
        ) {
          continue
        }

        const resolvedUrl = resolveBingClickThroughUrl(rawHref)
        if (seenUrls.has(resolvedUrl)) continue
        seenUrls.add(resolvedUrl)

        const snippet = extractBingBlockSnippet(block)
        results.push({
          title,
          url: resolvedUrl,
          ...(snippet ? { snippet } : {})
        })
      }

      // 若未匹配到标准 li.b_algo，尝试备用解析所有 h2 > a 链接
      if (results.length === 0) {
        const fallbackRegex =
          /<h2[^>]*>[\s\S]*?<a[^>]*href="([^"]*)"[^>]*>([\s\S]*?)<\/a>[\s\S]*?<\/h2>/gi
        let match: RegExpExecArray | null
        while ((match = fallbackRegex.exec(html)) !== null) {
          const rawHref = decodeHtmlEntities(match[1] ?? '').trim()
          const title = stripHtmlTags(match[2] ?? '')
          if (
            rawHref &&
            title &&
            (rawHref.startsWith('http://') || rawHref.startsWith('https://'))
          ) {
            const resolvedUrl = resolveBingClickThroughUrl(rawHref)
            if (!seenUrls.has(resolvedUrl)) {
              seenUrls.add(resolvedUrl)
              results.push({ title, url: resolvedUrl })
            }
          }
        }
      }
    } catch (error: unknown) {
      logger.error(
        '[LocalBingProvider] Failed to parse Bing search HTML:',
        error instanceof Error ? error.message : String(error)
      )
    }

    return results
  }
}

export const localBingProvider = new LocalBingProvider()
