import React from 'react'
import { act, render, renderHook } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import {
  AgentStreamingRevealScopeProvider,
  isAnyAgentMarkdownRevealing,
  stopAllAgentMarkdownRevealing,
  useAgentStreamingReveal,
  useIsAgentMarkdownRevealing
} from '../useAgentStreamingReveal'

const SAMPLE_LONG_TEXT =
  '这是一段用于验证多会话流式渐显隔离的长回复文本，确保首包囤积完成后进入持续渐显状态且不会影响其他会话。'

describe('useAgentStreamingReveal per-session scope isolation', () => {
  afterEach(() => {
    stopAllAgentMarkdownRevealing()
  })

  it('isolates revealing state across session scopes and stops only targeted session', () => {
    const scopeA = renderHook(() => useAgentStreamingReveal(SAMPLE_LONG_TEXT, true, 'session-a'))
    const watcherA = renderHook(() => useIsAgentMarkdownRevealing('session-a'))
    const watcherB = renderHook(() => useIsAgentMarkdownRevealing('session-b'))

    expect(isAnyAgentMarkdownRevealing('session-a')).toBe(true)
    expect(isAnyAgentMarkdownRevealing('session-b')).toBe(false)
    expect(watcherA.result.current).toBe(true)
    expect(watcherB.result.current).toBe(false)

    // 停止 session-b 不应影响 session-a
    act(() => {
      stopAllAgentMarkdownRevealing('session-b')
    })
    expect(isAnyAgentMarkdownRevealing('session-a')).toBe(true)
    expect(watcherA.result.current).toBe(true)

    // 停止 session-a 后 session-a 立即落定，全局也清空
    act(() => {
      stopAllAgentMarkdownRevealing('session-a')
    })
    expect(isAnyAgentMarkdownRevealing('session-a')).toBe(false)
    expect(isAnyAgentMarkdownRevealing()).toBe(false)
    expect(watcherA.result.current).toBe(false)
    expect(scopeA.result.current.displayContent).toBe(SAMPLE_LONG_TEXT)

    scopeA.unmount()
    watcherA.unmount()
    watcherB.unmount()
  })

  it('inherits scopeKey from AgentStreamingRevealScopeProvider and cleans up on unmount', () => {
    function ScopedRevealConsumer() {
      useAgentStreamingReveal(SAMPLE_LONG_TEXT, true)
      return null
    }

    const view = render(
      <AgentStreamingRevealScopeProvider scopeKey="session-provider-1">
        <ScopedRevealConsumer />
      </AgentStreamingRevealScopeProvider>
    )

    expect(isAnyAgentMarkdownRevealing('session-provider-1')).toBe(true)
    expect(isAnyAgentMarkdownRevealing('session-provider-2')).toBe(false)

    view.unmount()
    expect(isAnyAgentMarkdownRevealing('session-provider-1')).toBe(false)
  })
})
