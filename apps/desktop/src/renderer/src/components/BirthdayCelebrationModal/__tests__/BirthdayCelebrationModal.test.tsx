import { readFileSync } from 'node:fs'
import path from 'node:path'
import React from 'react'
import * as rtl from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  BIRTHDAY_CELEBRATED_STORAGE_KEY,
  DEFAULT_USER_PROFILE,
  type UserProfile
} from '@baishou/shared'

const mockState = vi.hoisted(() => {
  const listeners = new Set<() => void>()
  let currentProfile: UserProfile | null = null
  let isLoading = false
  let needsOnboarding = false
  let vaultRevision = 0
  const vaultListeners = new Set<() => void>()

  const notify = () => {
    for (const listener of listeners) {
      listener()
    }
  }

  return {
    getProfile: () => currentProfile,
    setProfile: (next: UserProfile | null) => {
      currentProfile = next
      notify()
    },
    getIsLoading: () => isLoading,
    setLoading: (next: boolean) => {
      isLoading = next
      notify()
    },
    getNeedsOnboarding: () => needsOnboarding,
    setNeedsOnboarding: (next: boolean) => {
      needsOnboarding = next
    },
    subscribe: (listener: () => void) => {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
    loadProfile: vi.fn(async () => {
      notify()
    }),
    emitVaultChange: () => {
      vaultRevision += 1
      for (const cb of vaultListeners) {
        cb()
      }
    },
    subscribeVault: (cb: () => void) => {
      vaultListeners.add(cb)
      return () => vaultListeners.delete(cb)
    },
    getVaultRevision: () => vaultRevision,
    reset: () => {
      currentProfile = null
      isLoading = false
      needsOnboarding = false
      listeners.clear()
      vaultListeners.clear()
    }
  }
})

vi.mock('react-i18next', async (importOriginal) => {
  const actual = await importOriginal<typeof import('react-i18next')>()
  return {
    ...actual,
    useTranslation: () => ({
      t: (
        key: string,
        defaultOrOpts?: string | Record<string, unknown>,
        maybeOpts?: Record<string, unknown>
      ) => {
        const template = typeof defaultOrOpts === 'string' ? defaultOrOpts : key
        const vars =
          typeof defaultOrOpts === 'object' && defaultOrOpts !== null ? defaultOrOpts : maybeOpts
        if (!vars) {
          return template
        }
        return Object.entries(vars).reduce(
          (acc, [varKey, value]) => acc.replaceAll(`{{${varKey}}}`, String(value)),
          template
        )
      }
    })
  }
})

vi.mock('@baishou/store', () => ({
  useUserProfileStore: Object.assign(
    <T,>(
      selector: (state: {
        profile: UserProfile | null
        isLoading: boolean
        loadProfile: () => Promise<void>
      }) => T
    ): T => {
      const [, forceUpdate] = React.useReducer((c: number) => c + 1, 0)
      React.useEffect(() => mockState.subscribe(forceUpdate), [])
      return selector({
        profile: mockState.getProfile(),
        isLoading: mockState.getIsLoading(),
        loadProfile: mockState.loadProfile
      })
    },
    {
      getState: () => ({
        loadProfile: mockState.loadProfile
      })
    }
  )
}))

vi.mock('../../../cache/desktop-vault-scope', () => ({
  subscribeDesktopVaultScope: mockState.subscribeVault,
  getDesktopVaultScopeRevision: mockState.getVaultRevision
}))

import { BirthdayCelebrationModal } from '../BirthdayCelebrationModal'
import { DesktopBirthdayCelebrationHost } from '../DesktopBirthdayCelebrationHost'

function makeProfile(overrides: Partial<UserProfile> = {}): UserProfile {
  return {
    ...DEFAULT_USER_PROFILE,
    nickname: '拉提',
    birthday: '2000-05-20',
    ...overrides
  }
}

describe('BirthdayCelebrationModal (Desktop)', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date(2026, 4, 20, 10, 0, 0))
    window.localStorage.clear()
    mockState.reset()
    mockState.loadProfile.mockClear()

    Object.defineProperty(window, 'api', {
      configurable: true,
      writable: true,
      value: {
        onboarding: {
          check: vi.fn(async () => ({ needsOnboarding: mockState.getNeedsOnboarding() }))
        }
      }
    })
  })

  afterEach(() => {
    rtl.cleanup()
    vi.useRealTimers()
  })

  it('打开时渲染全屏 20+ 彩带粒子、弹窗顶部彩带、大蛋糕与昵称祝福，点击按钮触发关闭', () => {
    const onClose = vi.fn()
    rtl.render(<BirthdayCelebrationModal isOpen={true} nickname="拉提" onClose={onClose} />)

    expect(rtl.screen.getByTestId('birthday-fullscreen-confetti')).toBeTruthy()
    expect(
      rtl.screen.getAllByTestId('birthday-fullscreen-confetti-piece').length
    ).toBeGreaterThanOrEqual(20)
    expect(rtl.screen.getByTestId('birthday-modal-confetti')).toBeTruthy()
    expect(rtl.screen.getByRole('img', { name: '生日蛋糕' })).toBeTruthy()
    expect(rtl.screen.getByText('🎂')).toBeTruthy()
    expect(rtl.screen.getByText('生日快乐，拉提！')).toBeTruthy()
    expect(rtl.screen.getByText(/白守/)).toBeTruthy()
    expect(rtl.screen.queryByText(/白[兽獸]/)).toBeNull()
    expect(rtl.screen.queryByText('专属生日祝福')).toBeNull()

    rtl.fireEvent.click(rtl.screen.getByRole('button', { name: '收下这份祝福' }))
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('无昵称或默认昵称"用户"时回退显示通用祝福标题', () => {
    const onClose = vi.fn()
    const { rerender } = rtl.render(
      <BirthdayCelebrationModal isOpen={true} nickname="" onClose={onClose} />
    )
    expect(rtl.screen.getByText('生日快乐！')).toBeTruthy()

    rerender(<BirthdayCelebrationModal isOpen={true} nickname="用户" onClose={onClose} />)
    expect(rtl.screen.getByText('生日快乐！')).toBeTruthy()
  })

  async function flushHostEffects() {
    await rtl.act(async () => {
      await Promise.resolve()
      await Promise.resolve()
      await Promise.resolve()
    })
  }

  it('宿主：引导未完成、/welcome 路由或出生年份 >= 今年时绝不误触', async () => {
    mockState.setNeedsOnboarding(true)
    mockState.setProfile(makeProfile({ birthday: '2000-05-20', nickname: '拉提' }))

    const view = rtl.render(
      <MemoryRouter initialEntries={['/']}>
        <DesktopBirthdayCelebrationHost />
      </MemoryRouter>
    )
    await flushHostEffects()
    expect(rtl.screen.queryByText('🎂')).toBeNull()

    // 引导已完成，但生日是今年默认当天日期（2026-05-20）-> 拦截误触
    mockState.setNeedsOnboarding(false)
    await rtl.act(async () => {
      mockState.setProfile(makeProfile({ birthday: '2026-05-20', nickname: '小夏' }))
      view.rerender(
        <MemoryRouter initialEntries={['/']}>
          <DesktopBirthdayCelebrationHost />
        </MemoryRouter>
      )
    })
    await flushHostEffects()
    expect(rtl.screen.queryByText('🎂')).toBeNull()

    // 处于 /welcome 路由也绝不弹出
    rtl.cleanup()
    mockState.setProfile(makeProfile({ birthday: '2000-05-20', nickname: '拉提' }))
    rtl.render(
      <MemoryRouter initialEntries={['/welcome']}>
        <DesktopBirthdayCelebrationHost />
      </MemoryRouter>
    )
    await flushHostEffects()
    expect(rtl.screen.queryByText('🎂')).toBeNull()
  })

  it('宿主：生日当天冷启动弹出、运行期内防重且不写 localStorage，重启后再次弹出，改生日到今天立即可重弹', async () => {
    mockState.setNeedsOnboarding(false)
    // 清理历史上测试或旧版可能写入的 localStorage 记录，冷启动依然弹出
    window.localStorage.setItem(
      BIRTHDAY_CELEBRATED_STORAGE_KEY,
      JSON.stringify({ year: 2026, monthDay: '05-20' })
    )
    mockState.setProfile(makeProfile({ birthday: '2000-05-20', nickname: '拉提' }))

    rtl.render(
      <MemoryRouter initialEntries={['/']}>
        <DesktopBirthdayCelebrationHost />
      </MemoryRouter>
    )
    await flushHostEffects()

    expect(window.localStorage.getItem(BIRTHDAY_CELEBRATED_STORAGE_KEY)).toBeNull()
    expect(rtl.screen.getByText('生日快乐，拉提！')).toBeTruthy()

    // 点击确认按钮后仅在运行期内存防重，不写 localStorage
    rtl.fireEvent.click(rtl.screen.getByRole('button', { name: '收下这份祝福' }))
    expect(rtl.screen.queryByText('生日快乐，拉提！')).toBeNull()
    expect(window.localStorage.getItem(BIRTHDAY_CELEBRATED_STORAGE_KEY)).toBeNull()

    // 同次运行期切焦点或恢复可见性不再重复打扰
    await rtl.act(async () => {
      window.dispatchEvent(new Event('focus'))
    })
    expect(rtl.screen.queryByText('生日快乐，拉提！')).toBeNull()

    // 模拟关闭软件并重新打开（重新挂载宿主）-> 生日当天再次送上祝福
    rtl.cleanup()
    rtl.render(
      <MemoryRouter initialEntries={['/']}>
        <DesktopBirthdayCelebrationHost />
      </MemoryRouter>
    )
    await flushHostEffects()
    expect(rtl.screen.getByText('生日快乐，拉提！')).toBeTruthy()

    // 运行期内若刚在 02-28 庆祝过 02-28，设置页改成闰年 02-29 生日后立即可触发
    rtl.cleanup()
    vi.setSystemTime(new Date(2026, 1, 28, 10, 0, 0))
    mockState.setProfile(makeProfile({ birthday: '2000-02-28', nickname: '拉提' }))
    rtl.render(
      <MemoryRouter initialEntries={['/']}>
        <DesktopBirthdayCelebrationHost />
      </MemoryRouter>
    )
    await flushHostEffects()
    expect(rtl.screen.getByText('生日快乐，拉提！')).toBeTruthy()

    rtl.fireEvent.click(rtl.screen.getByRole('button', { name: '收下这份祝福' }))
    expect(rtl.screen.queryByText('生日快乐，拉提！')).toBeNull()

    await rtl.act(async () => {
      mockState.setProfile(makeProfile({ birthday: '2000-02-29', nickname: '拉提' }))
    })
    expect(rtl.screen.getByText('生日快乐，拉提！')).toBeTruthy()
  })

  it('CSS 模块零硬编码色值且全部使用 css-variables.css 合法 Token 与减少动态效果兼容', () => {
    const cssPath = path.resolve(__dirname, '../BirthdayCelebrationModal.module.css')
    const tokensCssPath = path.resolve(
      __dirname,
      '../../../../../../../../packages/ui/src/theme/css-variables.css'
    )
    const css = readFileSync(cssPath, 'utf-8')
    const tokensCss = readFileSync(tokensCssPath, 'utf-8')
    const definedVars = new Set(Array.from(tokensCss.matchAll(/(--[a-z0-9-]+)\s*:/g), (m) => m[1]))
    const usedVars = Array.from(css.matchAll(/var\(\s*(--[a-z0-9-]+)/g), (m) => m[1])
    for (const v of usedVars) {
      expect(definedVars.has(v), `未定义的 CSS 变量: ${v}`).toBe(true)
    }
    expect(css).not.toMatch(/#[0-9a-fA-F]{3,8}\b/)
    expect(css).not.toMatch(/\brgba?\s*\(/i)
    expect(css).toContain('position: fixed;')
    expect(css).toContain('pointer-events: none;')
    expect(css).toContain('prefers-reduced-motion: reduce')
  })
})
