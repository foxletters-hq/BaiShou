import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import React from 'react'
import { act, cleanup, render } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

type CompletionCb = (finished?: boolean) => void

const animationCalls = vi.hoisted(() => ({
  withTimingCalls: [] as Array<{ toValue: number; duration?: number; cb?: CompletionCb }>,
  withSpringCalls: [] as Array<{ toValue: number; cb?: CompletionCb }>,
  cancelCalls: 0,
  sharedValues: [] as Array<{ value: number }>,
  latestOnLayout: null as null | ((e: { nativeEvent: { layout: { height: number } } }) => void)
}))

vi.mock('react-native', async () => {
  const ReactMod = await import('react')
  return {
    StyleSheet: {
      create: <T extends Record<string, unknown>>(s: T) => s,
      hairlineWidth: 1
    },
    View: ({
      children,
      onLayout
    }: {
      children?: React.ReactNode
      onLayout?: (e: { nativeEvent: { layout: { height: number } } }) => void
    }) => {
      if (onLayout) {
        animationCalls.latestOnLayout = onLayout
      }
      return ReactMod.createElement('div', { 'data-rn-view': true }, children)
    }
  }
})

vi.mock('react-native-reanimated', async () => {
  const ReactMod = await import('react')
  const AnimatedView = ({ children }: { children?: React.ReactNode }) =>
    ReactMod.createElement('div', { 'data-animated-view': true }, children)

  return {
    default: {
      View: AnimatedView,
      Text: ({ children }: { children?: React.ReactNode }) =>
        ReactMod.createElement('span', null, children)
    },
    Easing: {
      bezier: () => (t: number) => t
    },
    useSharedValue: (initial: number) => {
      const ref = ReactMod.useRef({ value: initial })
      if (!animationCalls.sharedValues.includes(ref.current)) {
        animationCalls.sharedValues.push(ref.current)
      }
      return ref.current
    },
    useAnimatedStyle: (updater: () => Record<string, unknown>) => updater(),
    withTiming: (toValue: number, config?: { duration?: number }, cb?: CompletionCb) => {
      animationCalls.withTimingCalls.push({ toValue, duration: config?.duration, cb })
      return toValue
    },
    withSpring: (toValue: number, _config?: unknown, cb?: CompletionCb) => {
      animationCalls.withSpringCalls.push({ toValue, cb })
      return toValue
    },
    cancelAnimation: () => {
      animationCalls.cancelCalls += 1
    },
    runOnJS:
      <T extends (...args: never[]) => void>(fn: T) =>
      (...args: Parameters<T>) =>
        fn(...args)
  }
})

import { COLLAPSIBLE_UNBOUNDED_MAX_HEIGHT, CollapsibleHeight } from '../CollapsibleHeight'

const here = dirname(fileURLToPath(import.meta.url))

describe('CollapsibleHeight & SettingsExpansionTile anti-flicker guarantees', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    animationCalls.withTimingCalls = []
    animationCalls.withSpringCalls = []
    animationCalls.cancelCalls = 0
    animationCalls.sharedValues = []
    animationCalls.latestOnLayout = null
  })

  afterEach(() => {
    cleanup()
    vi.useRealTimers()
  })

  it('never fires animation on initial mount and preserves expanded state across parent re-renders', () => {
    const { rerender } = render(
      <CollapsibleHeight expanded={false} animation="ease" durationMs={300}>
        <span>content</span>
      </CollapsibleHeight>
    )

    expect(animationCalls.sharedValues[0].value).toBe(0)
    expect(animationCalls.withTimingCalls).toHaveLength(0)

    // 首次测得内容高度
    act(() => {
      animationCalls.latestOnLayout?.({ nativeEvent: { layout: { height: 320 } } })
    })
    expect(animationCalls.withTimingCalls).toHaveLength(0)

    // 点击展开：只触发唯一一次 withTiming(320)
    rerender(
      <CollapsibleHeight expanded animation="ease" durationMs={300}>
        <span>content</span>
      </CollapsibleHeight>
    )
    expect(animationCalls.withTimingCalls).toHaveLength(1)
    expect(animationCalls.withTimingCalls[0].toValue).toBe(320)

    // 动画期间内容高度因主题/边框微调抖动，不应打断或重启动画
    act(() => {
      animationCalls.latestOnLayout?.({ nativeEvent: { layout: { height: 328 } } })
    })
    expect(animationCalls.withTimingCalls).toHaveLength(1)

    // UI 线程 onComplete 完成：同步释放为数值上限（非 'auto'）
    act(() => {
      animationCalls.withTimingCalls[0].cb?.(true)
    })
    expect(animationCalls.sharedValues[0].value).toBe(COLLAPSIBLE_UNBOUNDED_MAX_HEIGHT)

    // 模拟切换主题模式或切页返回导致父组件多次重渲染：折叠区稳态保持展开，零额外动画
    rerender(
      <CollapsibleHeight expanded animation="ease" durationMs={300}>
        <span>content dark theme</span>
      </CollapsibleHeight>
    )
    rerender(
      <CollapsibleHeight expanded animation="ease" durationMs={300}>
        <span>content returned from tab</span>
      </CollapsibleHeight>
    )
    expect(animationCalls.withTimingCalls).toHaveLength(1)
    expect(animationCalls.sharedValues[0].value).toBe(COLLAPSIBLE_UNBOUNDED_MAX_HEIGHT)
  })

  it('collapses smoothly without bouncing when reversed mid-expansion', () => {
    const { rerender } = render(
      <CollapsibleHeight expanded={false} animation="ease" durationMs={300}>
        <span>content</span>
      </CollapsibleHeight>
    )

    act(() => {
      animationCalls.latestOnLayout?.({ nativeEvent: { layout: { height: 400 } } })
    })

    // 展开中（尚未 settle，模拟当前动画行进到 160）
    rerender(
      <CollapsibleHeight expanded animation="ease" durationMs={300}>
        <span>content</span>
      </CollapsibleHeight>
    )
    animationCalls.sharedValues[0].value = 160

    // 中途立即收起：不应把值跳回 400，直接从 160 收起到 0
    rerender(
      <CollapsibleHeight expanded={false} animation="ease" durationMs={300}>
        <span>content</span>
      </CollapsibleHeight>
    )
    expect(animationCalls.withTimingCalls).toHaveLength(2)
    expect(animationCalls.withTimingCalls[1].toValue).toBe(0)
  })

  it('never returns height: auto to Reanimated 4 or flips absolute/relative positioning', () => {
    const collapsibleSrc = readFileSync(join(here, '../CollapsibleHeight.tsx'), 'utf8')
    const tileSrc = readFileSync(join(here, '../../settings/SettingsExpansionTile.tsx'), 'utf8')
    const tabIconsSrc = readFileSync(join(here, '../../icons/app-tab-icons.tsx'), 'utf8')

    expect(collapsibleSrc).not.toContain("height: 'auto'")
    expect(collapsibleSrc).not.toContain("position: 'absolute'")
    expect(collapsibleSrc).toContain("overflow: 'scroll'")
    expect(collapsibleSrc).toContain('COLLAPSIBLE_UNBOUNDED_MAX_HEIGHT')
    expect(tileSrc).toContain('animation="ease" durationMs={SLIDE_MS}')
    expect(tileSrc).toContain('isInitialMountRef')
    expect(tabIconsSrc).toContain('agent: PawPrint')
    expect(tabIconsSrc).not.toContain('Sparkles')
  })

  it('tracks async content height updates while collapsed and animates to the latest height on first expand', () => {
    const { rerender } = render(
      <CollapsibleHeight expanded={false} animation="ease" durationMs={300}>
        <span>empty state</span>
      </CollapsibleHeight>
    )

    // 折叠态初始空列表先测得 112，异步数据加载后在折叠态更新为 384（如小窝列表）
    act(() => {
      animationCalls.latestOnLayout?.({ nativeEvent: { layout: { height: 112 } } })
    })
    act(() => {
      animationCalls.latestOnLayout?.({ nativeEvent: { layout: { height: 384 } } })
    })
    expect(animationCalls.withTimingCalls).toHaveLength(0)

    // 首次展开直接动画到最新高度 384，不触发兜底硬跳
    rerender(
      <CollapsibleHeight expanded animation="ease" durationMs={300}>
        <span>loaded vaults</span>
      </CollapsibleHeight>
    )
    expect(animationCalls.withTimingCalls).toHaveLength(1)
    expect(animationCalls.withTimingCalls[0].toValue).toBe(384)
  })
})
