import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { EditorView } from '@codemirror/view'
import {
  calculateCaretScrollTarget,
  cancelCaretScrollAnimation,
  handleTouchPointerEnd,
  noteTouchInteractionStart,
  resolveLineBlockMetrics,
  scheduleEnsureCaretVisible,
  scheduleForcedCaretScroll,
  shouldSkipStaleMountCaretScroll
} from '../diary-editor-scroll'
import { diaryEditorState } from '../diary-editor-state'

function createMockEditorView(overrides?: {
  pos?: number
  assoc?: number
  scrollTop?: number
  clientHeight?: number
  scrollHeight?: number
  coords?: { top: number; bottom: number } | null
  lineBlock?: { from: number; to: number; top: number; height: number }
}): {
  view: EditorView
  scrollDOM: {
    scrollTop: number
    clientHeight: number
    scrollHeight: number
    getBoundingClientRect: () => DOMRect
  }
} {
  const scrollDOM = {
    scrollTop: overrides?.scrollTop ?? 450,
    clientHeight: overrides?.clientHeight ?? 250,
    scrollHeight: overrides?.scrollHeight ?? 1400,
    getBoundingClientRect: () =>
      ({
        top: 0,
        bottom: overrides?.clientHeight ?? 250,
        left: 0,
        right: 360,
        width: 360,
        height: overrides?.clientHeight ?? 250,
        x: 0,
        y: 0,
        toJSON: () => ({})
      }) as DOMRect
  }

  const pos = overrides?.pos ?? 20
  const view = {
    scrollDOM,
    defaultLineHeight: 24,
    state: {
      selection: {
        main: { head: pos, anchor: pos, assoc: overrides?.assoc ?? 0 }
      },
      doc: {
        length: 200,
        lineAt: () => ({ from: 20, to: 52 })
      }
    },
    coordsAtPos: vi.fn(() => overrides?.coords ?? null),
    lineBlockAtPos: vi.fn(() => overrides?.lineBlock ?? { from: 20, to: 52, top: 500, height: 400 })
  } as unknown as EditorView

  return { view, scrollDOM }
}

describe('diary-editor-scroll oscillation guards', () => {
  beforeEach(() => {
    diaryEditorState.view = null
    diaryEditorState.activeScrollMode = 'viewport'
    diaryEditorState.bottomScrollInsetPx = 20
    diaryEditorState.keyboardVisible = true
    diaryEditorState.suppressCaretScrollUntil = 0
    diaryEditorState.userScrollLockUntil = 0
    diaryEditorState.programmaticScroll = false
    diaryEditorState.caretScrollFrameId = null
    diaryEditorState.caretPlacedByUser = true
    diaryEditorState.lastTouchWasImageHit = false
  })

  afterEach(() => {
    cancelCaretScrollAnimation()
    vi.unstubAllGlobals()
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  it('converges in one step without oscillating when target height exceeds safe keyboard viewport', () => {
    // 复现录屏场景：400px 大图落在键盘弹出后的 250px 视口内（chromeBottom=60, topBuffer=48, safeHeight=142）
    const base = {
      pos: 20,
      caretTop: 500,
      caretBottom: 900,
      clientHeight: 250,
      scrollHeight: 1400,
      chromeBottom: 60,
      topBuffer: 48
    }

    // 顶部已在安全区内：不主动下跳到图片底部
    expect(calculateCaretScrollTarget({ ...base, scrollTop: 452 })).toBeNull()

    // 从图片底部状态（710）恢复时：一次跳到顶部（452），后续重复触发均返回 null，不再顶底振荡
    const first = calculateCaretScrollTarget({ ...base, scrollTop: 710 })
    expect(first).toBe(452)
    expect(calculateCaretScrollTarget({ ...base, scrollTop: first! })).toBeNull()
    expect(calculateCaretScrollTarget({ ...base, scrollTop: Math.floor(first! - 0.8) })).toBeNull()
  })

  it('converges without oscillating in ultra-short viewports where safeHeight <= 0', () => {
    const base = {
      pos: 30,
      caretTop: 320,
      caretBottom: 344,
      clientHeight: 90,
      scrollHeight: 1200,
      chromeBottom: 60,
      topBuffer: 48
    }

    const first = calculateCaretScrollTarget({ ...base, scrollTop: 0 })
    expect(first).not.toBeNull()
    expect(calculateCaretScrollTarget({ ...base, scrollTop: first! })).toBeNull()
  })

  it('keeps normal single-line caret above and below an image stable across repeated checks', () => {
    const above = {
      pos: 20,
      caretTop: 500,
      caretBottom: 524,
      clientHeight: 250,
      scrollHeight: 1400,
      chromeBottom: 60,
      topBuffer: 48
    }
    const targetAbove = calculateCaretScrollTarget({ ...above, scrollTop: 710 })
    expect(targetAbove).toBe(452)
    expect(calculateCaretScrollTarget({ ...above, scrollTop: targetAbove! })).toBeNull()

    const below = {
      pos: 52,
      caretTop: 876,
      caretBottom: 900,
      clientHeight: 250,
      scrollHeight: 1400,
      chromeBottom: 60,
      topBuffer: 48
    }
    const targetBelow = calculateCaretScrollTarget({ ...below, scrollTop: 452 })
    expect(targetBelow).toBe(710)
    expect(calculateCaretScrollTarget({ ...below, scrollTop: targetBelow! })).toBeNull()
  })

  it('still avoids scrolling back to doc start when pos <= 1 and already scrolled down', () => {
    expect(
      calculateCaretScrollTarget({
        pos: 0,
        caretTop: 10,
        caretBottom: 34,
        scrollTop: 300,
        clientHeight: 250,
        scrollHeight: 1200,
        chromeBottom: 60,
        topBuffer: 48
      })
    ).toBeNull()
  })

  it('anchors fallback lineBlock metrics to top at block start and bottom at block end', () => {
    const startMock = createMockEditorView({
      pos: 20,
      coords: null,
      lineBlock: { from: 20, to: 52, top: 500, height: 400 }
    })
    expect(resolveLineBlockMetrics(startMock.view, 20)).toEqual({ top: 500, bottom: 524 })

    const endMock = createMockEditorView({
      pos: 52,
      coords: null,
      lineBlock: { from: 20, to: 52, top: 500, height: 400 }
    })
    expect(resolveLineBlockMetrics(endMock.view, 52)).toEqual({ top: 876, bottom: 900 })
  })

  it('cancels pending forced scroll timers on cancelCaretScrollAnimation', () => {
    vi.useFakeTimers()
    vi.stubGlobal('window', globalThis)
    vi.stubGlobal('document', { activeElement: null })
    vi.stubGlobal('HTMLElement', class MockHtmlElement {})
    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) =>
      setTimeout(() => cb(0), 16)
    )
    vi.stubGlobal('cancelAnimationFrame', (id: number) => clearTimeout(id))

    const { view, scrollDOM } = createMockEditorView({
      pos: 20,
      scrollTop: 710,
      coords: { top: -210, bottom: -186 }
    })
    diaryEditorState.view = view

    scheduleForcedCaretScroll()
    // 首次调用即刻滚回 452
    expect(scrollDOM.scrollTop).toBe(452)

    // 模拟用户手动滚离后触发 touchstart -> cancelCaretScrollAnimation
    scrollDOM.scrollTop = 600
    cancelCaretScrollAnimation()

    // 原本 100ms / 280ms 的强制补滚定时器已被取消，不会再把用户拉回
    vi.advanceTimersByTime(350)
    expect(scrollDOM.scrollTop).toBe(600)
  })

  it('never pulls viewport back to mount-default docLength when browsing upper content or passively blurred', () => {
    vi.useFakeTimers()
    vi.stubGlobal('window', globalThis)
    vi.stubGlobal('document', { activeElement: null })
    vi.stubGlobal('HTMLElement', class MockHtmlElement {})
    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) =>
      setTimeout(() => cb(0), 16)
    )
    vi.stubGlobal('cancelAnimationFrame', (id: number) => clearTimeout(id))

    // 模拟挂载后光标静默停在文末 docLength=200，用户向上翻阅到顶部 scrollTop=40 浏览图片
    const { view, scrollDOM } = createMockEditorView({
      pos: 200,
      scrollTop: 40,
      clientHeight: 500,
      scrollHeight: 1600,
      coords: { top: 1520, bottom: 1544 }
    })
    ;(view as unknown as { hasFocus: boolean }).hasFocus = false
    diaryEditorState.view = view
    diaryEditorState.keyboardVisible = false
    diaryEditorState.caretPlacedByUser = false

    expect(shouldSkipStaleMountCaretScroll()).toBe(true)

    // 1) 未聚焦无键盘或被动触发滚动时，绝不把视口拉回文末 200
    scheduleEnsureCaretVisible()
    scheduleForcedCaretScroll()
    vi.advanceTimersByTime(400)
    expect(scrollDOM.scrollTop).toBe(40)

    // 2) 即使发生异常被动聚焦（hasFocus=true），只要 caretPlacedByUser=false 仍停在挂载默认文末，依然不拉回底部
    ;(view as unknown as { hasFocus: boolean }).hasFocus = true
    scheduleEnsureCaretVisible()
    scheduleForcedCaretScroll()
    vi.advanceTimersByTime(400)
    expect(scrollDOM.scrollTop).toBe(40)

    // 3) 点击图片时保留 userScrollLockUntil 不清零
    diaryEditorState.userScrollLockUntil = Date.now() + 3000
    diaryEditorState.lastTouchWasImageHit = true
    handleTouchPointerEnd(null)
    expect(diaryEditorState.userScrollLockUntil).toBeGreaterThan(Date.now())

    // 4) 当用户主动放置了光标（caretPlacedByUser=true 且键盘弹出）后，正常滚向目标光标位置
    diaryEditorState.lastTouchWasImageHit = false
    diaryEditorState.caretPlacedByUser = true
    diaryEditorState.keyboardVisible = true
    noteTouchInteractionStart({ touches: [] } as unknown as TouchEvent)
    scheduleForcedCaretScroll()
    expect(scrollDOM.scrollTop).toBeGreaterThan(40)
  })
})
