import type { MutableRefObject } from 'react'
import type { QueuedStreamStickerItem } from './useAgentStream-types'

/**
 * 移动端不计入普通工具执行时间线的静默贴纸工具名称集合。
 */
const SILENT_MOBILE_STICKER_TOOLS = new Set<string>(['emoji_send'])

/**
 * 判断当前流式工具调用是否为静默贴纸发送工具。
 */
export function isMobileSilentStickerTool(toolName: string): boolean {
  return SILENT_MOBILE_STICKER_TOOLS.has(toolName)
}

/**
 * 从静默贴纸工具参数载荷中提取待展示的贴纸条目。
 */
export function extractMobileSilentStickerItem(
  toolName: string,
  payload: unknown
): QueuedStreamStickerItem | null {
  if (!isMobileSilentStickerTool(toolName) || payload === null || payload === undefined) {
    return null
  }

  if (typeof payload === 'object') {
    const rawValue = (payload as Record<string, unknown>).emoji_id
    if (typeof rawValue === 'string' && rawValue.trim().length > 0) {
      return { emojiId: rawValue.trim() }
    }
    if (typeof rawValue === 'number' && Number.isFinite(rawValue)) {
      return { emojiId: String(rawValue) }
    }
    return null
  }

  if (typeof payload === 'string') {
    const trimmed = payload.trim()
    if (!trimmed) return null
    if (trimmed.startsWith('{')) {
      try {
        const parsed = JSON.parse(trimmed) as unknown
        return extractMobileSilentStickerItem(toolName, parsed)
      } catch {
        return null
      }
    }
    return { emojiId: trimmed }
  }

  return null
}

/**
 * 统一清理流式交接桥与停留缓冲相关的所有定时器引用。
 */
export function clearMobileStreamBridgeTimers(timers: {
  streamBridgeReleaseTimerRef: MutableRefObject<ReturnType<typeof setTimeout> | null>
  streamPresentationLingerTimerRef: MutableRefObject<ReturnType<typeof setTimeout> | null>
  streamBufferHoldTimerRef: MutableRefObject<ReturnType<typeof setTimeout> | null>
}): void {
  if (timers.streamBridgeReleaseTimerRef.current) {
    clearTimeout(timers.streamBridgeReleaseTimerRef.current)
    timers.streamBridgeReleaseTimerRef.current = null
  }
  if (timers.streamPresentationLingerTimerRef.current) {
    clearTimeout(timers.streamPresentationLingerTimerRef.current)
    timers.streamPresentationLingerTimerRef.current = null
  }
  if (timers.streamBufferHoldTimerRef.current) {
    clearTimeout(timers.streamBufferHoldTimerRef.current)
    timers.streamBufferHoldTimerRef.current = null
  }
}
