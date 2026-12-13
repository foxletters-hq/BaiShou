import i18n from 'i18next'
import React from 'react'
import { Clock3, Edit3, Heart, Image, Paperclip, Trash2 } from 'lucide-react'
import { MarkdownRenderer, MoodEmoji, WeatherEmoji } from '@baishou/ui'
import {
  buildDiaryHeadingColorCssVars,
  DIARY_HEADING_LEVELS,
  useDiaryEditorHeadingColors,
  type DiaryHeadingColorsMap
} from '@baishou/ui/desktop/DiaryEditor/diary-editor-heading-colors'
import {
  limitDiaryPreviewTags,
  buildDiaryCardPreviewBlocks,
  resolveWeatherId,
  resolveMoodId
} from '@baishou/shared'
import {
  getDesktopVaultScopeKey,
  getDesktopVaultScopeRevision,
  subscribeDesktopVaultScope
} from '../../cache/desktop-vault-scope'
import { extractDiaryEntryMeta } from './utils/diary-card-meta.util'

/** 星期几名称 */
const WEEKDAY_NAMES_KEYS = [
  'diary.weekday_sun',
  'diary.weekday_mon',
  'diary.weekday_tue',
  'diary.weekday_wed',
  'diary.weekday_thu',
  'diary.weekday_fri',
  'diary.weekday_sat'
]
const WEEKDAY_NAMES_DEFAULT = [
  i18n.t('auto.apps.desktop.src.renderer.src.features.diary.DiaryCard.L21', '周日'),
  i18n.t('auto.apps.desktop.src.renderer.src.features.diary.DiaryCard.L21', '周一'),
  i18n.t('auto.apps.desktop.src.renderer.src.features.diary.DiaryCard.L21', '周二'),
  i18n.t('auto.apps.desktop.src.renderer.src.features.diary.DiaryCard.L21', '周三'),
  i18n.t('auto.apps.desktop.src.renderer.src.features.diary.DiaryCard.L21', '周四'),
  i18n.t('auto.apps.desktop.src.renderer.src.features.diary.DiaryCard.L21', '周五'),
  i18n.t('auto.apps.desktop.src.renderer.src.features.diary.DiaryCard.L21', '周六')
]

/** 标签颜色映射 */
const TAG_COLORS = ['tag-blue', 'tag-green', 'tag-orange', 'tag-purple'] as const

/** 根据标签文本计算柔和浅底色类名 */
export function getDiaryTagColorClass(tag: string): string {
  const sum = tag.split('').reduce((a, c) => a + c.charCodeAt(0), 0)
  return TAG_COLORS[sum % TAG_COLORS.length]
}

export function getDiaryWeekdayLabel(
  date: Date,
  t: (key: string, fallback?: string) => string
): string {
  const idx = date.getDay()
  return t(WEEKDAY_NAMES_KEYS[idx]!, WEEKDAY_NAMES_DEFAULT[idx]!)
}

export function formatDiaryCrossMonthLabel(date: Date): string {
  return `${date.getFullYear()} · ${String(date.getMonth() + 1).padStart(2, '0')}`
}

/** 日记条目数据 */
export interface DiaryEntry {
  id: number
  date: Date
  title?: string
  content: string
  tags: string[]
  preview: string
  weather?: string
  mood?: string
  location?: string
  isFavorite?: boolean
  hasMedia?: boolean
  mediaPaths?: string[]
}

/** DiaryCard 组件属性 */
interface DiaryCardProps {
  entry: DiaryEntry
  onClick: () => void
  onEdit: () => void
  onDelete: () => void
  t: (key: string, fallback?: string) => string
  basePath?: string
  /** 同步或附件落盘后递增，通知卡片内此前失败的图片原地重试加载 */
  imageRefreshRevision?: number
  /** 仅在跨月搜索或全部日记视图下展示年月胶囊，月度浏览下隐藏重复噪音 */
  showYearMonth?: boolean
  /** 日记标题自定义颜色映射（h1–h6 → #rrggbb） */
  headingColors?: DiaryHeadingColorsMap
}

const attachmentDirByDateStrCache = new Map<string, Promise<string | undefined>>()

function fetchAttachmentDirForDateStr(
  vaultScopeKey: string,
  dateStr: string
): Promise<string | undefined> {
  const cacheKey = `${vaultScopeKey}::${dateStr}`
  const cached = attachmentDirByDateStrCache.get(cacheKey)
  if (cached) return cached
  const getAttachmentDir = (window as any).api?.diary?.getAttachmentDir
  if (typeof getAttachmentDir !== 'function') {
    return Promise.resolve(undefined)
  }
  const promise = Promise.resolve(getAttachmentDir(dateStr))
    .then((res: any) => {
      const resolved = res?.success && res.path ? String(res.path) : undefined
      if (!resolved) {
        attachmentDirByDateStrCache.delete(cacheKey)
      }
      return resolved
    })
    .catch(() => {
      attachmentDirByDateStrCache.delete(cacheKey)
      return undefined
    })
  attachmentDirByDateStrCache.set(cacheKey, promise)
  return promise
}

function entryMayContainRelativeMedia(entry: DiaryEntry): boolean {
  return Boolean(entry.hasMedia || entry.preview.includes('![') || entry.preview.includes('<img'))
}

function areHeadingColorsEqual(
  prev?: DiaryHeadingColorsMap,
  next?: DiaryHeadingColorsMap
): boolean {
  if (prev === next) return true
  if (!prev || !next) {
    const defined = prev ?? next
    return !defined || DIARY_HEADING_LEVELS.every((level) => !defined[level])
  }
  return DIARY_HEADING_LEVELS.every((level) => prev[level] === next[level])
}

function areDiaryCardPropsEqual(prev: DiaryCardProps, next: DiaryCardProps): boolean {
  if (
    prev.basePath !== next.basePath ||
    prev.imageRefreshRevision !== next.imageRefreshRevision ||
    prev.t !== next.t ||
    prev.showYearMonth !== next.showYearMonth ||
    !areHeadingColorsEqual(prev.headingColors, next.headingColors)
  ) {
    return false
  }
  if (prev.entry === next.entry) return true
  const a = prev.entry
  const b = next.entry
  return (
    a.id === b.id &&
    a.date.getTime() === b.date.getTime() &&
    a.title === b.title &&
    a.content === b.content &&
    a.preview === b.preview &&
    a.weather === b.weather &&
    a.mood === b.mood &&
    a.location === b.location &&
    a.isFavorite === b.isFavorite &&
    a.hasMedia === b.hasMedia &&
    (a.mediaPaths?.length ?? 0) === (b.mediaPaths?.length ?? 0) &&
    a.tags.length === b.tags.length &&
    a.tags.every((tag, idx) => tag === b.tags[idx])
  )
}

/** 日记卡片组件 */
export const DiaryCard: React.FC<DiaryCardProps> = React.memo(
  ({
    entry,
    onClick,
    onEdit,
    onDelete,
    t,
    basePath: initialBasePath,
    imageRefreshRevision,
    showYearMonth = false,
    headingColors: headingColorsProp
  }) => {
    const vaultScopeToken = React.useSyncExternalStore(
      subscribeDesktopVaultScope,
      () => `${getDesktopVaultScopeKey()}::r${getDesktopVaultScopeRevision()}`
    )
    const storedHeadingColors = useDiaryEditorHeadingColors()
    const headingColorStyle = React.useMemo(
      () => buildDiaryHeadingColorCssVars(headingColorsProp ?? storedHeadingColors),
      [headingColorsProp, storedHeadingColors]
    )
    const [resolvedEntryBasePath, setResolvedEntryBasePath] = React.useState<string | undefined>(
      undefined
    )
    const callbacksRef = React.useRef({ onClick, onEdit, onDelete })
    callbacksRef.current = { onClick, onEdit, onDelete }

    const needsAttachmentDir = entryMayContainRelativeMedia(entry)
    const entryMonthDateKey = needsAttachmentDir
      ? `${entry.date.getFullYear()}-${String(entry.date.getMonth() + 1).padStart(2, '0')}-01`
      : ''

    React.useEffect(() => {
      if (!entryMonthDateKey) {
        setResolvedEntryBasePath(undefined)
        return undefined
      }
      let cancelled = false
      setResolvedEntryBasePath(undefined)
      void fetchAttachmentDirForDateStr(vaultScopeToken, entryMonthDateKey).then((path) => {
        if (!cancelled && path) {
          setResolvedEntryBasePath(path)
        }
      })
      return () => {
        cancelled = true
      }
    }, [entryMonthDateKey, vaultScopeToken])

    const basePath = resolvedEntryBasePath || initialBasePath

    const day = String(entry.date.getDate()).padStart(2, '0')
    const weekday = getDiaryWeekdayLabel(entry.date, t)
    const yearMonth = formatDiaryCrossMonthLabel(entry.date)
    const visibleTags = entry.tags.filter((tag) => tag.trim().length > 0)
    const { visibleTags: previewTags, overflowCount: tagOverflowCount } = limitDiaryPreviewTags(
      visibleTags,
      3
    )
    const previewBlocks = React.useMemo(
      () => buildDiaryCardPreviewBlocks(entry.preview),
      [entry.preview]
    )
    const meta = React.useMemo(
      () =>
        extractDiaryEntryMeta(
          {
            content: entry.content,
            preview: entry.preview,
            hasMedia: entry.hasMedia,
            mediaPaths: entry.mediaPaths
          },
          4
        ),
      [entry.content, entry.preview, entry.hasMedia, entry.mediaPaths]
    )

    const hasWeather = Boolean(resolveWeatherId(entry.weather))
    const hasMood = Boolean(resolveMoodId(entry.mood))
    const editLabel = t('common.edit', '编辑')
    const deleteLabel = t('common.delete', '删除')
    const wordCountText = t('diary.word_count_short', '$count 字').replace(
      '$count',
      meta.formattedWordCount
    )

    return (
      <div
        className="diary-card"
        style={headingColorStyle}
        onClick={() => callbacksRef.current.onClick()}
      >
        {/* 头部：等宽大日号 + 星期/天气心情/时间段摘要 + 右上角悬停操作与收藏 */}
        <div className="diary-card-header">
          <div className="diary-card-date-row">
            <span className="diary-card-day">{day}</span>
            <div className="diary-card-meta-stack">
              <div className="diary-card-weekday-row">
                <span className="diary-card-weekday">{weekday}</span>
                {showYearMonth ? <span className="diary-card-yearmonth">{yearMonth}</span> : null}
                {hasWeather || hasMood ? (
                  <span className="diary-card-mood-weather">
                    {hasWeather ? (
                      <span className="diary-card-icon-inline">
                        <WeatherEmoji weather={entry.weather} size={14} />
                      </span>
                    ) : null}
                    {hasMood ? (
                      <span className="diary-card-icon-inline">
                        <MoodEmoji mood={entry.mood} size={14} />
                      </span>
                    ) : null}
                  </span>
                ) : null}
              </div>
              {meta.visibleTimeSlots.length > 0 ? (
                <div className="diary-card-timeslots">
                  <Clock3 size={11} className="diary-card-timeslots-icon" />
                  <span>
                    {meta.visibleTimeSlots.join(' · ')}
                    {meta.extraTimeSlotCount > 0 ? (
                      <span className="diary-card-timeslots-more">{` +${meta.extraTimeSlotCount}`}</span>
                    ) : null}
                  </span>
                </div>
              ) : null}
            </div>
          </div>

          <div className="diary-card-header-right">
            <div className="diary-card-actions" onClick={(e) => e.stopPropagation()}>
              <button
                type="button"
                className="diary-card-action-btn edit-btn"
                title={editLabel}
                aria-label={editLabel}
                onClick={() => callbacksRef.current.onEdit()}
              >
                <Edit3 size={14} />
              </button>
              <button
                type="button"
                className="diary-card-action-btn delete-btn"
                title={deleteLabel}
                aria-label={deleteLabel}
                onClick={() => callbacksRef.current.onDelete()}
              >
                <Trash2 size={14} />
              </button>
            </div>
            {entry.isFavorite ? (
              <Heart size={16} className="diary-card-fav-star" fill="currentColor" />
            ) : null}
          </div>
        </div>

        {/* 可选标题（仅当用户填写或 AI 总结后展示，空标题保持零占位符） */}
        {entry.title ? (
          <div className="diary-card-title" title={entry.title}>
            <span className="diary-card-title-text">{entry.title}</span>
            <span className="diary-card-title-sep" aria-hidden="true">
              <i />
              <b />
              <i />
            </span>
          </div>
        ) : null}

        {/* 内容预览 */}
        <div className="diary-card-content">
          <div className="diary-card-content-text">
            {previewBlocks.map((block, index) =>
              block.kind === 'quote' ? (
                <div key={`quote-${index}`} className="diary-card-quote-line">
                  <MarkdownRenderer
                    content={block.text}
                    basePath={basePath}
                    imageRefreshRevision={imageRefreshRevision}
                    showCodeCopy={false}
                    enableImagePreview={false}
                  />
                </div>
              ) : (
                <MarkdownRenderer
                  key={`md-${index}`}
                  content={block.text}
                  basePath={basePath}
                  imageRefreshRevision={imageRefreshRevision}
                  showCodeCopy={false}
                  enableImagePreview={false}
                />
              )
            )}
          </div>
        </div>

        {/* 底栏：柔和浅底标签 + 永不裁切的图片/附件计数 + 净字数 */}
        <div className="diary-card-footer">
          {previewTags.length > 0 ? (
            <div className="diary-card-tags">
              {previewTags.map((tag, idx) => (
                <span key={idx} className={`diary-card-tag ${getDiaryTagColorClass(tag)}`}>
                  #{tag}
                </span>
              ))}
              {tagOverflowCount > 0 ? (
                <span className="diary-card-tag diary-card-tag-overflow">+{tagOverflowCount}</span>
              ) : null}
            </div>
          ) : (
            <span />
          )}

          <div className="diary-card-footer-meta">
            {meta.imageCount > 0 ? (
              <span className="diary-card-stat-pill" title={t('diary.image_count_tip', '图片数量')}>
                <Image size={12} />
                <span>{meta.imageCount}</span>
              </span>
            ) : null}
            {meta.attachmentCount > 0 ? (
              <span
                className="diary-card-stat-pill"
                title={t('diary.attachment_count_tip', '附件数量')}
              >
                <Paperclip size={12} />
                <span>{meta.attachmentCount}</span>
              </span>
            ) : null}
            <span className="diary-card-word-count">{wordCountText}</span>
          </div>
        </div>
      </div>
    )
  },
  areDiaryCardPropsEqual
)
