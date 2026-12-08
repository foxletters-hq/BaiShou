import React from 'react'
import { act, fireEvent, render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { useChatScroll, type UseChatScrollParams } from '../useChatScroll'

let resizeCallbacks: Array<() => void> = []

class MockResizeObserver {
  private readonly cb: () => void
  constructor(cb: ResizeObserverCallback) {
    this.cb = () => cb([], this as unknown as ResizeObserver)
    resizeCallbacks.push(this.cb)
  }
  observe() {}
  unobserve() {}
  disconnect() {
    resizeCallbacks = resizeCallbacks.filter((fn) => fn !== this.cb)
  }
}

function triggerResizeObservers() {
  for (const cb of [...resizeCallbacks]) {
    cb()
  }
}

function Harness(props: UseChatScrollParams) {
  const scroll = useChatScroll(props)
  return (
    <div
      data-testid="pane"
      data-follow-mode={scroll.followMode}
      data-show-btn={String(scroll.showScrollButton)}
      ref={scroll.scrollRef}
    >
      <div data-testid="content" ref={scroll.contentRef} />
      <button
        type="button"
        data-testid="begin-follow"
        onClick={() => scroll.beginFollowIfAtBottom()}
      />
      <button type="button" data-testid="scroll-bottom" onClick={() => scroll.scrollToBottom()} />
    </div>
  )
}

function setMetrics(pane: HTMLElement, scrollHeight: number, clientHeight = 400) {
  Object.defineProperty(pane, 'scrollHeight', { value: scrollHeight, configurable: true })
  Object.defineProperty(pane, 'clientHeight', { value: clientHeight, configurable: true })
}

const baseParams: Omit<UseChatScrollParams, 'sessionId' | 'messages'> = {
  streamingText: '',
  streamingReasoning: '',
  isStreaming: false,
  isBridgeActive: false,
  activeTool: null
}

describe('useChatScroll sticky auto-scroll state machine', () => {
  beforeEach(() => {
    resizeCallbacks = []
    vi.stubGlobal('ResizeObserver', MockResizeObserver)
    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
      cb(performance.now() + 1000)
      return 0
    })
    vi.stubGlobal('cancelAnimationFrame', () => {})
  })

  it('scrolls to the latest message after stale messages from the previous session are replaced', () => {
    const previousSessionMessages = [{ id: 'old-1', role: 'assistant', sessionId: 's1' }]

    const { rerender } = render(
      <Harness {...baseParams} sessionId="s1" messages={previousSessionMessages} />
    )

    const pane = screen.getByTestId('pane')
    setMetrics(pane, 1200)
    pane.scrollTop = 0

    rerender(<Harness {...baseParams} sessionId="s2" messages={previousSessionMessages} />)
    expect(pane.scrollTop).toBe(1200)

    setMetrics(pane, 400)
    pane.scrollTop = 0
    rerender(<Harness {...baseParams} sessionId="s2" messages={[]} />)
    expect(pane.scrollTop).toBe(400)

    setMetrics(pane, 1200)
    pane.scrollTop = 0
    rerender(
      <Harness
        {...baseParams}
        sessionId="s2"
        messages={[
          { id: 'new-1', role: 'user', sessionId: 's2' },
          { id: 'new-2', role: 'assistant', sessionId: 's2' }
        ]}
      />
    )

    expect(pane.scrollTop).toBe(1200)
  })

  it('does not accumulate suppressInterruptRef across same-line streaming frames', () => {
    const messages = [{ id: 'm-1', role: 'user', sessionId: 's1' }]
    const { rerender } = render(
      <Harness {...baseParams} sessionId="s1" messages={messages} isStreaming={false} />
    )

    const pane = screen.getByTestId('pane')
    setMetrics(pane, 1200, 400)
    pane.scrollTop = 1200
    fireEvent.scroll(pane)

    for (let i = 1; i <= 15; i += 1) {
      rerender(
        <Harness
          {...baseParams}
          sessionId="s1"
          messages={messages}
          isStreaming={true}
          streamingText={'token '.repeat(i)}
        />
      )
    }

    expect(pane.dataset.followMode).toBe('following')

    pane.scrollTop = 300
    fireEvent.scroll(pane)

    expect(pane.dataset.followMode).toBe('idle')
    expect(pane.dataset.showBtn).toBe('true')
  })

  it('stays pinned to bottom when following across image send, async ResizeObserver growth, bridge, and streaming', () => {
    const initialMessages = [{ id: 'm-1', role: 'assistant', sessionId: 's1' }]
    const { rerender } = render(
      <Harness {...baseParams} sessionId="s1" messages={initialMessages} />
    )

    const pane = screen.getByTestId('pane')
    setMetrics(pane, 1000, 400)
    pane.scrollTop = 600
    fireEvent.scroll(pane)
    expect(pane.dataset.followMode).toBe('following')

    // 用户发送带图消息：scrollHeight 先增长使当前位置暂时远离底部，但不应误退出 following
    setMetrics(pane, 1280, 400)
    fireEvent.scroll(pane)
    expect(pane.dataset.followMode).toBe('following')
    expect(pane.dataset.showBtn).toBe('false')

    fireEvent.click(screen.getByTestId('begin-follow'))
    expect(pane.scrollTop).toBe(1280)

    // 图片异步解码完成撑高 .messageContent：ResizeObserver 自动贴底
    setMetrics(pane, 1460, 400)
    act(() => {
      triggerResizeObservers()
    })
    expect(pane.scrollTop).toBe(1460)
    expect(pane.dataset.followMode).toBe('following')

    // 助手桥接与流式生成继续增长高度：全程钉在最底部
    setMetrics(pane, 1680, 400)
    rerender(
      <Harness
        {...baseParams}
        sessionId="s1"
        messages={[...initialMessages, { id: 'm-2', role: 'user', sessionId: 's1' }]}
        isBridgeActive={true}
        isStreaming={true}
        streamingText="第一段回复"
      />
    )
    expect(pane.scrollTop).toBe(1680)
    expect(pane.dataset.followMode).toBe('following')
  })

  it('never yanks viewport when user scrolled up (idle), and re-engages following on scroll-back or clicking ↓', async () => {
    const messages = [
      { id: 'm-1', role: 'user', sessionId: 's1' },
      { id: 'm-2', role: 'assistant', sessionId: 's1' }
    ]
    const { rerender } = render(
      <Harness {...baseParams} sessionId="s1" messages={messages} isStreaming={true} />
    )

    const pane = screen.getByTestId('pane')
    setMetrics(pane, 1400, 400)
    pane.scrollTop = 1000
    fireEvent.scroll(pane)

    // 用户向上滚轮阅读历史 -> 锁定 idle
    fireEvent.wheel(pane, { deltaY: -120 })
    pane.scrollTop = 420
    fireEvent.scroll(pane)
    expect(pane.dataset.followMode).toBe('idle')
    expect(pane.dataset.showBtn).toBe('true')

    // 在 idle 状态下：发新消息、ResizeObserver 图片撑高、流式追加均严禁强拉到底部
    setMetrics(pane, 1750, 400)
    fireEvent.click(screen.getByTestId('begin-follow'))
    act(() => {
      triggerResizeObservers()
    })
    rerender(
      <Harness
        {...baseParams}
        sessionId="s1"
        messages={[...messages, { id: 'm-3', role: 'user', sessionId: 's1' }]}
        isStreaming={true}
        streamingText="继续流式输出但不能拉回底部"
      />
    )
    expect(pane.scrollTop).toBe(420)
    expect(pane.dataset.followMode).toBe('idle')

    // 用户手动滑回底部阈值内（1750 - 1330 - 400 = 20 <= 48）-> 自动恢复 following 并隐藏按钮
    pane.scrollTop = 1330
    fireEvent.scroll(pane)
    expect(pane.dataset.followMode).toBe('following')
    expect(pane.dataset.showBtn).toBe('false')

    // 再次上滑后点击「↓」按钮 -> 滚动到底部并恢复 following
    pane.scrollTop = 500
    fireEvent.scroll(pane)
    expect(pane.dataset.followMode).toBe('idle')

    await act(async () => {
      fireEvent.click(screen.getByTestId('scroll-bottom'))
    })
    expect(pane.dataset.followMode).toBe('following')
    expect(pane.dataset.showBtn).toBe('false')
    expect(pane.scrollTop).toBe(1750)
  })
})
