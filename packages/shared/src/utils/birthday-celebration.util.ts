import { isDefaultGraphSelfName } from './diary-status-bar.util'
import { isValidUserBirthday, normalizeGraphAwakenNickname } from './graph-awaken.util'

export const BIRTHDAY_CELEBRATED_STORAGE_KEY = 'baishou:birthday-celebrated:v1'

export interface BirthdayCelebratedRecord {
  year: number
  monthDay: string
}

export interface BirthdayCelebrationInput {
  birthday?: string | null
  now?: Date
  onboardingCompleted: boolean
  celebratedRecord?: BirthdayCelebratedRecord | null
}

export interface BirthdayCelebrationDecision {
  shouldCelebrate: boolean
  year: number
  monthDay: string | null
}

interface ParsedBirthdayParts {
  year: number
  month: number
  day: number
  monthDay: string
}

const MONTH_DAY_PATTERN = /^\d{2}-\d{2}$/

export function isLeapYear(year: number): boolean {
  return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0
}

function parseBirthdayParts(birthday: string | null | undefined): ParsedBirthdayParts | null {
  const trimmed = birthday?.trim() ?? ''
  if (!isValidUserBirthday(trimmed)) {
    return null
  }
  const [yearStr, monthStr, dayStr] = trimmed.split('-')
  const year = Number(yearStr)
  const month = Number(monthStr)
  const day = Number(dayStr)
  if (!Number.isInteger(year) || !Number.isInteger(month) || !Number.isInteger(day)) {
    return null
  }
  return {
    year,
    month,
    day,
    monthDay: `${monthStr}-${dayStr}`
  }
}

export function extractBirthdayMonthDay(birthday: string | null | undefined): string | null {
  return parseBirthdayParts(birthday)?.monthDay ?? null
}

export function createBirthdayCelebratedRecord(
  birthday: string | null | undefined,
  now: Date = new Date()
): BirthdayCelebratedRecord | null {
  const year = now.getFullYear()
  if (Number.isNaN(year)) {
    return null
  }
  const monthDay = extractBirthdayMonthDay(birthday)
  if (!monthDay) {
    return null
  }
  return {
    year,
    monthDay
  }
}

export function parseBirthdayCelebratedRecord(
  raw: string | null | undefined
): BirthdayCelebratedRecord | null {
  if (!raw || typeof raw !== 'string') {
    return null
  }
  try {
    const parsed: unknown = JSON.parse(raw)
    if (typeof parsed !== 'object' || parsed === null) {
      return null
    }
    const yearValue = 'year' in parsed ? parsed.year : undefined
    const monthDayValue = 'monthDay' in parsed ? parsed.monthDay : undefined
    if (typeof yearValue !== 'number' || !Number.isInteger(yearValue)) {
      return null
    }
    if (typeof monthDayValue !== 'string' || !MONTH_DAY_PATTERN.test(monthDayValue)) {
      return null
    }
    return {
      year: yearValue,
      monthDay: monthDayValue
    }
  } catch {
    return null
  }
}

export function serializeBirthdayCelebratedRecord(record: BirthdayCelebratedRecord): string {
  return JSON.stringify({
    year: record.year,
    monthDay: record.monthDay
  })
}

export function resolveBirthdayDisplayNickname(nickname: string | null | undefined): string | null {
  const normalized = normalizeGraphAwakenNickname(nickname)
  if (!normalized || isDefaultGraphSelfName(normalized)) {
    return null
  }
  return normalized
}

export function isBirthdayMatchingDate(birthday: string | null | undefined, now: Date): boolean {
  const parts = parseBirthdayParts(birthday)
  if (!parts) {
    return false
  }
  const todayYear = now.getFullYear()
  if (Number.isNaN(todayYear)) {
    return false
  }
  // 拦截引导页默认当天日期或未来出生年份误触：仅允许往年出生（birthYear < todayYear）
  if (parts.year >= todayYear) {
    return false
  }

  const todayMonth = now.getMonth() + 1
  const todayDay = now.getDate()

  // 闰年 02-29 出生者：闰年在 02-29 当天触发，平年在 02-28 当天触发
  if (parts.month === 2 && parts.day === 29) {
    if (isLeapYear(todayYear)) {
      return todayMonth === 2 && todayDay === 29
    }
    return todayMonth === 2 && todayDay === 28
  }

  return parts.month === todayMonth && parts.day === todayDay
}

export function evaluateBirthdayCelebration(
  input: BirthdayCelebrationInput
): BirthdayCelebrationDecision {
  const now = input.now ?? new Date()
  const todayYear = now.getFullYear()
  if (Number.isNaN(todayYear) || !input.onboardingCompleted) {
    return {
      shouldCelebrate: false,
      year: Number.isNaN(todayYear) ? 0 : todayYear,
      monthDay: null
    }
  }

  const parts = parseBirthdayParts(input.birthday)
  if (!parts || !isBirthdayMatchingDate(input.birthday, now)) {
    return {
      shouldCelebrate: false,
      year: todayYear,
      monthDay: null
    }
  }

  const celebrated = input.celebratedRecord
  if (celebrated && celebrated.year === todayYear && celebrated.monthDay === parts.monthDay) {
    return {
      shouldCelebrate: false,
      year: todayYear,
      monthDay: parts.monthDay
    }
  }

  return {
    shouldCelebrate: true,
    year: todayYear,
    monthDay: parts.monthDay
  }
}

export function shouldTriggerBirthdayCelebration(input: BirthdayCelebrationInput): boolean {
  return evaluateBirthdayCelebration(input).shouldCelebrate
}
