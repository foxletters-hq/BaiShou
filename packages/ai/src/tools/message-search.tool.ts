/**
 * MessageSearchTool — 跨会话历史消息搜索
 *
 * 基于关键词搜索历史对话消息，实现跨会话记忆。
 * 无关键词但带日期时，按时间列出压缩前原文。
 * 返回结果附带 sessionId / messageId / #orderIndex 与 [含图片: fileName]，便于衔接 session_recall。
 */

import { z } from 'zod'
import { AgentTool, type ToolContext, type ToolMessageSearchHit } from './agent.tool'
import {
  clampToolDateListFetchLimit,
  clampToolDateListLimit,
  formatCalendarDateRangeLabel,
  TOOL_DATE_LIST_DEFAULT_LIMIT,
  validateOptionalCalendarDateRange
} from './calendar-date-range.util'

const messageSearchParams = z.object({
  query: z
    .string()
    .optional()
    .describe(
      'Search keyword or phrase. Omit or leave empty to list original messages in a date range.'
    ),
  limit: z
    .number()
    .optional()
    .describe(
      'Maximum number of results to return. Defaults to 10 for keyword search, 20 for date listing.'
    ),
  start_date: z
    .string()
    .optional()
    .describe('Optional local calendar start date (YYYY-MM-DD) inclusive.'),
  end_date: z
    .string()
    .optional()
    .describe('Optional local calendar end date (YYYY-MM-DD) inclusive.'),
  session_id: z
    .string()
    .optional()
    .describe(
      'Optional session id from session_list. Restricts search or date listing to one conversation.'
    )
})

function formatHitMetadata(hit: ToolMessageSearchHit): string {
  const tags: string[] = []
  if (hit.sessionId) tags.push(`sessionId=${hit.sessionId}`)
  if (hit.messageId) tags.push(`messageId=${hit.messageId}`)
  if (typeof hit.orderIndex === 'number') tags.push(`#${hit.orderIndex}`)
  return tags.length > 0 ? ` [${tags.join(' | ')}]` : ''
}

function formatMessageHits(results: ToolMessageSearchHit[], heading: string): string {
  const lines: string[] = [`${heading}\n`]
  let hasRecallRef = false

  for (let i = 0; i < results.length; i++) {
    const r = results[i]!
    const role = r.role === 'user' ? '用户' : 'AI'
    const meta = formatHitMetadata(r)
    if (meta) hasRecallRef = true
    const imageTag =
      r.imageFileNames && r.imageFileNames.length > 0
        ? ` [含图片: ${r.imageFileNames.join(', ')}]`
        : ''
    lines.push(`${i + 1}. [${role}] 会话「${r.sessionTitle}」(${r.date})${meta}`)
    lines.push(`   ${r.snippet}${imageTag}`)
    lines.push('')
  }

  if (hasRecallRef) {
    lines.push(
      '提示：可调用 session_recall（传入 session_id 与 around_message_id / around_order_index，或 mode="image" + image_file_name）查看压缩前完整上下文或重看原图。'
    )
  }

  return lines.join('\n')
}

export class MessageSearchTool extends AgentTool<typeof messageSearchParams> {
  readonly name = 'message_search'

  readonly description =
    'Search or list the original pre-compression text of past conversation messages across sessions. ' +
    'With a keyword, this searches original user/assistant text, not compaction summaries. ' +
    'Without a keyword, both start_date and end_date are required to list original message snippets in that local calendar window. ' +
    'Optional start_date/end_date also narrow keyword results. ' +
    'Optional session_id from session_list restricts results to one conversation. ' +
    'Returns matching message snippets with session title, local timestamp, sessionId, messageId, #orderIndex, and [含图片: fileName] markers. ' +
    'After finding a relevant hit, call session_recall to expand full uncompressed surrounding turns or re-view historical images.'

  readonly parameters = messageSearchParams

  override get category(): string {
    return 'memory'
  }

  async execute(args: z.infer<typeof messageSearchParams>, context: ToolContext): Promise<string> {
    const query = (args.query ?? '').trim()
    const dates = validateOptionalCalendarDateRange(args.start_date, args.end_date)
    if ('error' in dates) return dates.error

    const hasBothDates = Boolean(dates.startDate && dates.endDate)
    if (!query && !hasBothDates) {
      return 'Error: 请提供搜索关键词，或同时提供 start_date 和 end_date 按时间列出消息。'
    }

    const sessionId = args.session_id?.trim() || undefined

    const vaultId = String(context.vaultId ?? '').trim()
    if (!vaultId) {
      return 'Error: 缺少工作空间上下文，无法搜索消息。'
    }

    const searcher = context.messageSearcher
    if (!searcher) {
      return '消息搜索服务未配置。'
    }

    try {
      if (!query) {
        const lister = searcher.listMessagesInDateRange
        if (!lister) {
          return '消息按时间列举服务未配置。'
        }
        const limit = clampToolDateListLimit(args.limit ?? TOOL_DATE_LIST_DEFAULT_LIMIT)
        const fetchLimit = clampToolDateListFetchLimit(limit + 1)
        const results = await lister.call(searcher, vaultId, fetchLimit, {
          startDate: dates.startDate,
          endDate: dates.endDate,
          ...(sessionId ? { sessionId } : {})
        })
        const rangeLabel = formatCalendarDateRangeLabel(dates.startDate, dates.endDate)
        if (results.length === 0) {
          return `${rangeLabel} 没有历史消息。`
        }
        const truncated = results.length > limit
        const shown = truncated ? results.slice(0, limit) : results
        const heading = `找到 ${shown.length} 条 ${rangeLabel} 的历史消息：`
        const body = formatMessageHits(shown, heading)
        return truncated ? `${body}仅显示最近 ${limit} 条，该时段可能还有更多。` : body
      }

      const limit = args.limit ?? 10
      const results = await searcher.searchMessages(query, limit, vaultId, {
        startDate: dates.startDate,
        endDate: dates.endDate,
        ...(sessionId ? { sessionId } : {})
      })

      if (results.length === 0) {
        return `未找到包含「${query}」的历史消息。`
      }

      return formatMessageHits(results, `找到 ${results.length} 条包含「${query}」的历史消息：`)
    } catch (e) {
      return `搜索失败：${e instanceof Error ? e.message : String(e)}`
    }
  }
}
