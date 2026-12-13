import { useState, useRef, useEffect, useLayoutEffect, useCallback } from 'react'

const BOTTOM_THRESHOLD_PX = 48
const UPWARD_SCROLL_EPSILON_PX = 1
const SMOOTH_SCROLL_DURATION_MS = 360

export type ScrollFollowMode = 'following' | 'idle'

export interface UseChatScrollParams {
  sessionId: string | undefined
  messages: any[]
  streamingText: string
  streamingReasoning: string
  isStreaming: boolean
  /** 发送后到流式落库前的桥接阶段，保持跟随贴底不断档 */
  isBridgeActive?: boolean
  activeTool: { name: string; args: any } | null
  /** 额外流式信号（如 timeline 长度），变化时在跟随模式下贴底 */
  streamFollowKey?: string | number
}

export interface UseChatScrollResult {
  scrollRef: React.RefObject<HTMLDivElement | null>
  /** 绑定在消息内容内层容器（.messageContent）上，监听图片加载/气泡撑高等异步尺寸增长 */
  contentRef: React.RefObject<HTMLDivElement | null>
  showScrollButton: boolean
  followMode: ScrollFollowMode
  /** 用户点击「回到底部」：平滑滚动并恢复跟随 */
  scrollToBottom: () => void
  /** 发送消息时调用：仅当当前处于 following 模式时保持贴底，绝不在用户已上滑时强拉 */
  beginFollowIfAtBottom: () => void
}

function isNearBottom(el: HTMLElement, threshold = BOTTOM_THRESHOLD_PX): boolean {
  const { scrollTop, scrollHeight, clientHeight } = el
  return scrollHeight - scrollTop - clientHeight <= threshold
}

function smoothScrollToBottom(
  container: HTMLElement,
  duration = SMOOTH_SCROLL_DURATION_MS
): Promise<void> {
  const start = container.scrollTop
  const end = Math.max(0, container.scrollHeight - container.clientHeight)
  const change = end - start

  if (Math.abs(change) < 2 || duration <= 0) {
    container.scrollTop = container.scrollHeight
    return Promise.resolve()
  }

  return new Promise((resolve) => {
    const startTime = performance.now()

    const animate = (currentTime: number) => {
      const targetEnd = Math.max(0, container.scrollHeight - container.clientHeight)
      const progress = Math.min((currentTime - startTime) / duration, 1)
      const ease = 1 - Math.pow(1 - progress, 4)
      container.scrollTop = start + (targetEnd - start) * ease

      if (progress < 1) {
        requestAnimationFrame(animate)
      } else {
        container.scrollTop = container.scrollHeight
        resolve()
      }
    }

    requestAnimationFrame(animate)
  })
}

/**
 * 伙伴对话 Sticky Auto-Scroll 跟随状态机：
 *
 * - `following`（位于底部自动跟随态）：
 *   用户发消息、图片异步解码撑高、助手气泡挂载、思考过程展开、流式输出全程稳定钉在最底部。
 *   内容高度异步增长（`scrollHeight` 变大但 `scrollTop` 未上移）绝不误判为用户上滑！
 * - `idle`（用户主动上滑阅读历史态）：
 *   一旦用户主动向上滚轮或上拉滚动条离开底部阈值，立即锁定 `idle` 并展示 `↓` 按钮；
 *   此后无论用户继续发送消息还是助手流式输出，绝不强行把视口拽回底部，
 *   直到用户手动滑回底部阈值内或点击 `↓` 按钮才恢复 `following`。
 */
export function useChatScroll(params: UseChatScrollParams): UseChatScrollResult {
  const {
    sessionId,
    messages,
    streamingText,
    streamingReasoning,
    isStreaming,
    isBridgeActive = false,
    activeTool,
    streamFollowKey
  } = params

  const scrollRef = useRef<HTMLDivElement>(null)
  const contentRef = useRef<HTMLDivElement>(null)
  const followModeRef = useRef<ScrollFollowMode>('following')
  const [followMode, setFollowMode] = useState<ScrollFollowMode>('following')
  const [showScrollButton, setShowScrollButton] = useState(false)
  const pendingInstantBottomRef = useRef(true)
  const prevSessionIdRef = useRef<string | undefined>(undefined)
  const suppressInterruptRef = useRef(0)
  const isSmoothScrollingRef = useRef(false)
  const lastObservedScrollTopRef = useRef(0)

  if (prevSessionIdRef.current !== sessionId) {
    prevSessionIdRef.current = sessionId
    pendingInstantBottomRef.current = true
    suppressInterruptRef.current = 0
    lastObservedScrollTopRef.current = 0
    followModeRef.current = 'following'
    if (followMode !== 'following') {
      setFollowMode('following')
      setShowScrollButton(false)
    }
  }

  const setFollowModeState = useCallback((mode: ScrollFollowMode) => {
    followModeRef.current = mode
    setFollowMode(mode)
    setShowScrollButton(mode === 'idle')
  }, [])

  const enterFollowing = useCallback(() => {
    if (followModeRef.current === 'following') {
      setShowScrollButton(false)
      return
    }
    setFollowModeState('following')
  }, [setFollowModeState])

  const exitFollowing = useCallback(() => {
    if (followModeRef.current === 'idle') return
    setFollowModeState('idle')
  }, [setFollowModeState])

  const jumpToBottomInstant = useCallback(() => {
    const el = scrollRef.current
    if (!el) return
    const prevScrollTop = el.scrollTop
    if (el.style.scrollBehavior && el.style.scrollBehavior !== 'auto') {
      const prevBehavior = el.style.scrollBehavior
      el.style.scrollBehavior = 'auto'
      el.scrollTop = el.scrollHeight
      el.style.scrollBehavior = prevBehavior
    } else {
      el.scrollTop = el.scrollHeight
    }
    lastObservedScrollTopRef.current = el.scrollTop
    if (el.scrollTop !== prevScrollTop) {
      suppressInterruptRef.current = 1
    }
  }, [])

  useLayoutEffect(() => {
    if (!pendingInstantBottomRef.current) return
    jumpToBottomInstant()
    if (messages.length === 0) return

    // 切换会话后的首帧可能还挂着上一个会话的消息：
    // 此时不能消费待贴底标记，否则新会话消息真正到达时就不会再滚到底部。
    const ownerSessionId = (messages[messages.length - 1] as { sessionId?: unknown } | undefined)
      ?.sessionId
    if (
      typeof ownerSessionId === 'string' &&
      ownerSessionId.length > 0 &&
      sessionId &&
      ownerSessionId !== sessionId
    ) {
      return
    }

    pendingInstantBottomRef.current = false
    setFollowModeState('following')
    requestAnimationFrame(() => {
      if (followModeRef.current === 'following') {
        jumpToBottomInstant()
      }
      requestAnimationFrame(() => {
        if (followModeRef.current === 'following') {
          jumpToBottomInstant()
        }
      })
    })
  }, [sessionId, messages, jumpToBottomInstant, setFollowModeState])

  useEffect(() => {
    const el = scrollRef.current
    if (!el) return
    lastObservedScrollTopRef.current = el.scrollTop

    const handleScroll = () => {
      if (isSmoothScrollingRef.current) {
        lastObservedScrollTopRef.current = el.scrollTop
        return
      }

      const currentTop = el.scrollTop
      const prevTop = lastObservedScrollTopRef.current

      if (suppressInterruptRef.current > 0) {
        suppressInterruptRef.current -= 1
        // 仅忽略非上移的程序化贴底 scroll；若用户实质上拉滚动条则立即响应
        if (currentTop >= prevTop - UPWARD_SCROLL_EPSILON_PX) {
          lastObservedScrollTopRef.current = currentTop
          return
        }
        suppressInterruptRef.current = 0
      }

      const scrolledUp = currentTop < prevTop - UPWARD_SCROLL_EPSILON_PX
      const scrolledDown = currentTop > prevTop + UPWARD_SCROLL_EPSILON_PX
      lastObservedScrollTopRef.current = currentTop

      if (isNearBottom(el)) {
        if (followModeRef.current === 'idle' && scrolledDown) {
          enterFollowing()
        }
        return
      }

      // 只有当 scrollTop 真实向上减小时才判定为用户主动上滑；
      // 图片异步加载或新气泡插入仅增大 scrollHeight，绝不退出 following！
      if (scrolledUp) {
        exitFollowing()
      }
    }

    const handleWheel = (e: WheelEvent) => {
      if (isSmoothScrollingRef.current) return
      if (e.deltaY < 0) {
        suppressInterruptRef.current = 0
        exitFollowing()
        return
      }
      if (e.deltaY > 0 && isNearBottom(el)) {
        enterFollowing()
      }
    }

    const handleTouchMove = () => {
      if (isSmoothScrollingRef.current) return
      const currentTop = el.scrollTop
      if (
        !isNearBottom(el) &&
        currentTop < lastObservedScrollTopRef.current - UPWARD_SCROLL_EPSILON_PX
      ) {
        exitFollowing()
      }
      lastObservedScrollTopRef.current = currentTop
    }

    el.addEventListener('scroll', handleScroll, { passive: true })
    el.addEventListener('wheel', handleWheel, { passive: true })
    el.addEventListener('touchmove', handleTouchMove, { passive: true })

    return () => {
      el.removeEventListener('scroll', handleScroll)
      el.removeEventListener('wheel', handleWheel)
      el.removeEventListener('touchmove', handleTouchMove)
    }
  }, [sessionId, enterFollowing, exitFollowing, messages.length])

  // 监听消息内容容器（图片加载完成、气泡展开、StreamingBubble 挂载）与滚动视口尺寸变化：
  // 只要处于 following 态即刻同步贴底，彻底消除发图/回复后悬在半空的问题。
  useEffect(() => {
    if (typeof ResizeObserver === 'undefined') return undefined
    const scroller = scrollRef.current
    const content = contentRef.current
    if (!scroller && !content) return undefined

    const observer = new ResizeObserver(() => {
      if (isSmoothScrollingRef.current) return
      if (followModeRef.current !== 'following') return
      jumpToBottomInstant()
    })

    if (scroller) observer.observe(scroller)
    if (content) observer.observe(content)

    return () => {
      observer.disconnect()
    }
  }, [sessionId, messages.length, isStreaming, isBridgeActive, jumpToBottomInstant])

  const followScrollToBottom = useCallback(() => {
    if (followModeRef.current !== 'following') return
    jumpToBottomInstant()
  }, [jumpToBottomInstant])

  const beginFollowIfAtBottom = useCallback(() => {
    // 严格遵守跟随态契约：用户已上滑（idle）时发消息也不强拉到底部；
    // 用户在底部（following）时无论气泡/图片是否已先行撑高 scrollHeight，始终钉住底部。
    if (followModeRef.current !== 'following') return
    jumpToBottomInstant()
    requestAnimationFrame(() => {
      if (followModeRef.current === 'following') {
        jumpToBottomInstant()
      }
    })
  }, [jumpToBottomInstant])

  const scrollToBottom = useCallback(() => {
    const el = scrollRef.current
    if (!el) return

    setFollowModeState('following')
    isSmoothScrollingRef.current = true

    void smoothScrollToBottom(el).finally(() => {
      el.scrollTop = el.scrollHeight
      lastObservedScrollTopRef.current = el.scrollTop
      requestAnimationFrame(() => {
        setFollowModeState('following')
        isSmoothScrollingRef.current = false
      })
    })
  }, [setFollowModeState])

  const prevNewestIdRef = useRef<string | null>(null)
  const prevMsgCountRef = useRef<number>(0)
  useLayoutEffect(() => {
    if (pendingInstantBottomRef.current) return

    const newestMsg = messages[messages.length - 1]
    const isNewMessageAdded =
      (newestMsg?.id && newestMsg.id !== prevNewestIdRef.current) ||
      messages.length > prevMsgCountRef.current

    if (isNewMessageAdded || activeTool || isBridgeActive) {
      followScrollToBottom()
    }
    prevNewestIdRef.current = newestMsg?.id || null
    prevMsgCountRef.current = messages.length
  }, [messages, activeTool, isBridgeActive, followScrollToBottom])

  const streamActive = isStreaming || isBridgeActive
  const streamFollowRafRef = useRef<number | null>(null)
  useLayoutEffect(() => {
    if (!streamActive || followModeRef.current !== 'following') return

    if (streamFollowRafRef.current != null) return

    streamFollowRafRef.current = requestAnimationFrame(() => {
      streamFollowRafRef.current = null
      if (followModeRef.current === 'following') {
        jumpToBottomInstant()
      }
    })
  }, [streamActive, streamingText, streamingReasoning, streamFollowKey, jumpToBottomInstant])

  useEffect(() => {
    return () => {
      if (streamFollowRafRef.current != null) {
        cancelAnimationFrame(streamFollowRafRef.current)
        streamFollowRafRef.current = null
      }
    }
  }, [streamActive])

  return {
    scrollRef,
    contentRef,
    showScrollButton,
    followMode,
    scrollToBottom,
    beginFollowIfAtBottom
  }
}
