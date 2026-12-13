import { describe, expect, it } from 'vitest'
import {
  BIRTHDAY_CELEBRATED_STORAGE_KEY,
  createBirthdayCelebratedRecord,
  evaluateBirthdayCelebration,
  extractBirthdayMonthDay,
  isBirthdayMatchingDate,
  isLeapYear,
  parseBirthdayCelebratedRecord,
  resolveBirthdayDisplayNickname,
  serializeBirthdayCelebratedRecord,
  shouldTriggerBirthdayCelebration
} from '../birthday-celebration.util'

describe('birthday-celebration.util', () => {
  it('暴露约定的本地持久化键名', () => {
    expect(BIRTHDAY_CELEBRATED_STORAGE_KEY).toBe('baishou:birthday-celebrated:v1')
  })

  it('正确判断闰年与平年', () => {
    expect(isLeapYear(2024)).toBe(true)
    expect(isLeapYear(2000)).toBe(true)
    expect(isLeapYear(1900)).toBe(false)
    expect(isLeapYear(2026)).toBe(false)
  })

  it('常规生日在当天匹配触发（非当天不触发）', () => {
    const today = new Date(2026, 4, 20, 9, 30, 0)
    const otherDay = new Date(2026, 4, 21, 9, 30, 0)

    expect(
      evaluateBirthdayCelebration({
        birthday: '2000-05-20',
        now: today,
        onboardingCompleted: true,
        celebratedRecord: null
      })
    ).toEqual({
      shouldCelebrate: true,
      year: 2026,
      monthDay: '05-20'
    })

    expect(
      shouldTriggerBirthdayCelebration({
        birthday: '2000-05-20',
        now: otherDay,
        onboardingCompleted: true,
        celebratedRecord: null
      })
    ).toBe(false)
  })

  it('拦截引导页期间与出生年份 >= 今年的误触', () => {
    const today = new Date(2026, 4, 20, 10, 0, 0)

    // 引导未完成时绝不弹窗
    expect(
      shouldTriggerBirthdayCelebration({
        birthday: '2000-05-20',
        now: today,
        onboardingCompleted: false,
        celebratedRecord: null
      })
    ).toBe(false)

    // OnboardingScreen 默认今天日期（0 岁）绝不触发
    expect(
      shouldTriggerBirthdayCelebration({
        birthday: '2026-05-20',
        now: today,
        onboardingCompleted: true,
        celebratedRecord: null
      })
    ).toBe(false)

    // 未来出生年份绝不触发
    expect(
      shouldTriggerBirthdayCelebration({
        birthday: '2027-05-20',
        now: today,
        onboardingCompleted: true,
        celebratedRecord: null
      })
    ).toBe(false)

    // 满 1 周岁（往年出生）正常触发
    expect(
      shouldTriggerBirthdayCelebration({
        birthday: '2025-05-20',
        now: today,
        onboardingCompleted: true,
        celebratedRecord: null
      })
    ).toBe(true)
  })

  it('闰年 02-29 关怀：闰年在 02-29 触发，平年在 02-28 触发，且记录原始 02-29', () => {
    const leapFeb28 = new Date(2024, 1, 28, 12, 0, 0)
    const leapFeb29 = new Date(2024, 1, 29, 12, 0, 0)
    const commonFeb28 = new Date(2026, 1, 28, 12, 0, 0)
    const commonMar1 = new Date(2026, 2, 1, 12, 0, 0)

    expect(isBirthdayMatchingDate('2000-02-29', leapFeb28)).toBe(false)
    expect(isBirthdayMatchingDate('2000-02-29', leapFeb29)).toBe(true)
    expect(isBirthdayMatchingDate('2000-02-29', commonFeb28)).toBe(true)
    expect(isBirthdayMatchingDate('2000-02-29', commonMar1)).toBe(false)

    expect(
      evaluateBirthdayCelebration({
        birthday: '2000-02-29',
        now: commonFeb28,
        onboardingCompleted: true,
        celebratedRecord: null
      })
    ).toEqual({
      shouldCelebrate: true,
      year: 2026,
      monthDay: '02-29'
    })
  })

  it('支持同日年度防重、跨年重触发、以及设置页更改生日后立即触发', () => {
    const today2026 = new Date(2026, 4, 20, 8, 0, 0)
    const today2027 = new Date(2027, 4, 20, 8, 0, 0)
    const celebrated2026 = createBirthdayCelebratedRecord('2000-05-20', today2026)

    expect(celebrated2026).toEqual({ year: 2026, monthDay: '05-20' })

    // 2026 年当天已庆祝过 -> 不再重复弹出
    expect(
      shouldTriggerBirthdayCelebration({
        birthday: '2000-05-20',
        now: today2026,
        onboardingCompleted: true,
        celebratedRecord: celebrated2026
      })
    ).toBe(false)

    // 跨年到 2027 年同一天 -> 重新触发
    expect(
      shouldTriggerBirthdayCelebration({
        birthday: '2000-05-20',
        now: today2027,
        onboardingCompleted: true,
        celebratedRecord: celebrated2026
      })
    ).toBe(true)

    // 用户在同一天把生日从 05-19 改成今天的 05-20 -> 未对新 MM-DD 记录过今年已庆祝，立即触发
    expect(
      shouldTriggerBirthdayCelebration({
        birthday: '2000-05-20',
        now: today2026,
        onboardingCompleted: true,
        celebratedRecord: { year: 2026, monthDay: '05-19' }
      })
    ).toBe(true)

    // 非法生日不触发
    expect(
      shouldTriggerBirthdayCelebration({
        birthday: '2001-02-29',
        now: new Date(2026, 1, 28, 8, 0, 0),
        onboardingCompleted: true,
        celebratedRecord: null
      })
    ).toBe(false)
  })

  it('已读记录序列化与容错解析', () => {
    const record = { year: 2026, monthDay: '05-20' }
    const raw = serializeBirthdayCelebratedRecord(record)
    expect(parseBirthdayCelebratedRecord(raw)).toEqual(record)
    expect(parseBirthdayCelebratedRecord(null)).toBeNull()
    expect(parseBirthdayCelebratedRecord('not-json')).toBeNull()
    expect(parseBirthdayCelebratedRecord('{"year":"2026","monthDay":"05-20"}')).toBeNull()
    expect(parseBirthdayCelebratedRecord('{"year":2026,"monthDay":"5-20"}')).toBeNull()
    expect(extractBirthdayMonthDay('2000-05-20')).toBe('05-20')
    expect(extractBirthdayMonthDay('invalid')).toBeNull()
  })

  it('过滤空值与默认昵称后再展示个性化称呼', () => {
    expect(resolveBirthdayDisplayNickname('  拉提  ')).toBe('拉提')
    expect(resolveBirthdayDisplayNickname('小夏')).toBe('小夏')
    expect(resolveBirthdayDisplayNickname('用户')).toBeNull()
    expect(resolveBirthdayDisplayNickname('')).toBeNull()
    expect(resolveBirthdayDisplayNickname('   ')).toBeNull()
    expect(resolveBirthdayDisplayNickname(null)).toBeNull()
  })
})
