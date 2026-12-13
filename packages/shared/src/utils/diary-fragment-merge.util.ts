import { normalizeDiaryTitle } from '../types/diary.types'
import type { DiaryTemplateConfig } from '../types/settings.types'
import { resolveDiaryAppendBlock } from './diary-template.util'

const MARKDOWN_HEADING_LINE_RE = /^\s*#{1,6}\s+\S/m

function stripZeroWidthSpace(text: string): string {
  return text.replace(/\u200B/g, '')
}

function normalizeCompareText(text: string): string {
  return stripZeroWidthSpace(text).replace(/\r\n/g, '\n').trimEnd()
}

/**
 * 为「专注空白片段」准备合并入今日日记的正文：
 * - 若正文已包含任意 Markdown 标题/时间戳行（如默认的 `##### HH:mm`），原样保留，不重复套头；
 * - 若正文为无标题纯文本（如用户误删初始模板头或全选粘贴），按当前模板配置自动补齐标准时间戳头；
 * - 若清理零宽字符后完全空白，返回空串由调用方拦截空保存。
 */
export function prepareDiaryFocusFragmentBody(
  rawBody: string,
  templateConfig?: DiaryTemplateConfig | null,
  now: Date = new Date()
): string {
  const cleaned = stripZeroWidthSpace(rawBody || '').trimEnd()
  if (!/\S/.test(cleaned)) {
    return ''
  }
  if (MARKDOWN_HEADING_LINE_RE.test(cleaned)) {
    return cleaned
  }
  const heading = stripZeroWidthSpace(resolveDiaryAppendBlock(templateConfig, now)).trim()
  if (!heading) {
    return cleaned
  }
  return `${heading}\n\n${cleaned.trimStart()}`
}

export interface DiaryAppendExistingMetaLike {
  title?: string | null
  weather?: string | null
  mood?: string | null
  isFavorite?: boolean | null
  mediaPaths?: readonly string[] | null
}

/**
 * 在「新建 / 专注片段合并追加（saveId === null）」时保护目标日期已有日记的元数据：
 * - 空白编辑页未填标题时，保留原日记标题而非用空字符串覆盖；
 * - 空白编辑页未选天气/心情时，保留原日记天气/心情而非用空字符串覆盖；
 * - 空白编辑页未点收藏时，保留原日记已有的收藏标记；
 * - 已有日记的 `mediaPaths` 与本次新插图片去重合并，防止被空数组冲掉。
 */
export function resolveDiaryAppendSafeMetadata(params: {
  title?: string | null
  weather?: string | null
  mood?: string | null
  isFavorite?: boolean
  mediaPaths?: readonly string[]
  existing?: DiaryAppendExistingMetaLike | null
}): {
  title: string | undefined
  weather: string | undefined
  mood: string | undefined
  isFavorite: boolean
  mediaPaths: string[]
} {
  const nextTitle = normalizeDiaryTitle(params.title) ?? normalizeDiaryTitle(params.existing?.title)
  const nextWeather = params.weather?.trim() || params.existing?.weather?.trim() || undefined
  const nextMood = params.mood?.trim() || params.existing?.mood?.trim() || undefined
  const nextFavorite = Boolean(params.isFavorite) || Boolean(params.existing?.isFavorite)

  const mergedMedia: string[] = []
  const seenMedia = new Set<string>()
  for (const list of [params.existing?.mediaPaths, params.mediaPaths]) {
    if (!list) continue
    for (const item of list) {
      if (!item || seenMedia.has(item)) continue
      seenMedia.add(item)
      mergedMedia.push(item)
    }
  }

  return {
    title: nextTitle,
    weather: nextWeather,
    mood: nextMood,
    isFavorite: nextFavorite,
    mediaPaths: mergedMedia
  }
}

/**
 * 判断底层 `save()` 返回的落盘正文是否合入了额外内容（例如合并了当天既有前序记录）。
 * 当原地保存留在编辑器时，只要返回 true 就必须把编辑器正文与基线无损同步为磁盘合并后的完整全文，
 * 杜绝再次点击保存时拿单片段覆写整篇日记。
 */
export function didDiarySaveMergeExistingContent(
  submittedBody: string,
  savedContent: string | null | undefined
): boolean {
  if (typeof savedContent !== 'string') return false
  const normalizedSaved = normalizeCompareText(savedContent)
  if (!normalizedSaved) return false
  const normalizedSubmitted = normalizeCompareText(submittedBody)
  return normalizedSaved !== normalizedSubmitted
}
