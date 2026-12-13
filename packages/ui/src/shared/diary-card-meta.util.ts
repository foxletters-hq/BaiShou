import { extractDiaryCleanProseAndSlots } from '@baishou/shared'

const IMAGE_EXT_RE = /\.(?:png|jpe?g|gif|webp|svg|bmp|avif|heic|heif|ico)(?:[?#].*)?$/i
const FENCED_CODE_RE = /```[\s\S]*?```/g
const MD_IMAGE_RE = /!\[[^\]]*\]\(([^)\n]+)\)/g
const HTML_IMG_RE = /<img\b[^>]*>/gi
const MD_LINK_GLOBAL_RE = /(!?)\[([^\]]*)\]\(([^)\n]+)\)/g

export interface DiaryCardMetaInput {
  content?: string | null
  preview?: string | null
  hasMedia?: boolean
  mediaPaths?: readonly string[] | null
}

export interface DiaryCardMetaSummary {
  timeSlots: string[]
  visibleTimeSlots: string[]
  extraTimeSlotCount: number
  wordCount: number
  formattedWordCount: string
  imageCount: number
  attachmentCount: number
  totalMediaCount: number
}

function isExternalWebUrl(url: string): boolean {
  const trimmed = url.trim()
  return /^(?:https?:|mailto:|tel:|#)/i.test(trimmed)
}

function countMediaFromTextAndPaths(
  bodyWithoutCode: string,
  mediaPaths: readonly string[] | null | undefined,
  hasMediaFlag: boolean
): { imageCount: number; attachmentCount: number } {
  let inlineImages = 0
  for (const _ of bodyWithoutCode.matchAll(MD_IMAGE_RE)) {
    inlineImages += 1
  }
  const htmlImgs = bodyWithoutCode.match(HTML_IMG_RE)
  if (htmlImgs) {
    inlineImages += htmlImgs.length
  }

  let inlineAttachments = 0
  for (const match of bodyWithoutCode.matchAll(MD_LINK_GLOBAL_RE)) {
    const bang = match[1]
    const rawTarget = (match[3] ?? '').trim()
    if (bang === '!' || !rawTarget || isExternalWebUrl(rawTarget)) continue
    if (IMAGE_EXT_RE.test(rawTarget)) {
      inlineImages += 1
    } else {
      inlineAttachments += 1
    }
  }

  let pathImages = 0
  let pathAttachments = 0
  if (Array.isArray(mediaPaths)) {
    for (const rawPath of mediaPaths) {
      const p = String(rawPath ?? '').trim()
      if (!p) continue
      if (IMAGE_EXT_RE.test(p)) pathImages += 1
      else pathAttachments += 1
    }
  }

  const imageCount = Math.max(inlineImages, pathImages)
  let attachmentCount = Math.max(inlineAttachments, pathAttachments)
  if (hasMediaFlag && imageCount === 0 && attachmentCount === 0) {
    attachmentCount = 1
  }

  return { imageCount, attachmentCount }
}

/**
 * 提取日记卡片速览元信息（跨桌面端与移动端共享纯逻辑）：
 * 1. 全天时间段摘要（如 09:20 · 14:35）
 * 2. 净字数统计（100% 复用 @baishou/shared 方案 A 唯一真源）
 * 3. 图片与附件数量统计
 */
export function extractDiaryCardMeta(
  input: DiaryCardMetaInput,
  maxVisibleSlots = 3
): DiaryCardMetaSummary {
  const rawSource =
    input.content && input.content.trim().length > 0 ? input.content : (input.preview ?? '')
  const { withoutFrontmatter, timeSlots, wordCount } = extractDiaryCleanProseAndSlots(rawSource)

  const bodyWithoutCode = withoutFrontmatter.replace(FENCED_CODE_RE, '')
  const { imageCount, attachmentCount } = countMediaFromTextAndPaths(
    bodyWithoutCode,
    input.mediaPaths,
    Boolean(input.hasMedia)
  )

  const safeLimit = Math.max(1, maxVisibleSlots)
  const visibleTimeSlots = timeSlots.slice(0, safeLimit)
  const extraTimeSlotCount = Math.max(0, timeSlots.length - visibleTimeSlots.length)

  return {
    timeSlots,
    visibleTimeSlots,
    extraTimeSlotCount,
    wordCount,
    formattedWordCount: wordCount.toLocaleString('en-US'),
    imageCount,
    attachmentCount,
    totalMediaCount: imageCount + attachmentCount
  }
}
