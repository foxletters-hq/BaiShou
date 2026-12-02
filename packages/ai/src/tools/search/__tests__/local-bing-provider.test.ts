import { afterEach, describe, it, expect, vi } from 'vitest'
import { LocalBingProvider } from '../local-bing-provider'
import { resolveBingClickThroughUrl } from '../bing-search-url.util'
import { EMPTY_WEB_PAGE_MESSAGE } from '../web-content.util'

describe('LocalBingProvider', () => {
  const provider = new LocalBingProvider()

  afterEach(() => {
    vi.restoreAllMocks()
  })

  describe('buildSearchUrl', () => {
    it('targets domestic cn.bing.com without forcing English ensearch=1', () => {
      const url = (
        provider as unknown as { buildSearchUrl(q: string, n: number): string }
      ).buildSearchUrl('郑州天气', 6)
      expect(url).toBe('https://cn.bing.com/search?q=%E9%83%91%E5%B7%9E%E5%A4%A9%E6%B0%94&count=6')
      expect(url).not.toContain('ensearch=1')
    })
  })

  describe('parseSearchResults', () => {
    it('should parse Bing search results, HTML entities, nested lists, and captions from HTML', () => {
      const html = `
        <html>
          <body>
            <ol id="b_results">
              <li class="b_algo b_vtl_deeplinks">
                <h2><a href="https://www.bing.com/ck/a?!&amp;&amp;u=a1aHR0cHM6Ly9leGFtcGxlLmNvbQ&amp;ntb=1">Example &amp; Title</a></h2>
                <div class="b_caption"><p>Example <strong>snippet</strong> text</p></div>
                <ul><li><a href="https://example.com/sub">Sub link</a></li></ul>
              </li>
              <li class="b_algo">
                <h2><a href="https://www.bing.com/ck/a?u=a1aHR0cHM6Ly90ZXN0LmNvbQ==">Test Title</a></h2>
                <p>Test snippet</p>
              </li>
            </ol>
          </body>
        </html>
      `
      const results = (
        provider as unknown as {
          parseSearchResults(input: string): Array<{ title: string; url: string; snippet?: string }>
        }
      ).parseSearchResults(html)

      expect(results).toHaveLength(2)
      expect(results[0]).toEqual({
        title: 'Example & Title',
        url: 'https://example.com',
        snippet: 'Example snippet text'
      })
      expect(results[1]).toEqual({
        title: 'Test Title',
        url: 'https://test.com',
        snippet: 'Test snippet'
      })
    })

    it('should return empty array for invalid HTML', () => {
      const html = '<html><body>No results</body></html>'
      const results = (
        provider as unknown as { parseSearchResults(input: string): unknown[] }
      ).parseSearchResults(html)

      expect(results).toHaveLength(0)
    })

    it('should handle malformed HTML gracefully', () => {
      const html = '<div>malformed'
      const results = (
        provider as unknown as { parseSearchResults(input: string): unknown[] }
      ).parseSearchResults(html)

      expect(results).toHaveLength(0)
    })
  })

  describe('search fallback behavior', () => {
    it('falls back to Bing snippet when target page fetch fails or returns empty placeholder', async () => {
      const html = `
        <ol id="b_results">
          <li class="b_algo">
            <h2><a href="https://example.com/anti-bot">Protected News</a></h2>
            <div class="b_caption"><p>Bing summary preserved even if site blocks crawlers.</p></div>
          </li>
        </ol>
      `
      const customProvider = new LocalBingProvider(async () => html)
      const response = await customProvider.search(
        'Protected News',
        5,
        async () => EMPTY_WEB_PAGE_MESSAGE
      )

      expect(response.results).toEqual([
        {
          title: 'Protected News',
          url: 'https://example.com/anti-bot',
          content: 'Bing summary preserved even if site blocks crawlers.'
        }
      ])
    })

    it('falls back to direct HTTP fetch when injected fetchSearchPage returns empty HTML', async () => {
      const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue({
        ok: true,
        status: 200,
        statusText: 'OK',
        text: async () => `
          <ol id="b_results">
            <li class="b_algo">
              <h2><a href="https://example.com/http-bing">Direct HTTP Bing Result</a></h2>
              <div class="b_caption"><p>Snippet via direct HTTP.</p></div>
            </li>
          </ol>
        `
      } as unknown as Response)

      const customProvider = new LocalBingProvider(async () => '')
      const response = await customProvider.search(
        'Direct HTTP',
        3,
        async () => 'Full article fetched cleanly.'
      )

      expect(fetchSpy).toHaveBeenCalledTimes(1)
      expect(response.results).toHaveLength(1)
      expect(response.results[0]?.title).toBe('Direct HTTP Bing Result')
      expect(response.results[0]?.content).toBe('Full article fetched cleanly.')
    })
  })

  describe('resolveBingClickThroughUrl', () => {
    it('should decode Bing redirect URL', () => {
      const bingUrl = 'https://www.bing.com/ck/a?u=a1aHR0cHM6Ly9leGFtcGxlLmNvbQ=='
      expect(resolveBingClickThroughUrl(bingUrl)).toBe('https://example.com')
    })

    it('should decode HTML-escaped ampersand and unpadded URL-safe Base64 redirect URLs', () => {
      const encoded = Buffer.from('https://example.com/news?id=42&lang=zh', 'utf8')
        .toString('base64')
        .replace(/\+/g, '-')
        .replace(/\//g, '_')
        .replace(/=+$/, '')
      const bingUrl = `https://cn.bing.com/ck/a?!&amp;&amp;u=a1${encoded}&amp;ntb=1`
      expect(resolveBingClickThroughUrl(bingUrl)).toBe('https://example.com/news?id=42&lang=zh')
    })

    it('should return original URL if no u parameter', () => {
      const url = 'https://example.com'
      expect(resolveBingClickThroughUrl(url)).toBe(url)
    })

    it('should return original URL if decoding fails', () => {
      const url = 'https://www.bing.com/ck/a?u=invalid'
      expect(resolveBingClickThroughUrl(url)).toBe(url)
    })
  })
})
