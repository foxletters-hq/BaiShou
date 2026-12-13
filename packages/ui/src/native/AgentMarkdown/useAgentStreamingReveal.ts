import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore
} from 'react'
import {
  STREAMING_GRADIENT_TAIL_CHARS,
  STREAMING_INITIAL_STOCKPILE_CHARS,
  STREAMING_REVEAL_TICK_MS,
  completeStreamingMarkdownSlice,
  computeStreamingRevealStep,
  computeTargetRevealRate,
  snapStreamingRevealIndex,
  stepRevealVelocity
} from './agent-markdown-stream.util'

export interface AgentStreamingRevealResult {
  displayContent: string
  streamingTailFadeChars: number
}

interface RevealProgressState {
  revealedLen: number
  solidLen: number
}

const DEFAULT_REVEAL_SCOPE = '__default__'

const AgentStreamingRevealScopeContext = createContext<string | null>(null)

export interface AgentStreamingRevealScopeProviderProps {
  /** 作用域键（如 sessionId），隔离不同会话的渐显状态，避免跨会话串台 */
  scopeKey?: string | null
  children: React.ReactNode
}

/** 为子树内所有 AgentMarkdownRenderer 注入流式渐显隔离作用域 */
export function AgentStreamingRevealScopeProvider({
  scopeKey,
  children
}: AgentStreamingRevealScopeProviderProps): React.ReactElement {
  return React.createElement(
    AgentStreamingRevealScopeContext.Provider,
    { value: scopeKey ?? null },
    children
  )
}

function normalizeRevealScope(scopeKey?: string | null): string {
  return scopeKey && scopeKey.trim().length > 0 ? scopeKey : DEFAULT_REVEAL_SCOPE
}

const activeRevealByScope = new Map<string, Set<symbol>>()
const stopHandlersByScope = new Map<string, Map<symbol, () => void>>()
const scopeListeners = new Map<string, Set<() => void>>()
const globalListeners = new Set<() => void>()

function notifyRevealListeners(scope?: string): void {
  if (scope) {
    const scoped = scopeListeners.get(scope)
    if (scoped) {
      for (const listener of scoped) {
        listener()
      }
    }
  } else {
    for (const listeners of scopeListeners.values()) {
      for (const listener of listeners) {
        listener()
      }
    }
  }
  for (const listener of globalListeners) {
    listener()
  }
}

function setRevealInstanceActive(scope: string, id: symbol, active: boolean): void {
  const bucket = activeRevealByScope.get(scope)
  if (active) {
    if (bucket?.has(id)) return
    const nextBucket = bucket ?? new Set<symbol>()
    nextBucket.add(id)
    if (!bucket) activeRevealByScope.set(scope, nextBucket)
    notifyRevealListeners(scope)
    return
  }

  if (!bucket || !bucket.has(id)) return
  bucket.delete(id)
  if (bucket.size === 0) {
    activeRevealByScope.delete(scope)
  }
  notifyRevealListeners(scope)
}

function registerRevealStopHandler(scope: string, id: symbol, stop: () => void): () => void {
  let handlers = stopHandlersByScope.get(scope)
  if (!handlers) {
    handlers = new Map<symbol, () => void>()
    stopHandlersByScope.set(scope, handlers)
  }
  handlers.set(id, stop)
  return () => {
    const current = stopHandlersByScope.get(scope)
    if (current) {
      current.delete(id)
      if (current.size === 0) {
        stopHandlersByScope.delete(scope)
      }
    }
    setRevealInstanceActive(scope, id, false)
  }
}

/** 当前是否存在尚未揭示或尚未完全渐显的 AgentMarkdown 实例（传入 scopeKey 时按会话隔离） */
export function isAnyAgentMarkdownRevealing(scopeKey?: string | null): boolean {
  if (scopeKey !== undefined) {
    const scope = normalizeRevealScope(scopeKey)
    return (activeRevealByScope.get(scope)?.size ?? 0) > 0
  }
  for (const bucket of activeRevealByScope.values()) {
    if (bucket.size > 0) return true
  }
  return false
}

/** 立即终止进行中的渐显缓冲并落定当前文本（传入 scopeKey 仅终止该会话，省略则终止全部作用域） */
export function stopAllAgentMarkdownRevealing(scopeKey?: string | null): void {
  if (scopeKey !== undefined) {
    const scope = normalizeRevealScope(scopeKey)
    const handlers = Array.from(stopHandlersByScope.get(scope)?.values() ?? [])
    const hadActive = (activeRevealByScope.get(scope)?.size ?? 0) > 0
    activeRevealByScope.delete(scope)
    for (const stop of handlers) {
      stop()
    }
    if (hadActive) {
      notifyRevealListeners(scope)
    }
    return
  }

  const allHandlers: Array<() => void> = []
  for (const handlers of stopHandlersByScope.values()) {
    for (const stop of handlers.values()) {
      allHandlers.push(stop)
    }
  }
  const hadActive = activeRevealByScope.size > 0
  activeRevealByScope.clear()
  for (const stop of allHandlers) {
    stop()
  }
  if (hadActive) {
    notifyRevealListeners()
  }
}

/** 订阅当前是否有 AgentMarkdown 仍在渐显输出中（传入 scopeKey 按会话隔离） */
export function useIsAgentMarkdownRevealing(scopeKey?: string | null): boolean {
  const subscribe = useCallback(
    (onStoreChange: () => void) => {
      if (scopeKey !== undefined) {
        const scope = normalizeRevealScope(scopeKey)
        let set = scopeListeners.get(scope)
        if (!set) {
          set = new Set<() => void>()
          scopeListeners.set(scope, set)
        }
        set.add(onStoreChange)
        return () => {
          const current = scopeListeners.get(scope)
          if (!current) return
          current.delete(onStoreChange)
          if (current.size === 0) {
            scopeListeners.delete(scope)
          }
        }
      }
      globalListeners.add(onStoreChange)
      return () => {
        globalListeners.delete(onStoreChange)
      }
    },
    [scopeKey]
  )

  const getSnapshot = useCallback(() => isAnyAgentMarkdownRevealing(scopeKey), [scopeKey])

  return useSyncExternalStore(subscribe, getSnapshot, () => false)
}

interface RevealClockState {
  rateCharsPerSec: number
  charBudget: number
  fadeBudget: number
}

function resetRevealClock(clock: RevealClockState): void {
  clock.rateCharsPerSec = 0
  clock.charBudget = 0
  clock.fadeBudget = 0
}

function stepRevealProgressWithClock(
  prev: RevealProgressState,
  targetText: string,
  isStreaming: boolean,
  dtSec: number,
  clock: RevealClockState
): RevealProgressState {
  const targetLen = targetText.length
  if (targetLen === 0) {
    resetRevealClock(clock)
    if (prev.revealedLen === 0 && prev.solidLen === 0) return prev
    return { revealedLen: 0, solidLen: 0 }
  }

  const clampedRevealed = Math.min(prev.revealedLen, targetLen)
  const clampedSolid = Math.min(prev.solidLen, clampedRevealed)
  const backlog = targetLen - clampedRevealed

  let nextRevealed = clampedRevealed
  if (backlog > 0) {
    const targetRate = computeTargetRevealRate(backlog, isStreaming)
    clock.rateCharsPerSec = stepRevealVelocity(clock.rateCharsPerSec, targetRate, dtSec)
    clock.charBudget += clock.rateCharsPerSec * dtSec
    let desiredStep = Math.floor(clock.charBudget)
    if (desiredStep <= 0 && clock.charBudget >= 0.85) {
      desiredStep = 1
    }
    desiredStep = Math.min(backlog, desiredStep)
    if (desiredStep > 0) {
      nextRevealed = snapStreamingRevealIndex(
        targetText,
        clampedRevealed + desiredStep,
        clampedRevealed
      )
      const actualAdvance = nextRevealed - clampedRevealed
      clock.charBudget = Math.max(0, clock.charBudget - actualAdvance)
    }
  } else {
    clock.charBudget = 0
  }

  const minSolidFloor = Math.max(0, nextRevealed - STREAMING_GRADIENT_TAIL_CHARS)
  const fadeRate = backlog > 0 ? Math.max(24, clock.rateCharsPerSec * 0.92) : 95
  clock.fadeBudget += fadeRate * dtSec
  const fadeAdvance = Math.floor(clock.fadeBudget)
  if (fadeAdvance > 0) {
    clock.fadeBudget = Math.max(0, clock.fadeBudget - fadeAdvance)
  }
  const nextSolid = Math.min(nextRevealed, Math.max(minSolidFloor, clampedSolid + fadeAdvance))

  if (nextRevealed === prev.revealedLen && nextSolid === prev.solidLen) {
    return prev
  }

  return {
    revealedLen: nextRevealed,
    solidLen: nextSolid
  }
}

function stepInitialRevealProgress(
  prev: RevealProgressState,
  targetText: string,
  isStreaming: boolean
): RevealProgressState {
  const targetLen = targetText.length
  if (targetLen === 0) {
    if (prev.revealedLen === 0 && prev.solidLen === 0) return prev
    return { revealedLen: 0, solidLen: 0 }
  }
  const clampedRevealed = Math.min(prev.revealedLen, targetLen)
  const clampedSolid = Math.min(prev.solidLen, clampedRevealed)
  const backlog = targetLen - clampedRevealed
  if (backlog <= 0) return prev

  const step = computeStreamingRevealStep(backlog, isStreaming)
  const nextRevealed = snapStreamingRevealIndex(targetText, clampedRevealed + step, clampedRevealed)
  const minSolidFloor = Math.max(0, nextRevealed - STREAMING_GRADIENT_TAIL_CHARS)
  const nextSolid = Math.min(nextRevealed, Math.max(minSolidFloor, clampedSolid))
  if (nextRevealed === prev.revealedLen && nextSolid === prev.solidLen) return prev
  return { revealedLen: nextRevealed, solidLen: nextSolid }
}

/**
 * 移动端伙伴流式输出“自主节拍平滑揭示”控制 Hook：
 * - 用 VSync 对齐的 requestAnimationFrame 自主刷新时钟（~30Hz）驱动连续速度平滑追踪与小数字符累加
 * - 按 scopeKey（sessionId）隔离活跃揭示实例，杜绝跨会话残留卡住重试按钮或滚动交接
 */
export function useAgentStreamingReveal(
  content: string,
  isStreaming: boolean,
  explicitScopeKey?: string | null
): AgentStreamingRevealResult {
  const contextScopeKey = useContext(AgentStreamingRevealScopeContext)
  const revealScope = normalizeRevealScope(explicitScopeKey ?? contextScopeKey)

  const instanceIdRef = useRef<symbol | null>(null)
  if (!instanceIdRef.current) {
    instanceIdRef.current = Symbol('agent-markdown-reveal')
  }

  const clockRef = useRef<RevealClockState>({
    rateCharsPerSec: 0,
    charBudget: 0,
    fadeBudget: 0
  })

  const wasStreamingRef = useRef(isStreaming)
  const stoppedByUserRef = useRef(false)
  const prevContentLenRef = useRef(content.length)
  if (content.length < prevContentLenRef.current || (!isStreaming && !wasStreamingRef.current)) {
    if (!isStreaming) {
      stoppedByUserRef.current = false
    }
    resetRevealClock(clockRef.current)
  }
  prevContentLenRef.current = content.length

  if (isStreaming && !stoppedByUserRef.current) {
    wasStreamingRef.current = true
  }

  const contentRef = useRef(content)
  contentRef.current = content
  const isStreamingRef = useRef(isStreaming)
  isStreamingRef.current = isStreaming && !stoppedByUserRef.current

  const [progress, setProgress] = useState<RevealProgressState>(() => {
    if (!isStreaming) {
      return { revealedLen: content.length, solidLen: content.length }
    }
    if (content.length < STREAMING_INITIAL_STOCKPILE_CHARS) {
      return { revealedLen: 0, solidLen: 0 }
    }
    const firstStep = computeStreamingRevealStep(content.length, true)
    const initialRevealed = snapStreamingRevealIndex(content, firstStep, 0)
    return {
      revealedLen: initialRevealed,
      solidLen: Math.max(0, initialRevealed - STREAMING_GRADIENT_TAIL_CHARS)
    }
  })

  const hasPendingReveal =
    wasStreamingRef.current &&
    (progress.revealedLen < content.length || progress.solidLen < progress.revealedLen)

  if (!isStreaming && !hasPendingReveal && wasStreamingRef.current) {
    wasStreamingRef.current = false
    resetRevealClock(clockRef.current)
  }

  useEffect(() => {
    let mounted = true
    const id = instanceIdRef.current!
    const unregister = registerRevealStopHandler(revealScope, id, () => {
      stoppedByUserRef.current = true
      wasStreamingRef.current = false
      isStreamingRef.current = false
      resetRevealClock(clockRef.current)
      if (!mounted) return
      const len = contentRef.current.length
      setProgress((prev) =>
        prev.revealedLen === len && prev.solidLen === len
          ? prev
          : { revealedLen: len, solidLen: len }
      )
    })
    return () => {
      mounted = false
      unregister()
    }
  }, [revealScope])

  useEffect(() => {
    const id = instanceIdRef.current!
    setRevealInstanceActive(revealScope, id, hasPendingReveal)
    return () => {
      setRevealInstanceActive(revealScope, id, false)
    }
  }, [revealScope, hasPendingReveal])

  useEffect(() => {
    if (!wasStreamingRef.current && !isStreaming) {
      resetRevealClock(clockRef.current)
      setProgress((prev) => {
        if (prev.revealedLen === content.length && prev.solidLen === content.length) return prev
        return { revealedLen: content.length, solidLen: content.length }
      })
      return
    }

    if (!content) {
      resetRevealClock(clockRef.current)
      setProgress((prev) =>
        prev.revealedLen === 0 && prev.solidLen === 0 ? prev : { revealedLen: 0, solidLen: 0 }
      )
      return
    }

    setProgress((prev) => {
      if (prev.revealedLen > content.length) {
        resetRevealClock(clockRef.current)
        return { revealedLen: content.length, solidLen: content.length }
      }
      // 当首包囤积已满或流已结束时立即释放首段词句
      if (
        prev.revealedLen === 0 &&
        (content.length >= STREAMING_INITIAL_STOCKPILE_CHARS || !isStreaming)
      ) {
        return stepInitialRevealProgress(prev, content, isStreaming)
      }
      return prev
    })
  }, [content, isStreaming])

  useEffect(() => {
    if (!hasPendingReveal) {
      return
    }

    let cancelled = false
    let rafId: number | null = null
    let fallbackTimer: ReturnType<typeof setTimeout> | null = null
    let lastCommitAt = Date.now()

    const tick = () => {
      if (cancelled) return
      const now = Date.now()
      const elapsedMs = now - lastCommitAt
      if (elapsedMs >= STREAMING_REVEAL_TICK_MS) {
        const dtSec = Math.max(0.016, Math.min(0.1, elapsedMs / 1000))
        lastCommitAt = now
        setProgress((prev) => {
          const next = stepRevealProgressWithClock(
            prev,
            contentRef.current,
            isStreamingRef.current,
            dtSec,
            clockRef.current
          )
          if (
            !isStreamingRef.current &&
            next.revealedLen >= contentRef.current.length &&
            next.solidLen >= next.revealedLen
          ) {
            wasStreamingRef.current = false
            resetRevealClock(clockRef.current)
          }
          return next
        })
      }

      if (typeof requestAnimationFrame === 'function') {
        rafId = requestAnimationFrame(tick)
      } else {
        fallbackTimer = setTimeout(tick, STREAMING_REVEAL_TICK_MS)
      }
    }

    if (typeof requestAnimationFrame === 'function') {
      rafId = requestAnimationFrame(tick)
    } else {
      fallbackTimer = setTimeout(tick, STREAMING_REVEAL_TICK_MS)
    }

    return () => {
      cancelled = true
      if (rafId !== null) cancelAnimationFrame(rafId)
      if (fallbackTimer !== null) clearTimeout(fallbackTimer)
    }
  }, [hasPendingReveal])

  const activeStreaming = wasStreamingRef.current || isStreaming
  const clampedRevealed = activeStreaming
    ? Math.min(progress.revealedLen, content.length)
    : content.length
  const clampedSolid = activeStreaming
    ? Math.min(progress.solidLen, clampedRevealed)
    : content.length
  const isPartial = activeStreaming && clampedRevealed < content.length
  const rawSlice = isPartial ? content.slice(0, clampedRevealed) : content
  const displayContent = useMemo(
    () => (activeStreaming ? completeStreamingMarkdownSlice(rawSlice, isPartial) : content),
    [activeStreaming, content, isPartial, rawSlice]
  )
  const streamingTailFadeChars = activeStreaming ? Math.max(0, clampedRevealed - clampedSolid) : 0

  return {
    displayContent,
    streamingTailFadeChars
  }
}
