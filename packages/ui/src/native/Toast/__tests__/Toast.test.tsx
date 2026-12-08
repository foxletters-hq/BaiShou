import React from 'react'
import { act, render } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

interface SimulatedHeroToastEntry {
  id: string
  duration?: number
  component?: (props: Record<string, unknown>) => React.ReactNode
}

const mockHeroState = {
  toasts: [] as SimulatedHeroToastEntry[],
  staleCallsDropped: 0,
  duplicateIdsDropped: 0,
  shownHistory: [] as Array<{ id: string; generation: number }>,
  animatedUpdates: [] as Array<number>,
  generation: 0,
  listeners: new Set<() => void>()
}

function resetHeroState() {
  mockHeroState.toasts = []
  mockHeroState.staleCallsDropped = 0
  mockHeroState.duplicateIdsDropped = 0
  mockHeroState.shownHistory = []
  mockHeroState.animatedUpdates = []
  mockHeroState.generation = 0
  mockHeroState.listeners.clear()
}

function flattenStyleProp(style: unknown): Record<string, unknown> | undefined {
  if (!style) return undefined
  if (Array.isArray(style)) {
    return Object.assign({}, ...style.map(flattenStyleProp))
  }
  return typeof style === 'object' ? (style as Record<string, unknown>) : undefined
}

function createHostStub(tag: 'div' | 'span') {
  return ({
    style,
    collapsable: _collapsable,
    pointerEvents: _pointerEvents,
    onPress,
    children
  }: {
    style?: unknown
    collapsable?: boolean
    pointerEvents?: string
    onPress?: () => void
    children?: React.ReactNode
  }) =>
    React.createElement(
      tag,
      {
        style: flattenStyleProp(style),
        onClick: onPress
      },
      children
    )
}

vi.mock('react-native', () => ({
  Platform: {
    OS: 'android',
    Version: 35,
    select: <T,>(spec: { ios?: T; android?: T; default?: T }) => spec.android ?? spec.default
  },
  Pressable: createHostStub('div'),
  StyleSheet: {
    create: <T extends Record<string, unknown>>(styles: T) => styles
  },
  Text: createHostStub('span'),
  View: createHostStub('div'),
  useWindowDimensions: () => ({ width: 390, height: 844 })
}))

vi.mock('react-native-reanimated', () => ({
  default: {
    View: createHostStub('div')
  },
  Easing: {
    out: (fn: (v: number) => number) => fn,
    in: (fn: (v: number) => number) => fn,
    cubic: (v: number) => v
  },
  useSharedValue: (initial: number) => ({ value: initial }),
  useAnimatedStyle: (updater: () => Record<string, unknown>) => updater(),
  withTiming: (toValue: number) => {
    mockHeroState.animatedUpdates.push(toValue)
    return toValue
  }
}))

vi.mock('lucide-react-native', () => ({
  CircleAlert: 'span',
  CircleCheck: 'span',
  Info: 'span',
  TriangleAlert: 'span'
}))

vi.mock('../../theme', () => ({
  useNativeTheme: () => ({
    colors: {
      success: '#16a34a',
      error: '#dc2626',
      warning: '#d97706',
      accentPrimary: '#2563eb',
      bgSurface: '#ffffff',
      borderMuted: '#e5e7eb',
      textPrimary: '#111827'
    }
  })
}))

vi.mock('heroui-native', () => ({
  useToast: () => {
    const [, forceUpdate] = React.useReducer((x: number) => x + 1, 0)
    React.useEffect(() => {
      mockHeroState.listeners.add(forceUpdate)
      return () => {
        mockHeroState.listeners.delete(forceUpdate)
      }
    }, [])

    const renderGeneration = mockHeroState.generation
    const snapshotToasts = mockHeroState.toasts

    return {
      isToastVisible: snapshotToasts.length > 0,
      toast: {
        show: (opts: {
          id: string
          duration?: number
          component?: (props: Record<string, unknown>) => React.ReactNode
        }) => {
          // 模拟 heroui-native render closure：若调用方捕获旧 render 的 toast，或沿用相同 id，则会丢失展示
          if (renderGeneration !== mockHeroState.generation) {
            mockHeroState.staleCallsDropped++
            return
          }
          if (snapshotToasts.some((item) => item.id === opts.id)) {
            mockHeroState.duplicateIdsDropped++
            return
          }
          mockHeroState.toasts = [
            { id: opts.id, duration: opts.duration, component: opts.component }
          ]
          mockHeroState.shownHistory.push({ id: opts.id, generation: renderGeneration })
          mockHeroState.generation++
          for (const notify of mockHeroState.listeners) notify()
        },
        hide: () => {
          mockHeroState.toasts = []
          mockHeroState.generation++
          for (const notify of mockHeroState.listeners) notify()
        }
      }
    }
  }
}))

import { ToastProvider, useNativeToast } from '../Toast'
import {
  getActiveNativeModalToast,
  registerActiveNativeModal,
  resetNativeToastOverlayStoreForTesting
} from '../native-toast-overlay.store'

describe('ToastProvider sequential & concurrent toast delivery', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    resetHeroState()
    resetNativeToastOverlayStoreForTesting()
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('delivers sequential warning then error without hitting stale toast closure or duplicate id', () => {
    const apiRef: { current: ReturnType<typeof useNativeToast> | null } = { current: null }

    function Harness() {
      const api = useNativeToast()
      React.useEffect(() => {
        apiRef.current = api
      }, [api])
      return null
    }

    render(
      <ToastProvider>
        <Harness />
      </ToastProvider>
    )

    act(() => {
      apiRef.current!.showWarning('同步计划已更新')
    })
    expect(mockHeroState.shownHistory).toHaveLength(1)
    expect(mockHeroState.shownHistory[0].id).toBe('baishou-status-toast-1')

    act(() => {
      apiRef.current!.showError('增量同步失败：版本冲突')
    })

    // 退场等待期内尚未弹出第二条，到达 220ms 后使用最新 toast 引用和递增 id 弹出
    expect(mockHeroState.shownHistory).toHaveLength(1)

    act(() => {
      vi.advanceTimersByTime(230)
    })

    expect(mockHeroState.staleCallsDropped).toBe(0)
    expect(mockHeroState.duplicateIdsDropped).toBe(0)
    expect(mockHeroState.shownHistory).toHaveLength(2)
    expect(mockHeroState.shownHistory[1].id).toBe('baishou-status-toast-2')
  })

  it('handles rapid back-to-back calls inside the same React turn', () => {
    const apiRef: { current: ReturnType<typeof useNativeToast> | null } = { current: null }

    function Harness() {
      const api = useNativeToast()
      React.useEffect(() => {
        apiRef.current = api
      }, [api])
      return null
    }

    render(
      <ToastProvider>
        <Harness />
      </ToastProvider>
    )

    act(() => {
      apiRef.current!.showWarning('警告 1')
      apiRef.current!.showError('错误 2')
    })

    act(() => {
      vi.advanceTimersByTime(250)
    })

    expect(mockHeroState.staleCallsDropped).toBe(0)
    expect(mockHeroState.duplicateIdsDropped).toBe(0)
    expect(mockHeroState.shownHistory.map((item) => item.id)).toEqual([
      'baishou-status-toast-1',
      'baishou-status-toast-2'
    ])
  })

  it('drives first toast entrance deterministically via shared values instead of layout keyframes', () => {
    const apiRef: { current: ReturnType<typeof useNativeToast> | null } = { current: null }

    function ToastRendererHost() {
      const [, rerender] = React.useReducer((x: number) => x + 1, 0)
      React.useEffect(() => {
        mockHeroState.listeners.add(rerender)
        return () => {
          mockHeroState.listeners.delete(rerender)
        }
      }, [])
      return (
        <>
          {mockHeroState.toasts.map((item) => (
            <React.Fragment key={item.id}>
              {item.component?.({ id: item.id, hide: () => {} })}
            </React.Fragment>
          ))}
        </>
      )
    }

    function Harness() {
      const api = useNativeToast()
      React.useEffect(() => {
        apiRef.current = api
      }, [api])
      return null
    }

    const { getByText } = render(
      <ToastProvider>
        <Harness />
        <ToastRendererHost />
      </ToastProvider>
    )

    act(() => {
      apiRef.current!.showSuccess('连接测试成功！')
    })

    expect(getByText('连接测试成功！')).toBeTruthy()
    // opacity -> 1, translateX -> 0
    expect(mockHeroState.animatedUpdates).toEqual([1, 0])
  })

  it('routes toast into active native modal overlay instead of root host and hands off back to root when modal closes', () => {
    const apiRef: { current: ReturnType<typeof useNativeToast> | null } = { current: null }

    function Harness() {
      const api = useNativeToast()
      React.useEffect(() => {
        apiRef.current = api
      }, [api])
      return null
    }

    render(
      <ToastProvider>
        <Harness />
      </ToastProvider>
    )

    let unregisterModal!: () => void
    act(() => {
      unregisterModal = registerActiveNativeModal('account-password-modal')
    })

    // Modal 打开期间发送验证码过于频繁报错：不得落入底层 heroui-native 根宿主，必须路由至栈顶 Modal Overlay
    act(() => {
      apiRef.current!.showError('发送过于频繁，请 45 秒后再试')
    })

    expect(mockHeroState.shownHistory).toHaveLength(0)
    expect(getActiveNativeModalToast()?.message).toBe('发送过于频繁，请 45 秒后再试')
    expect(getActiveNativeModalToast()?.type).toBe('error')

    // 若随后密码设置成功并立即关闭 Modal，未到期 Toast 应无缝交接回主视图继续显示
    act(() => {
      apiRef.current!.showSuccess('账号登录密码已设置成功')
    })
    expect(getActiveNativeModalToast()?.message).toBe('账号登录密码已设置成功')

    act(() => {
      unregisterModal()
    })

    expect(getActiveNativeModalToast()).toBeNull()
    expect(mockHeroState.shownHistory).toHaveLength(1)
  })
})
