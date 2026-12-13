import React from 'react'
import { Text } from 'react-native'
import {
  STREAMING_CHUNK_FADE_DURATION_MS,
  applyAlphaToColor
} from '../AgentMarkdown/agent-markdown-stream.util'

interface FadingTextChunk {
  id: number
  start: number
  end: number
  bornAt: number
}

function shallowEqualStyle(
  a: Record<string, unknown> | undefined,
  b: Record<string, unknown> | undefined
): boolean {
  if (a === b) return true
  if (!a || !b) return false
  const keysA = Object.keys(a)
  const keysB = Object.keys(b)
  if (keysA.length !== keysB.length) return false
  for (let i = 0; i < keysA.length; i++) {
    const key = keysA[i]!
    if (a[key] !== b[key]) return false
  }
  return true
}

export interface StreamingAnimatedTextProps {
  content: string
  fadeStartInNode: number | null
  baseColor: string
  inheritedStyles: { color?: string }
  baseTextStyle?: object
}

/**
 * 对齐桌面端 @ant-design/x-markdown AnimationText 的叶节点独立渐显组件：
 * - 每次囤积释放的新词句作为一个固定区间 chunk 追加，拥有独立的 bornAt 时间戳
 * - 仅在该叶节点内部通过单实例 requestAnimationFrame 以 ~30fps 推进 240ms 缓出透明度过渡
 * - 动画期间无需重跑外层 Markdown 解析或触发段落重排，已完全显色的前缀自动合并回纯文本
 */
export const StreamingAnimatedText = React.memo(
  function StreamingAnimatedText({
    content,
    fadeStartInNode,
    baseColor,
    inheritedStyles,
    baseTextStyle
  }: StreamingAnimatedTextProps) {
    const chunksRef = React.useRef<FadingTextChunk[]>([])
    const trackedLenRef = React.useRef<number>(
      fadeStartInNode !== null ? fadeStartInNode : content.length
    )
    const nextChunkIdRef = React.useRef(1)
    const rafIdRef = React.useRef<number | null>(null)
    const lastTickRef = React.useRef(0)
    const isMountedRef = React.useRef(false)
    const [, setTick] = React.useState(0)

    if (content.length < trackedLenRef.current) {
      chunksRef.current = []
      trackedLenRef.current = fadeStartInNode !== null ? fadeStartInNode : content.length
    }

    if (fadeStartInNode !== null && content.length > trackedLenRef.current) {
      const now = Date.now()
      const start = Math.max(0, Math.min(trackedLenRef.current, content.length))
      if (content.length > start) {
        const last = chunksRef.current[chunksRef.current.length - 1]
        if (last && now - last.bornAt < 45 && last.end === start) {
          last.end = content.length
        } else {
          chunksRef.current.push({
            id: nextChunkIdRef.current++,
            start,
            end: content.length,
            bornAt: now
          })
        }
      }
      trackedLenRef.current = content.length
    } else if (fadeStartInNode === null && chunksRef.current.length === 0) {
      trackedLenRef.current = content.length
    }

    const hasActiveChunks = chunksRef.current.length > 0

    React.useEffect(() => {
      isMountedRef.current = true
      return () => {
        isMountedRef.current = false
        if (rafIdRef.current !== null) {
          cancelAnimationFrame(rafIdRef.current)
          rafIdRef.current = null
        }
      }
    }, [])

    React.useEffect(() => {
      if (!hasActiveChunks) {
        if (rafIdRef.current !== null) {
          cancelAnimationFrame(rafIdRef.current)
          rafIdRef.current = null
        }
        return
      }
      if (rafIdRef.current !== null) return

      const step = () => {
        if (!isMountedRef.current) {
          rafIdRef.current = null
          return
        }
        const now = Date.now()
        while (
          chunksRef.current.length > 0 &&
          now - chunksRef.current[0]!.bornAt >= STREAMING_CHUNK_FADE_DURATION_MS
        ) {
          chunksRef.current.shift()
        }
        if (chunksRef.current.length === 0) {
          rafIdRef.current = null
          setTick((t) => t + 1)
          return
        }
        if (now - lastTickRef.current >= 33) {
          lastTickRef.current = now
          setTick((t) => t + 1)
        }
        rafIdRef.current = requestAnimationFrame(step)
      }

      rafIdRef.current = requestAnimationFrame(step)
    })

    const textStyle = [inheritedStyles, baseTextStyle]

    if (chunksRef.current.length === 0) {
      return <Text style={textStyle}>{content}</Text>
    }

    const now = Date.now()
    const firstChunkStart = Math.min(content.length, chunksRef.current[0]!.start)
    const solidPrefix = firstChunkStart > 0 ? content.slice(0, firstChunkStart) : ''

    return (
      <Text style={textStyle}>
        {solidPrefix}
        {chunksRef.current.map((chunk) => {
          const s = Math.min(content.length, chunk.start)
          const e = Math.min(content.length, chunk.end)
          if (e <= s) return null
          const elapsed = Math.max(0, now - chunk.bornAt)
          const progress = Math.min(1, elapsed / STREAMING_CHUNK_FADE_DURATION_MS)
          const eased = 1 - Math.pow(1 - progress, 2.2)
          const alpha = Number((0.06 + 0.94 * eased).toFixed(3))
          return (
            <Text key={chunk.id} style={{ color: applyAlphaToColor(baseColor, alpha) }}>
              {content.slice(s, e)}
            </Text>
          )
        })}
      </Text>
    )
  },
  (prev, next) =>
    prev.content === next.content &&
    prev.fadeStartInNode === next.fadeStartInNode &&
    prev.baseColor === next.baseColor &&
    prev.baseTextStyle === next.baseTextStyle &&
    shallowEqualStyle(
      prev.inheritedStyles as Record<string, unknown>,
      next.inheritedStyles as Record<string, unknown>
    )
)
