import i18n from 'i18next'
import { shadowConnectionManager, ShadowIndexRepository } from '@baishou/database'
import {
  coerceDiaryCalendarDate,
  deriveLegacyVaultId,
  formatLocalDate,
  isVaultId,
  logger,
  parseDateStr,
  type SharedMemoryCopyPreview
} from '@baishou/shared'
import { quarterlySummariesForMonthCascade } from './summary-cascade.util'

interface LocaleDict {
  yearly: string
  quarterly: string
  monthly: string
  weekly: string
  diary: string
  subTitle: (months: number) => string
}

const LOCALE_TRANSLATIONS: Record<string, LocaleDict> = {
  zh: {
    yearly: i18n.t('auto.packages.core.src.summary.summary.context.L24', '[年总结]'),
    quarterly: i18n.t('auto.packages.core.src.summary.summary.context.L25', '[季度总结]'),
    monthly: i18n.t('auto.packages.core.src.summary.summary.context.L26', '[月总结]'),
    weekly: i18n.t('auto.packages.core.src.summary.summary.context.L27', '[周总结]'),
    diary: i18n.t('auto.packages.core.src.summary.summary.context.L28', '[日记]'),
    subTitle: (months) => `包含最近 ${months} 个月的关键人生节点记录与回忆`
  },
  zh_TW: {
    yearly: i18n.t('auto.packages.core.src.summary.summary.context.L33', '[年總結]'),
    quarterly: i18n.t('auto.packages.core.src.summary.summary.context.L34', '[季度總結]'),
    monthly: i18n.t('auto.packages.core.src.summary.summary.context.L35', '[月總結]'),
    weekly: i18n.t('auto.packages.core.src.summary.summary.context.L36', '[周總結]'),
    diary: i18n.t('auto.packages.core.src.summary.summary.context.L37', '[日記]'),
    subTitle: (months) => `包含最近 ${months} 個月的關鍵人生節點記錄與回憶`
  },
  en: {
    yearly: '[Yearly Summary]',
    quarterly: '[Quarterly Summary]',
    monthly: '[Monthly Summary]',
    weekly: '[Weekly Summary]',
    diary: '[Diary]',
    subTitle: (months) => `Includes key life events and memories from the past ${months} months`
  },
  ja: {
    yearly: i18n.t('auto.packages.core.src.summary.summary.context.L55', '[年次のまとめ]'),
    quarterly: i18n.t('auto.packages.core.src.summary.summary.context.L56', '[四半期のまとめ]'),
    monthly: i18n.t('auto.packages.core.src.summary.summary.context.L57', '[月次のまとめ]'),
    weekly: i18n.t('auto.packages.core.src.summary.summary.context.L58', '[週次のまとめ]'),
    diary: i18n.t('auto.packages.core.src.summary.summary.context.L59', '[日記]'),
    subTitle: (months) => `過去 ${months} ヶ月間の主要な人生の節目と记录を含みます`
  }
}

function resolveLocaleDict(locale?: string): LocaleDict {
  const normalized = (locale || 'zh').toLowerCase().replace('-', '_')
  if (normalized.startsWith('zh_tw') || normalized.startsWith('zh_hk')) {
    return LOCALE_TRANSLATIONS['zh_TW']!
  }
  if (normalized.startsWith('en')) return LOCALE_TRANSLATIONS['en']!
  if (normalized.startsWith('ja')) return LOCALE_TRANSLATIONS['ja']!
  return LOCALE_TRANSLATIONS['zh']!
}

function coerceSummaryDate(value: string | Date): Date {
  return coerceDiaryCalendarDate(value) ?? new Date(value)
}

function toMonthKey(date: Date): string {
  return `${date.getFullYear()}${String(date.getMonth() + 1).padStart(2, '0')}`
}

/** 共同回忆回溯窗口起点（锚定参考日所在月往前 N 个月的 1 日 00:00，避免 31 号 setMonth 溢出跳月） */
export function computeLookbackCutoffDate(
  lookbackMonths: number,
  referenceDate: Date = new Date()
): Date {
  return new Date(
    referenceDate.getFullYear(),
    referenceDate.getMonth() - lookbackMonths,
    1,
    0,
    0,
    0,
    0
  )
}

export function formatLookbackCutoffIso(
  lookbackMonths: number,
  referenceDate: Date = new Date()
): string {
  return formatLocalDate(computeLookbackCutoffDate(lookbackMonths, referenceDate))
}

export type SharedContextDiaryRow = {
  date: string
  rawContent?: string | null
}

export type SharedContextSummaryRow = {
  type: string
  startDate: string | Date
  endDate: string | Date
  content?: string | null
}

type SharedMemoryItemKind = 'yearly' | 'quarterly' | 'monthly' | 'weekly' | 'diary'

type SharedMemoryItem =
  | { date: Date; data: SharedContextSummaryRow; kind: Exclude<SharedMemoryItemKind, 'diary'> }
  | { date: Date; data: SharedContextDiaryRow; kind: 'diary' }

type ResolvedSharedMemoryItems = {
  yList: SharedContextSummaryRow[]
  qList: SharedContextSummaryRow[]
  visibleMonths: SharedContextSummaryRow[]
  visibleWeeks: SharedContextSummaryRow[]
  visibleDiaries: SharedContextDiaryRow[]
  allItems: SharedMemoryItem[]
}

export type SharedMemoryWindowOptions = {
  /** Lookback anchor (default: now). Generation inject should pass target period startDate. */
  referenceDate?: Date
  /** Exclusive upper bound: keep items ending strictly before this date. */
  untilExclusive?: Date
}

export type SharedMemoryBuildOptions = SharedMemoryWindowOptions & {
  locale?: string
  userCopyPrefix?: string
}

/** 将总结覆盖的月份打入覆盖集合（用于级联过滤） */
function markMonthsCovered(s: SharedContextSummaryRow, coveredMonthKeys: Set<string>): void {
  const start = coerceSummaryDate(s.startDate)
  const end = coerceSummaryDate(s.endDate)
  const current = new Date(start.getFullYear(), start.getMonth(), 1)
  const endMonth = new Date(end.getFullYear(), end.getMonth(), 1)
  while (current <= endMonth) {
    coveredMonthKeys.add(toMonthKey(current))
    current.setMonth(current.getMonth() + 1)
  }
}

/** 判断总结覆盖的全部月份是否都已被更高级别总结折叠 */
function isSummaryCoveredByMonths(
  s: SharedContextSummaryRow,
  coveredMonthKeys: ReadonlySet<string>
): boolean {
  const start = coerceSummaryDate(s.startDate)
  const end = coerceSummaryDate(s.endDate)
  const current = new Date(start.getFullYear(), start.getMonth(), 1)
  const endMonth = new Date(end.getFullYear(), end.getMonth(), 1)
  let checked = 0
  while (current <= endMonth) {
    checked += 1
    if (!coveredMonthKeys.has(toMonthKey(current))) return false
    current.setMonth(current.getMonth() + 1)
  }
  return checked > 0
}

/** 非最新完整年份的年报参与级联折叠同年的季/月/周报，保留最新完整年份的季报可见 */
function yearlySummariesForCascade(
  yList: SharedContextSummaryRow[],
  referenceDate: Date
): SharedContextSummaryRow[] {
  if (yList.length === 0) return []
  const latestCompletedYear = referenceDate.getFullYear() - 1
  let maxYearlyEndYear = -Infinity
  for (const y of yList) {
    const year = coerceSummaryDate(y.endDate).getFullYear()
    if (year > maxYearlyEndYear) maxYearlyEndYear = year
  }
  const latestYearThreshold = Math.max(latestCompletedYear, maxYearlyEndYear)
  return yList.filter((y) => coerceSummaryDate(y.endDate).getFullYear() < latestYearThreshold)
}

function resolveSharedMemoryItems(
  summaries: SharedContextSummaryRow[],
  diaries: SharedContextDiaryRow[],
  lookbackMonths: number,
  window?: SharedMemoryWindowOptions
): ResolvedSharedMemoryItems {
  const referenceDate = window?.referenceDate ?? new Date()
  const untilExclusive = window?.untilExclusive
  const cutoffDate = computeLookbackCutoffDate(lookbackMonths, referenceDate)

  const relevantSummaries = (summaries || []).filter((s) => {
    const end = coerceSummaryDate(s.endDate)
    if (!(end > cutoffDate)) return false
    if (untilExclusive && !(end < untilExclusive)) return false
    return true
  })

  const yList: SharedContextSummaryRow[] = []
  const rawQList: SharedContextSummaryRow[] = []
  const mList: SharedContextSummaryRow[] = []
  const wList: SharedContextSummaryRow[] = []
  for (const s of relevantSummaries) {
    if (s.type === 'yearly') yList.push(s)
    else if (s.type === 'quarterly') rawQList.push(s)
    else if (s.type === 'monthly') mList.push(s)
    else if (s.type === 'weekly') wList.push(s)
  }

  const coveredMonthKeys = new Set<string>()
  for (const y of yearlySummariesForCascade(yList, referenceDate)) {
    markMonthsCovered(y, coveredMonthKeys)
  }

  const qList = rawQList.filter((q) => !isSummaryCoveredByMonths(q, coveredMonthKeys))
  for (const q of quarterlySummariesForMonthCascade(qList)) markMonthsCovered(q, coveredMonthKeys)

  const visibleMonths = mList.filter(
    (m) => !coveredMonthKeys.has(toMonthKey(coerceSummaryDate(m.startDate)))
  )
  for (const m of visibleMonths) markMonthsCovered(m, coveredMonthKeys)

  const visibleWeeks = wList.filter(
    (w) => !coveredMonthKeys.has(toMonthKey(coerceSummaryDate(w.endDate)))
  )

  // 按实际存在的周报闭区间 [startDate, endDate] 遮蔽日记，避免缺失周报时形成记忆黑洞
  const visibleWeekRanges = visibleWeeks
    .map((w) => {
      const start = coerceSummaryDate(w.startDate)
      const end = coerceSummaryDate(w.endDate)
      if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) return null
      const startKey = formatLocalDate(start)
      const endKey = formatLocalDate(end)
      return startKey <= endKey ? { startKey, endKey } : { startKey: endKey, endKey: startKey }
    })
    .filter((r): r is { startKey: string; endKey: string } => r !== null)

  const cutoffMs = cutoffDate.getTime()
  const upperExclusiveMs = untilExclusive ? untilExclusive.getTime() : null
  const refMs = referenceDate.getTime()

  // 每篇日记仅执行一次 parseDateStr，同时完成窗口筛选、级联覆盖过滤与 allItems 组装
  const visibleDiaries: SharedContextDiaryRow[] = []
  const allItems: SharedMemoryItem[] = []
  for (const i of yList)
    allItems.push({ date: coerceSummaryDate(i.startDate), data: i, kind: 'yearly' })
  for (const i of qList)
    allItems.push({ date: coerceSummaryDate(i.startDate), data: i, kind: 'quarterly' })
  for (const i of visibleMonths) {
    allItems.push({ date: coerceSummaryDate(i.startDate), data: i, kind: 'monthly' })
  }
  for (const i of visibleWeeks) {
    allItems.push({ date: coerceSummaryDate(i.startDate), data: i, kind: 'weekly' })
  }
  for (const d of diaries) {
    const dDate = parseDateStr(d.date)
    const dMs = dDate.getTime()
    if (dMs < cutoffMs) continue
    if (upperExclusiveMs !== null ? !(dMs < upperExclusiveMs) : dMs > refMs) continue
    if (coveredMonthKeys.has(toMonthKey(dDate))) continue
    const dKey = formatLocalDate(dDate)
    if (visibleWeekRanges.some((r) => dKey >= r.startKey && dKey <= r.endKey)) continue
    visibleDiaries.push(d)
    allItems.push({ date: dDate, data: d, kind: 'diary' })
  }

  allItems.sort((a, b) => a.date.getTime() - b.date.getTime())
  return { yList, qList, visibleMonths, visibleWeeks, visibleDiaries, allItems }
}

function resolvePrefixByKind(tDict: LocaleDict): Record<SharedMemoryItemKind, string> {
  return {
    yearly: tDict.yearly,
    quarterly: tDict.quarterly,
    monthly: tDict.monthly,
    weekly: tDict.weekly,
    diary: tDict.diary
  }
}

function buildSharedContextBody(
  allItems: SharedMemoryItem[],
  lookbackMonths: number,
  locale?: string
): string {
  const tDict = resolveLocaleDict(locale)
  const prefixByKind = resolvePrefixByKind(tDict)
  const formattedParts = allItems.map((item) => {
    const content = item.kind === 'diary' ? item.data.rawContent || '' : item.data.content || ''
    return `## ${prefixByKind[item.kind]} ${formatLocalDate(item.date)}\n\n${content}`
  })
  if (formattedParts.length === 0) return ''
  return `${tDict.subTitle(lookbackMonths)}\n\n${formattedParts.join('\n\n---\n\n')}`
}

function applyUserCopyPrefix(text: string, userCopyPrefix?: string): string {
  const prefix = userCopyPrefix?.trim()
  return prefix && text ? `${prefix}\n\n${text}` : text
}

function estimateSharedContextMetrics(
  allItems: SharedMemoryItem[],
  lookbackMonths: number,
  locale?: string,
  userCopyPrefix?: string
): { estimatedChars: number; estimatedTokens: number } {
  if (allItems.length === 0) return { estimatedChars: 0, estimatedTokens: 0 }

  const tDict = resolveLocaleDict(locale)
  const prefixByKind = resolvePrefixByKind(tDict)
  const header = `${tDict.subTitle(lookbackMonths)}\n`
  const separatorLen = '\n\n---\n\n'.length

  let bodyChars = 0
  for (let i = 0; i < allItems.length; i++) {
    const item = allItems[i]!
    const content = item.kind === 'diary' ? item.data.rawContent || '' : item.data.content || ''
    // 等价于 `## ${prefix} ${YYYY-MM-DD}\n\n${content}`.length（3 + prefix + 1 + 10 + 2 + content）
    bodyChars += 16 + prefixByKind[item.kind].length + content.length
    if (i > 0) bodyChars += separatorLen
  }

  let estimatedChars = header.length + 1 + bodyChars
  const trimmedPrefix = userCopyPrefix?.trim()
  if (trimmedPrefix) estimatedChars += trimmedPrefix.length + 2
  return {
    estimatedChars,
    estimatedTokens: estimatedChars > 0 ? Math.ceil(estimatedChars / 3) : 0
  }
}

function emptySharedMemoryCopyPreview(lookbackMonths: number): SharedMemoryCopyPreview {
  return {
    lookbackMonths,
    yearly: 0,
    quarterly: 0,
    monthly: 0,
    weekly: 0,
    diary: 0,
    total: 0,
    estimatedChars: 0,
    estimatedTokens: 0
  }
}

function resolveSharedContextVaultId(vaultNameOrId: string): string {
  return isVaultId(vaultNameOrId) ? vaultNameOrId : deriveLegacyVaultId(vaultNameOrId)
}

export function computeSharedMemoryCopyPreview(
  summaries: SharedContextSummaryRow[],
  diaries: SharedContextDiaryRow[],
  lookbackMonths: number,
  options?: SharedMemoryBuildOptions
): SharedMemoryCopyPreview {
  const { yList, qList, visibleMonths, visibleWeeks, visibleDiaries, allItems } =
    resolveSharedMemoryItems(summaries, diaries, lookbackMonths, {
      referenceDate: options?.referenceDate,
      untilExclusive: options?.untilExclusive
    })
  const yearly = yList.length
  const quarterly = qList.length
  const monthly = visibleMonths.length
  const weekly = visibleWeeks.length
  const diary = visibleDiaries.length
  const { estimatedChars, estimatedTokens } = estimateSharedContextMetrics(
    allItems,
    lookbackMonths,
    options?.locale,
    options?.userCopyPrefix
  )
  return {
    lookbackMonths,
    yearly,
    quarterly,
    monthly,
    weekly,
    diary,
    total: yearly + quarterly + monthly + weekly + diary,
    estimatedChars,
    estimatedTokens
  }
}

/** 构建共同回忆 Markdown 文本（级联过滤被高级别总结覆盖的低级别条目） */
export async function buildSharedContextText(
  summaries: SharedContextSummaryRow[],
  lookbackMonths: number,
  locale?: string,
  options?: {
    diaries?: SharedContextDiaryRow[]
    vaultName?: string
    userCopyPrefix?: string
    referenceDate?: Date
    untilExclusive?: Date
  }
): Promise<string> {
  const memoryWindow: SharedMemoryWindowOptions = {
    referenceDate: options?.referenceDate,
    untilExclusive: options?.untilExclusive
  }
  const referenceDate = memoryWindow.referenceDate ?? new Date()

  let diaries: SharedContextDiaryRow[]
  if (options?.diaries) {
    diaries = options.diaries
  } else {
    const shadowDb = shadowConnectionManager.getDb()
    if (!shadowDb || !options?.vaultName) return ''
    const shadowRepo = new ShadowIndexRepository(
      shadowDb as ConstructorParameters<typeof ShadowIndexRepository>[0],
      resolveSharedContextVaultId(options.vaultName)
    )
    diaries = await shadowRepo.listContentSinceDate(
      formatLookbackCutoffIso(lookbackMonths, referenceDate)
    )
  }

  const { allItems } = resolveSharedMemoryItems(summaries, diaries, lookbackMonths, memoryWindow)
  if (allItems.length === 0) return ''
  return applyUserCopyPrefix(
    buildSharedContextBody(allItems, lookbackMonths, locale),
    options?.userCopyPrefix
  )
}

export async function handleBuildSharedContext(
  summaries: SharedContextSummaryRow[],
  lookbackMonths: number,
  locale?: string,
  vaultName?: string,
  userCopyPrefix?: string
): Promise<string> {
  try {
    return await buildSharedContextText(summaries, lookbackMonths, locale, {
      vaultName,
      userCopyPrefix
    })
  } catch (e) {
    logger.error('[SummaryIPC] buildSharedContext error:', e instanceof Error ? e : undefined)
    return ''
  }
}

export async function handleBuildSharedContextPreview(
  summaries: SharedContextSummaryRow[],
  lookbackMonths: number,
  vaultName?: string,
  options?: SharedMemoryBuildOptions
): Promise<SharedMemoryCopyPreview> {
  try {
    const shadowDb = shadowConnectionManager.getDb()
    if (!shadowDb || !vaultName) return emptySharedMemoryCopyPreview(lookbackMonths)
    const shadowRepo = new ShadowIndexRepository(
      shadowDb as ConstructorParameters<typeof ShadowIndexRepository>[0],
      resolveSharedContextVaultId(vaultName)
    )
    const referenceDate = options?.referenceDate ?? new Date()
    const diaries = await shadowRepo.listContentSinceDate(
      formatLookbackCutoffIso(lookbackMonths, referenceDate)
    )
    return computeSharedMemoryCopyPreview(summaries, diaries, lookbackMonths, options)
  } catch (e) {
    logger.error(
      '[SummaryIPC] buildSharedContextPreview error:',
      e instanceof Error ? e : undefined
    )
    return emptySharedMemoryCopyPreview(lookbackMonths)
  }
}
