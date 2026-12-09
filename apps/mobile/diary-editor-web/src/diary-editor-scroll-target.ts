import { CARET_SCROLL_TOP_BUFFER_PX } from './diary-editor-state'

export interface CaretScrollTargetInput {
  pos: number
  caretTop: number
  caretBottom: number
  scrollTop: number
  clientHeight: number
  scrollHeight: number
  chromeBottom: number
  topBuffer?: number
}

export function clampTallBlockFallbackMetrics(
  top: number,
  bottom: number,
  fallbackLineHeight: number,
  pos: number,
  blockFrom: number,
  blockTo: number
): { top: number; bottom: number } {
  const lineHeight = Math.max(fallbackLineHeight, 18)
  const height = Math.max(bottom - top, lineHeight)
  if (height <= lineHeight * 1.5) {
    return { top, bottom: top + height }
  }
  if (pos <= blockFrom) {
    return { top, bottom: top + lineHeight }
  }
  if (blockTo > blockFrom && pos >= blockTo) {
    return { top: bottom - lineHeight, bottom }
  }
  return { top, bottom: top + height }
}

/**
 * 纯函数计算目标 scrollTop，保证任意光标高度与视口高度下均满足单步收敛（固定点），
 * 避免当目标块高于安全视口（大图/长块降级测量或超矮键盘视口）时在顶底之间反复跳动。
 */
export function calculateCaretScrollTarget(input: CaretScrollTargetInput): number | null {
  const {
    pos,
    caretTop,
    caretBottom,
    scrollTop,
    clientHeight,
    scrollHeight,
    chromeBottom,
    topBuffer = CARET_SCROLL_TOP_BUFFER_PX
  } = input

  const maxTop = Math.max(0, scrollHeight - clientHeight)
  const availableBottom = clientHeight - chromeBottom
  const safeHeight = availableBottom - topBuffer
  const caretHeight = Math.max(0, caretBottom - caretTop)

  let targetScrollTop: number | null = null
  if (safeHeight <= 0 || caretHeight > safeHeight) {
    const effectiveTopBuffer = Math.max(
      0,
      Math.min(topBuffer, Math.floor(Math.max(0, availableBottom) / 3))
    )
    const anchorMin = scrollTop + effectiveTopBuffer
    const anchorMax = scrollTop + Math.max(effectiveTopBuffer, availableBottom)
    if (caretTop < anchorMin) {
      if (pos <= 1 && scrollTop > topBuffer * 2) {
        return null
      }
      targetScrollTop = caretTop - effectiveTopBuffer
    } else if (caretTop > anchorMax) {
      targetScrollTop = caretTop - effectiveTopBuffer
    }
  } else {
    const visibleTop = scrollTop + topBuffer
    const visibleBottom = scrollTop + availableBottom
    if (caretBottom > visibleBottom) {
      targetScrollTop = caretBottom - availableBottom
    } else if (caretTop < visibleTop) {
      // 光标仍在文档开头 (pos≈0) 时不要强行滚回顶部，避免点击表后时页面上跳
      if (pos <= 1 && scrollTop > topBuffer * 2) {
        return null
      }
      targetScrollTop = caretTop - topBuffer
    }
  }

  if (targetScrollTop === null) {
    return null
  }

  const clamped = Math.max(0, Math.min(targetScrollTop, maxTop))
  if (Math.abs(clamped - scrollTop) < 2) {
    return null
  }
  return clamped
}
