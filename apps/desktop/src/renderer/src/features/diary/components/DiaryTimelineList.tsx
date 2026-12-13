import React from 'react'
import { useTranslation } from 'react-i18next'
import { Clock3, Edit3, Heart, Image, Paperclip, Trash2 } from 'lucide-react'
import { limitDiaryPreviewTags, resolveMoodId, resolveWeatherId } from '@baishou/shared'
import { MoodEmoji, PageSizeSelector, Pagination, WeatherEmoji } from '@baishou/ui'
import {
  formatDiaryCrossMonthLabel,
  getDiaryTagColorClass,
  getDiaryWeekdayLabel,
  type DiaryEntry
} from '../DiaryCard'
import { extractDiaryEntryMeta, formatDiaryLocalDateKey } from '../utils/diary-card-meta.util'
import type { DiaryCollectionViewProps } from './DiaryGrid'

interface DiaryTimelineRowProps {
  entry: DiaryEntry
  showYearMonth: boolean
  onOpen: () => void
  onEdit: () => void
  onDelete: () => void
  t: (key: string, fallback?: string) => string
}

function areDiaryTimelineRowPropsEqual(
  prev: DiaryTimelineRowProps,
  next: DiaryTimelineRowProps
): boolean {
  if (prev.t !== next.t || prev.showYearMonth !== next.showYearMonth) return false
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

const DiaryTimelineRow: React.FC<DiaryTimelineRowProps> = React.memo(
  ({ entry, showYearMonth, onOpen, onEdit, onDelete, t }) => {
    const callbacksRef = React.useRef({ onOpen, onEdit, onDelete })
    callbacksRef.current = { onOpen, onEdit, onDelete }
    const day = String(entry.date.getDate()).padStart(2, '0')
    const weekday = getDiaryWeekdayLabel(entry.date, t)
    const yearMonth = formatDiaryCrossMonthLabel(entry.date)
    const visibleTags = entry.tags.filter((tag) => tag.trim().length > 0)
    const { visibleTags: previewTags, overflowCount: tagOverflowCount } = limitDiaryPreviewTags(
      visibleTags,
      3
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
          3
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
    const summaryText =
      meta.plainTextSummary ||
      (meta.totalMediaCount > 0
        ? t('diary.media_only_summary', '包含图片或附件记录')
        : t('diary.no_content', '暂无内容'))

    const handleKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
      if (e.target !== e.currentTarget) return
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault()
        callbacksRef.current.onOpen()
      }
    }

    return (
      <div
        className="diary-timeline-row"
        role="button"
        tabIndex={0}
        onClick={() => callbacksRef.current.onOpen()}
        onKeyDown={handleKeyDown}
      >
        {/* 左侧：等宽日号 + 星期/跨月徽章 + 收藏星标 */}
        <div className="diary-timeline-left">
          <span className="diary-timeline-day">{day}</span>
          <div className="diary-timeline-weekday-stack">
            <span className="diary-timeline-weekday">{weekday}</span>
            {showYearMonth ? <span className="diary-timeline-yearmonth">{yearMonth}</span> : null}
          </div>
          <span className="diary-timeline-fav-slot">
            {entry.isFavorite ? (
              <Heart size={13} className="diary-card-fav-star" fill="currentColor" />
            ) : null}
          </span>
        </div>

        {/* 中部：天气心情 + 时间段摘要 + 单行正文 + 柔和标签 */}
        <div className="diary-timeline-middle">
          {hasWeather || hasMood ? (
            <span className="diary-timeline-mood-weather">
              {hasWeather ? <WeatherEmoji weather={entry.weather} size={14} /> : null}
              {hasMood ? <MoodEmoji mood={entry.mood} size={14} /> : null}
            </span>
          ) : null}

          {meta.visibleTimeSlots.length > 0 ? (
            <span className="diary-timeline-slots-pill">
              <Clock3 size={11} className="diary-card-timeslots-icon" />
              <span>
                {meta.visibleTimeSlots.join(' · ')}
                {meta.extraTimeSlotCount > 0 ? ` +${meta.extraTimeSlotCount}` : ''}
              </span>
            </span>
          ) : null}

          {entry.title ? (
            <span className="diary-timeline-title" title={entry.title}>
              <span className="diary-timeline-title-text">{entry.title}</span>
            </span>
          ) : null}

          <span
            className={`diary-timeline-summary${!meta.plainTextSummary ? ' diary-timeline-summary--empty' : ''}`}
          >
            {summaryText}
          </span>

          {previewTags.length > 0 ? (
            <span className="diary-timeline-tags">
              {previewTags.map((tag, idx) => (
                <span key={idx} className={`diary-card-tag ${getDiaryTagColorClass(tag)}`}>
                  #{tag}
                </span>
              ))}
              {tagOverflowCount > 0 ? (
                <span className="diary-card-tag diary-card-tag-overflow">+{tagOverflowCount}</span>
              ) : null}
            </span>
          ) : null}
        </div>

        {/* 右侧：图片/附件角标 + 等宽字数 + 悬停操作 */}
        <div className="diary-timeline-right">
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

          <span className="diary-timeline-word-count">{wordCountText}</span>

          <div className="diary-timeline-actions" onClick={(e) => e.stopPropagation()}>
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
        </div>
      </div>
    )
  },
  areDiaryTimelineRowPropsEqual
)

/** 紧凑时间轴列表视图：单屏高密度呈现 10～12 篇日记 */
export const DiaryTimelineList: React.FC<Omit<DiaryCollectionViewProps, 'attachmentBasePath'>> =
  React.memo(function DiaryTimelineList({
    scrollRef,
    entries,
    totalCount,
    currentPage,
    pageSize,
    selectedMonth,
    showYearMonth = false,
    loading,
    storageIndexing = false,
    onGoToEditor,
    onDeleteEntry,
    onPageChange,
    onPageSizeChange,
    onViewAll
  }) {
    const { t } = useTranslation()

    const showPagination = totalCount > pageSize
    const totalPages = Math.max(1, Math.ceil(totalCount / pageSize))
    const safeCurrentPage = Math.min(currentPage, totalPages)

    const paginationInfo = t('diary.pagination_info', '共 $total 条，第 $page / $pages 页')
      .replace('$total', String(totalCount))
      .replace('$page', String(safeCurrentPage))
      .replace('$pages', String(totalPages))

    const renderPaginationBar = () => (
      <>
        <div className="diary-pagination-info">{paginationInfo}</div>
        <div className="diary-pagination-controls">
          <PageSizeSelector
            value={pageSize}
            options={[20, 30, 50, 80, 100]}
            onChange={(size) => {
              onPageSizeChange(size)
              onPageChange(1)
            }}
            label={t('diary.per_page', '条/页')}
          />
          <Pagination
            current={safeCurrentPage}
            total={totalPages}
            onChange={onPageChange}
            siblingCount={1}
            showJumper={true}
            jumperPlaceholder={t('common.pagination_jump_placeholder', 'Go to')}
          />
        </div>
      </>
    )

    if (storageIndexing && totalCount === 0) {
      return (
        <div className="diary-empty-state" role="status" aria-live="polite">
          <div className="diary-indexing-shimmer">
            {t('storage.indexing_title', '正在恢复日记索引')}
          </div>
          <div className="diary-empty-text diary-indexing-desc">
            {t(
              'storage.indexing_desc',
              '数据没有丢失。白守已经连接到本地存储，正在扫描日记、会话和总结；数据较多时可能需要约一分钟。'
            )}
          </div>
        </div>
      )
    }

    if (loading && entries.length === 0) {
      return (
        <div className="diary-empty-state">
          <div className="diary-empty-text">{t('common.loading', '加载中...')}</div>
        </div>
      )
    }

    if (totalCount === 0) {
      return (
        <div className="diary-empty-state">
          <Edit3 size={46} className="diary-empty-icon" />
          <div className="diary-empty-text">
            {selectedMonth
              ? t('diary.no_diaries_month', '本月暂无日记')
              : t('diary.no_diaries', '暂无日记，开始记录吧')}
          </div>
          {selectedMonth && (
            <button type="button" className="diary-view-all-btn" onClick={onViewAll}>
              {t('common.view_all', '查看全部')}
            </button>
          )}
        </div>
      )
    }

    const translateFn = t as (key: string, fallback?: string) => string

    return (
      <div className="diary-timeline-scroll" ref={scrollRef}>
        {showPagination && <div className="diary-pagination-top">{renderPaginationBar()}</div>}

        <div className="diary-timeline-surface" role="list">
          {entries.map((entry) => {
            const dateKey = formatDiaryLocalDateKey(entry.date)
            return (
              <DiaryTimelineRow
                key={entry.id}
                entry={entry}
                showYearMonth={showYearMonth}
                onOpen={() => onGoToEditor(dateKey)}
                onEdit={() => onGoToEditor(dateKey)}
                onDelete={() => onDeleteEntry(entry.id)}
                t={translateFn}
              />
            )
          })}
        </div>

        {showPagination && <div className="diary-pagination">{renderPaginationBar()}</div>}
      </div>
    )
  })
