import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { BIRTHDAY_CELEBRATED_STORAGE_KEY, resolveBirthdayDisplayNickname } from '@baishou/shared'

const storageBacking = new Map<string, string>()

vi.mock('@react-native-async-storage/async-storage', () => ({
  default: {
    getItem: vi.fn(async (key: string) => storageBacking.get(key) ?? null),
    setItem: vi.fn(async (key: string, value: string) => {
      storageBacking.set(key, value)
    }),
    removeItem: vi.fn(async (key: string) => {
      storageBacking.delete(key)
    })
  }
}))

vi.mock('react-native', () => ({
  AppState: {
    currentState: 'active',
    addEventListener: vi.fn(() => ({ remove: vi.fn() }))
  },
  Animated: {
    Value: vi.fn(),
    View: 'Animated.View',
    spring: vi.fn(() => ({ start: vi.fn(), stop: vi.fn() })),
    loop: vi.fn(() => ({ start: vi.fn(), stop: vi.fn() })),
    sequence: vi.fn(),
    timing: vi.fn(),
    modulo: vi.fn(),
    add: vi.fn()
  },
  Easing: {
    linear: vi.fn(),
    ease: vi.fn(),
    inOut: vi.fn(() => vi.fn())
  },
  Modal: 'Modal',
  Pressable: 'Pressable',
  StyleSheet: {
    create: <T>(styles: T) => styles,
    absoluteFill: {},
    absoluteFillObject: {}
  },
  Text: 'Text',
  View: 'View'
}))

vi.mock('expo-router', () => ({
  usePathname: () => '/(tabs)'
}))

vi.mock('react-i18next', async (importOriginal) => {
  const actual = await importOriginal<typeof import('react-i18next')>()
  return {
    ...actual,
    useTranslation: () => ({
      t: (key: string, defaultText?: string) => defaultText ?? key
    })
  }
})

vi.mock('@baishou/ui/native', () => ({
  useNativeTheme: () => ({
    colors: {
      primary: 'var(--color-primary)',
      primaryDark: 'var(--color-primary-dark)',
      primaryLight: 'var(--color-primary-light)',
      bgSurface: 'var(--color-surface)',
      bgOverlay: 'var(--color-overlay)',
      borderControl: 'var(--color-border)',
      textPrimary: 'var(--color-text-primary)',
      textSecondary: 'var(--color-text-secondary)',
      textOnPrimary: 'var(--text-on-primary)',
      warning: 'var(--color-warning)',
      success: 'var(--color-success)',
      accentPink: 'var(--color-accent-pink)',
      accentBlue: 'var(--color-accent-blue)'
    },
    tokens: {
      radius: { modal: 12, control: 10 }
    },
    screenWidth: 390,
    screenHeight: 844
  })
}))

vi.mock('@baishou/ui/theme/tokens', () => ({
  mobileTypography: {
    primary: { fontSize: 16 },
    title: { fontSize: 18 },
    body: { fontSize: 15 },
    secondary: { fontSize: 13 },
    caption: { fontSize: 12 }
  },
  sharedTokens: {
    radius: { control: 10, md: 12 },
    spacing: { xs: 4, sm: 8, smPlus: 10, md: 12, lg: 24, xl: 32 }
  }
}))

vi.mock('../../providers/BaishouProvider', () => ({
  useBaishou: () => ({
    dbReady: true,
    services: null,
    vaultRevision: 0
  })
}))

import { useNativeTheme } from '@baishou/ui/native'
import { ONBOARDING_STORAGE_KEY } from '../../constants/storage'
import {
  CARD_CONFETTI_SEEDS,
  FULLSCREEN_CONFETTI_SEEDS,
  resolveConfettiColor
} from '../BirthdayCelebrationModal'
import { evaluateMobileBirthdayHostCheck } from '../MobileBirthdayCelebrationHost'

const here = dirname(fileURLToPath(import.meta.url))

describe('BirthdayCelebrationModal & MobileHost (Mobile)', () => {
  beforeEach(() => {
    storageBacking.clear()
  })

  it('全屏飘落彩带粒子不少于 20 条，且配色全部取自语义主题色（无 colors.info 或硬编码色）', () => {
    expect(FULLSCREEN_CONFETTI_SEEDS.length).toBeGreaterThanOrEqual(20)
    expect(CARD_CONFETTI_SEEDS.length).toBeGreaterThanOrEqual(10)

    const { colors } = useNativeTheme()

    expect(resolveConfettiColor(colors, 'primary')).toBe('var(--color-primary)')
    expect(resolveConfettiColor(colors, 'warning')).toBe('var(--color-warning)')
    expect(resolveConfettiColor(colors, 'success')).toBe('var(--color-success)')
    expect(resolveConfettiColor(colors, 'accentPink')).toBe('var(--color-accent-pink)')
    expect(resolveConfettiColor(colors, 'accentBlue')).toBe('var(--color-accent-blue)')
  })

  it('引导未完成或当年默认日期时拦截，冷启动触发且仅在运行期防重、不写入持久化存储', async () => {
    const today = new Date(2026, 4, 20, 9, 0, 0)

    // 未完成引导不触发
    expect(
      await evaluateMobileBirthdayHostCheck({
        birthday: '2000-05-20',
        nickname: '小夏',
        now: today
      })
    ).toBeNull()

    storageBacking.set(ONBOARDING_STORAGE_KEY, '1')

    // 当年默认日期不触发
    expect(
      await evaluateMobileBirthdayHostCheck({
        birthday: '2026-05-20',
        nickname: '小夏',
        now: today
      })
    ).toBeNull()

    // 往年生日且当天匹配 -> 触发且不写 AsyncStorage
    const hit = await evaluateMobileBirthdayHostCheck({
      birthday: '2000-05-20',
      nickname: '小夏',
      now: today
    })
    expect(hit).toEqual({
      decision: {
        shouldCelebrate: true,
        year: 2026,
        monthDay: '05-20'
      },
      nickname: '小夏'
    })
    expect(resolveBirthdayDisplayNickname(hit?.nickname)).toBe('小夏')
    expect(storageBacking.get(BIRTHDAY_CELEBRATED_STORAGE_KEY)).toBeUndefined()

    // 同次运行期已看过 -> 不重复弹出
    expect(
      await evaluateMobileBirthdayHostCheck({
        birthday: '2000-05-20',
        nickname: '小夏',
        now: today,
        celebratedInSession: { year: 2026, monthDay: '05-20' }
      })
    ).toBeNull()

    // 再次冷启动（运行期记录重置为 null）-> 同一天依然再次送上祝福
    expect(
      await evaluateMobileBirthdayHostCheck({
        birthday: '2000-05-20',
        nickname: '小夏',
        now: today,
        celebratedInSession: null
      })
    ).not.toBeNull()

    // 闰年 02-29 在平年 02-28 触发；且即使刚看过 02-28，改生日为 02-29 后仍立即可触发
    const commonFeb28 = new Date(2026, 1, 28, 9, 0, 0)
    const leapHit = await evaluateMobileBirthdayHostCheck({
      birthday: '2000-02-29',
      nickname: '拉提',
      now: commonFeb28,
      celebratedInSession: { year: 2026, monthDay: '02-28' }
    })
    expect(leapHit).toEqual({
      decision: {
        shouldCelebrate: true,
        year: 2026,
        monthDay: '02-29'
      },
      nickname: '拉提'
    })
  })

  it('源码合规检查：无硬编码色值、无 colors.info、品牌名使用白守、清理旧持久化键且低于 500 行', () => {
    const modalSrc = readFileSync(join(here, '../BirthdayCelebrationModal.tsx'), 'utf8')
    const hostSrc = readFileSync(join(here, '../MobileBirthdayCelebrationHost.tsx'), 'utf8')
    const layoutSrc = readFileSync(join(here, '../../../app/_layout.tsx'), 'utf8')
    const awakenSrc = readFileSync(
      join(here, '../../screens/DiaryScreen/ensure-graph-self-name.ts'),
      'utf8'
    )

    for (const src of [modalSrc, hostSrc]) {
      expect(src).not.toMatch(/#[0-9a-fA-F]{3,8}\b/)
      expect(src).not.toMatch(/\brgba?\s*\(/i)
      expect(src).not.toContain('colors.info')
      expect(src.split(/\r?\n/).length).toBeLessThan(500)
    }

    expect(modalSrc).toContain('🎂')
    expect(modalSrc).toContain('Animated.spring')
    expect(modalSrc).toContain('白守')
    expect(modalSrc).not.toMatch(/白[兽獸]/)
    expect(modalSrc).not.toContain('专属生日祝福')
    expect(modalSrc).toContain('colors.textOnPrimary')
    expect(hostSrc).toContain('msUntilNextLocalMidnight')
    expect(hostSrc).toContain('AsyncStorage.removeItem(BIRTHDAY_CELEBRATED_STORAGE_KEY)')
    expect(hostSrc).not.toContain('AsyncStorage.setItem')
    expect(awakenSrc).toContain('notifyUserProfileRefresh()')
    expect(layoutSrc).toContain('<MobileBirthdayCelebrationHost />')
  })
})
