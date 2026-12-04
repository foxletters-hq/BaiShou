import React from 'react'
import { useTranslation } from 'react-i18next'
import { Edit3 } from 'lucide-react'
import { DiaryCard } from '../DiaryCard'
import type { DiaryEntry } from '../DiaryCard'
import { formatDiaryLocalDateKey } from '../utils/diary-card-meta.util'
import { PageSizeSelector, Pagination } from '@baishou/ui'
import type { DiaryHeadingColorsMap } from '@baishou/ui/desktop/DiaryEditor/diary-editor-heading-colors'

export interface DiaryCollectionViewProps {
  scrollRef?: React.RefObject<HTMLDivElement | null>
  entries: DiaryEntry[]
  totalCount: number
  currentPage: number
  pageSize: number
  selectedMonth: Date | null
  showYearMonth?: boolean
  headingColors?: DiaryHeadingColorsMap
  loading: boolean
  storageIndexing?: boolean
  attachmentBasePath: string
  imageRefreshRevision?: number
  onGoToEditor: (dateStr: string) => void
  onDeleteEntry: (id: number) => void
  onPageChange: (page: number) => void
  onPageSizeChange: (size: number) => void
  onViewAll: () => void
}

/** 日记卡片网格视图，包含顶部/底部分页控制栏 */
export const DiaryGrid: React.FC<DiaryCollectionViewProps> = React.memo(function DiaryGrid({
  scrollRef,
  entries,
  totalCount,
  currentPage,
  pageSize,
  selectedMonth,
  showYearMonth = false,
  headingColors,
  loading,
  storageIndexing = false,
  attachmentBasePath,
  imageRefreshRevision,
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

  /** 分页控制栏（顶底复用，直接返回 JSX 节点而非内嵌组件定义，避免每次重渲染卸载重挂载） */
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

  return (
    <div className="diary-grid" ref={scrollRef}>
      {showPagination && <div className="diary-pagination-top">{renderPaginationBar()}</div>}

      <div className="diary-grid-inner">
        {entries.map((entry) => {
          const dateKey = formatDiaryLocalDateKey(entry.date)
          return (
            <div key={entry.id} className="diary-grid-cell">
              <DiaryCard
                entry={entry}
                showYearMonth={showYearMonth}
                headingColors={headingColors}
                onClick={() => onGoToEditor(dateKey)}
                onEdit={() => onGoToEditor(dateKey)}
                onDelete={() => onDeleteEntry(entry.id)}
                t={t as (key: string, fallback?: string) => string}
                basePath={attachmentBasePath}
                imageRefreshRevision={imageRefreshRevision}
              />
            </div>
          )
        })}
      </div>

      {showPagination && <div className="diary-pagination">{renderPaginationBar()}</div>}
    </div>
  )
})
