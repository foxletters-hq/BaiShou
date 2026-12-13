/** 折叠态默认展示的最大行数（移动端 Text numberOfLines 及桌面端参考高度基准） */
export const USER_MESSAGE_COLLAPSED_LINES = 6

/** 超过该估算行数才触发折叠（避免 7-8 行短文本仅折叠 1-2 行带来噪音） */
export const USER_MESSAGE_COLLAPSE_THRESHOLD_LINES = 8

/** 桌面端折叠态容器最大高度（约 6 行正文） */
export const DESKTOP_USER_MESSAGE_COLLAPSED_MAX_HEIGHT_PX = 160

/** 桌面端实际 scrollHeight 超过该值时允许折叠（约 8.2 行） */
export const DESKTOP_USER_MESSAGE_COLLAPSE_TRIGGER_HEIGHT_PX = 216

const MOBILE_CHARS_PER_LINE = 18
const DESKTOP_CHARS_PER_LINE = 34

function charDisplayWidth(code: number): number {
  // 全角 / CJK / 标点符号按 1 个汉字宽度估算，ASCII 半角字符按 ~0.55 宽度估算
  if (code <= 0x00ff) return 0.55
  return 1
}

/**
 * 估算用户纯文本消息在指定单行等效汉字容量下占用的视觉行数。
 * 用于移动端无闪动首帧折叠判定，以及桌面端首次测量前的初始状态估算。
 */
export function estimateUserMessageVisualLines(
  text: string,
  charsPerLine = MOBILE_CHARS_PER_LINE
): number {
  if (!text) return 0
  const trimmedEnd = text.replace(/\s+$/, '')
  if (!trimmedEnd) return 0

  const safeCharsPerLine = Math.max(1, charsPerLine)
  const paragraphs = trimmedEnd.split(/\r?\n/)
  let totalLines = 0

  for (const paragraph of paragraphs) {
    if (paragraph.length === 0) {
      totalLines += 1
      continue
    }
    let width = 0
    for (let i = 0; i < paragraph.length; i++) {
      width += charDisplayWidth(paragraph.charCodeAt(i))
    }
    totalLines += Math.max(1, Math.ceil(width / safeCharsPerLine))
  }

  return totalLines
}

export function shouldCollapseUserMessage(
  text: string,
  platform: 'mobile' | 'desktop' = 'mobile'
): boolean {
  if (!text || !text.trim()) return false
  const charsPerLine = platform === 'desktop' ? DESKTOP_CHARS_PER_LINE : MOBILE_CHARS_PER_LINE
  return estimateUserMessageVisualLines(text, charsPerLine) > USER_MESSAGE_COLLAPSE_THRESHOLD_LINES
}
