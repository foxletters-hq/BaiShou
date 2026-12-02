import { z } from 'zod'
import { logger } from '@baishou/shared'
import { AgentTool } from './agent.tool'
import type { ToolContext } from './agent.tool'
import { fetchWithDeepSeek } from './search/deepseek-search'
import { fetchUrlAsMarkdown } from './search/url-to-markdown'
import {
  EMPTY_WEB_PAGE_MESSAGE,
  UNAVAILABLE_WEB_PAGE_MESSAGE,
  limitWebPlainText
} from './search/web-content.util'
import { normalizeWebSearchEngine, resolveWebSearchLimits } from './search/web-search-config.util'

const urlReadParams = z.object({
  url: z.string().url().describe('The exact URL of the webpage or resource you want to read.'),
  query: z
    .string()
    .optional()
    .describe(
      'Optional. If the targeted webpage is very long, provide a focus sentence/question here to extract the most relevant segments using vector RAG.'
    )
})

function isUnusableFetchedText(text: string): boolean {
  const trimmed = text.trim()
  return !trimmed || trimmed === EMPTY_WEB_PAGE_MESSAGE || trimmed === UNAVAILABLE_WEB_PAGE_MESSAGE
}

export class UrlReadTool extends AgentTool<typeof urlReadParams> {
  readonly name = 'url_read'

  readonly description =
    'Read the text content of a specific webpage URL directly. ' +
    'Use this when you have a specific link you want to analyze or summarize, instead of searching the whole web.'

  readonly parameters = urlReadParams

  private async tryDeepSeekFetchFallback(url: string, context: ToolContext): Promise<string> {
    const engine = normalizeWebSearchEngine(
      context.userConfig?.web_search_engine as string | undefined
    )
    const deepseekKey = (context.userConfig?.deepseek_api_key as string | undefined)?.trim() || ''
    if (engine !== 'deepseek' || !deepseekKey) {
      return ''
    }

    try {
      const fetched = await fetchWithDeepSeek(url, deepseekKey)
      if (fetched.markdown.trim()) {
        logger.info(`[UrlReadTool] DeepSeek Fetch API fallback succeeded for ${url}`)
        return fetched.markdown.trim()
      }
    } catch (fallbackErr: unknown) {
      logger.warn(
        `[UrlReadTool] DeepSeek Fetch API fallback failed for ${url}:`,
        fallbackErr instanceof Error ? fallbackErr.message : String(fallbackErr)
      )
    }
    return ''
  }

  async execute(args: z.infer<typeof urlReadParams>, context: ToolContext): Promise<string> {
    let plainText = ''
    let primaryFailed = false

    try {
      if (context.webSearchResultFetcher) {
        plainText = await context.webSearchResultFetcher(args.url)
      } else {
        const fetched = await fetchUrlAsMarkdown(args.url)
        plainText = fetched.markdown
      }
    } catch (err: unknown) {
      primaryFailed = true
      logger.warn(
        `[UrlReadTool] Primary fetch failed for ${args.url}:`,
        err instanceof Error ? err.message : String(err)
      )
    }

    if (primaryFailed || isUnusableFetchedText(plainText)) {
      const fallbackMarkdown = await this.tryDeepSeekFetchFallback(args.url, context)
      if (fallbackMarkdown) {
        plainText = fallbackMarkdown
        primaryFailed = false
      }
    }

    if (primaryFailed) {
      return UNAVAILABLE_WEB_PAGE_MESSAGE
    }

    if (isUnusableFetchedText(plainText)) {
      return plainText || EMPTY_WEB_PAGE_MESSAGE
    }

    try {
      const limits = resolveWebSearchLimits(context.userConfig)
      const ragEnabled =
        (context.userConfig?.web_search_rag_enabled as boolean | undefined) !== false

      plainText = await limitWebPlainText(plainText, {
        query: args.query,
        limit: limits.plainSnippetLength,
        embeddingService: context.embeddingService,
        ragEnabled
      })

      return plainText || EMPTY_WEB_PAGE_MESSAGE
    } catch {
      return UNAVAILABLE_WEB_PAGE_MESSAGE
    }
  }
}
