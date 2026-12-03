export * from '../DateSelect/date-select.utils'

/** 仅当显式筛选了非当前自然月（历史/其他月份）时才高亮，当前默认月份保持中性展示 */
export function isNonCurrentMonthSelected(
  selectedMonth: Date | null | undefined,
  now: Date = new Date()
): boolean {
  if (!selectedMonth) return false
  return (
    selectedMonth.getFullYear() !== now.getFullYear() || selectedMonth.getMonth() !== now.getMonth()
  )
}

/** @deprecated 仅保留 MONTH_I18N_KEYS 兼容，新代码请用 DateSelect */
export const MONTH_I18N_KEYS = [
  'month_jan',
  'month_feb',
  'month_mar',
  'month_apr',
  'month_may',
  'month_jun',
  'month_jul',
  'month_aug',
  'month_sep',
  'month_oct',
  'month_nov',
  'month_dec'
] as const
