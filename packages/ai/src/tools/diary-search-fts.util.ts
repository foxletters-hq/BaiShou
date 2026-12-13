import type { ToolContext } from './agent.tool'

function normalizeDiaryDayKey(rawDate: string): string {
  const trimmed = rawDate.trim()
  if (!trimmed) return ''
  const tIdx = trimmed.indexOf('T')
  return tIdx >= 0 ? trimmed.slice(0, tIdx) : trimmed.slice(0, 10)
}

export function resolveDiarySearchResultLimit(
  argsLimit: number | undefined,
  userConfig?: Record<string, unknown>
): number {
  const custom = userConfig?.customConfigs
  const raw =
    custom && typeof custom === 'object'
      ? (custom as Record<string, { max_results?: unknown }>).diary_search?.max_results
      : undefined
  const configured =
    typeof raw === 'number' && Number.isFinite(raw)
      ? Math.min(50, Math.max(1, Math.floor(raw)))
      : undefined
  const requested =
    typeof argsLimit === 'number' && Number.isFinite(argsLimit)
      ? Math.max(1, Math.floor(argsLimit))
      : (configured ?? 10)
  return configured != null ? Math.min(requested, configured) : Math.min(requested, 50)
}

export async function runDiarySearchViaFts(
  args: { query: string; start_date?: string; end_date?: string; limit?: number },
  context: ToolContext
): Promise<string> {
  const normalizedQuery = args.query.trim().replace(/\s+/g, ' ')
  if (!normalizedQuery) {
    return 'Error: Query contains no valid keywords.'
  }
  if (!context.diarySearcher) {
    return 'Error: Diary search is not available. Please ensure diary index is synced.'
  }

  const limit = resolveDiarySearchResultLimit(args.limit, context.userConfig)
  const startDate = args.start_date?.trim() || undefined
  const endDate = args.end_date?.trim() || undefined

  // 单次下推 OR + BM25 相关性排序查询：消除日期后置截断与首词贪婪饿死
  const ftsResults = await context.diarySearcher.searchFTS(normalizedQuery, limit, {
    ...(startDate ? { startDate } : {}),
    ...(endDate ? { endDate } : {}),
    operator: 'OR',
    sortBy: 'relevance'
  })

  const seenDates = new Set<string>()
  const results: Array<{ date: string; snippet: string }> = []

  for (const r of ftsResults) {
    const dayKey = normalizeDiaryDayKey(r.date)
    if (!dayKey) continue
    if (startDate && dayKey < startDate) continue
    if (endDate && dayKey > endDate) continue
    if (seenDates.has(dayKey)) continue
    seenDates.add(dayKey)

    results.push({
      date: dayKey,
      snippet: r.contentSnippet || '(no preview)'
    })
    if (results.length >= limit) break
  }

  if (results.length === 0) {
    return `No diary entries found matching "${args.query}".`
  }

  const lines = [`Found ${results.length} diary entries matching "${args.query}" (FTS):\n`]
  for (const r of results) {
    lines.push(`## ${r.date}`)
    lines.push(r.snippet)
    lines.push('')
  }

  return lines.join('\n')
}
