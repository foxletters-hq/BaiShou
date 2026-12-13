import React, { useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { Cloud, HardDrive, Lock, Trash2 } from 'lucide-react'
import { DIARY_HISTORY_MAX_SNAPSHOTS_OPTIONS } from '@baishou/shared'
import { Checkbox } from '../Checkbox/Checkbox'
import { Select } from '../Select/Select'
import {
  formatHistoryByteSize,
  formatHistoryTimestamp,
  isProtectedCloudHeadVersion,
  isProtectedHistoryVersion,
  resolveDiaryHistorySources,
  type DiaryHistoryPreviewResult,
  type DiaryHistoryVersionItem
} from './diary-history.types'
import styles from './DiaryHistorySidebar.module.css'

export interface DiaryHistorySidebarProps {
  versions: DiaryHistoryVersionItem[]
  selectedId: string | null
  previewCache: Record<string, DiaryHistoryPreviewResult>
  maxSnapshots: number
  isUpdatingRetention: boolean
  disabled: boolean
  canBatchManage: boolean
  isBatchMode: boolean
  deletableCount: number
  selectedBatchIds: ReadonlySet<string>
  allDeletableSelected: boolean
  onSelectVersion: (item: DiaryHistoryVersionItem) => void
  onChangeMaxSnapshots?: (nextMax: number) => void
  onEnterBatchMode: () => void
  onExitBatchMode: () => void
  onToggleBatchItem: (id: string) => void
  onToggleSelectAll: () => void
  onRequestBatchDelete: () => void
}

export const DiaryHistorySidebar: React.FC<DiaryHistorySidebarProps> = ({
  versions,
  selectedId,
  previewCache,
  maxSnapshots,
  isUpdatingRetention,
  disabled,
  canBatchManage,
  isBatchMode,
  deletableCount,
  selectedBatchIds,
  allDeletableSelected,
  onSelectVersion,
  onChangeMaxSnapshots,
  onEnterBatchMode,
  onExitBatchMode,
  onToggleBatchItem,
  onToggleSelectAll,
  onRequestBatchDelete
}) => {
  const { t } = useTranslation()
  const showControls = Boolean(isBatchMode || onChangeMaxSnapshots)
  const retentionOptions = useMemo(
    () =>
      DIARY_HISTORY_MAX_SNAPSHOTS_OPTIONS.map((opt) => ({
        value: String(opt),
        label: t('diary.history_retention_value', '保留 {{count}} 份', { count: opt })
      })),
    [t]
  )

  return (
    <aside className={styles.sidebarCard}>
      <div className={styles.sidebarHeader}>
        <div className={styles.sidebarHeaderTitle}>
          <span>{t('diary.history_timeline_label', '版本时间线')}</span>
          <span className={styles.sidebarCount}>
            {t('diary.history_count', '共 {{count}} 份', { count: versions.length })}
          </span>
        </div>
        {canBatchManage && !isBatchMode ? (
          <button
            type="button"
            className={styles.batchManageBtn}
            disabled={disabled || deletableCount === 0}
            onClick={onEnterBatchMode}
          >
            {t('diary.history_batch_manage', '批量管理')}
          </button>
        ) : null}
      </div>

      {showControls ? (
        <div className={styles.sidebarControlsBar}>
          {isBatchMode ? (
            <>
              <button
                type="button"
                className={styles.batchActionBtn}
                disabled={disabled || deletableCount === 0}
                onClick={onToggleSelectAll}
              >
                {allDeletableSelected
                  ? t('diary.history_batch_deselect_all', '取消全选')
                  : t('diary.history_batch_select_all', '全选')}
              </button>
              <div className={styles.batchControlsRight}>
                <button
                  type="button"
                  className={styles.batchDeleteDangerBtn}
                  disabled={disabled || selectedBatchIds.size === 0}
                  onClick={onRequestBatchDelete}
                >
                  <Trash2 size={12} aria-hidden />
                  <span>
                    {t('diary.history_batch_delete_selected', '删除 ({{count}})', {
                      count: selectedBatchIds.size
                    })}
                  </span>
                </button>
                <button
                  type="button"
                  className={styles.batchActionBtn}
                  disabled={disabled}
                  onClick={onExitBatchMode}
                >
                  {t('diary.history_batch_done', '完成')}
                </button>
              </div>
            </>
          ) : onChangeMaxSnapshots ? (
            <div className={styles.retentionLabelWrap}>
              <span className={styles.retentionLabelText}>
                {t('diary.history_retention_label', '保留上限')}
              </span>
              <Select
                size="small"
                className={styles.retentionSelect}
                aria-label={t('diary.history_retention_label', '保留上限')}
                value={String(maxSnapshots)}
                options={retentionOptions}
                disabled={disabled || isUpdatingRetention}
                onChange={(e) => onChangeMaxSnapshots(Number(e.target.value))}
              />
            </div>
          ) : null}
        </div>
      ) : null}

      <div className={styles.versionList} role="listbox">
        {versions.map((item, index) => {
          const isSelected = item.id === selectedId
          const resolvedChars = previewCache[item.id]?.charCount ?? item.charCount
          const sources = resolveDiaryHistorySources(item)
          const hasLocal = sources.includes('local')
          const hasCloud = sources.includes('cloud')
          const isLatest = index === 0 || Boolean(item.isLatest)
          const isCloudHead = isProtectedCloudHeadVersion(item)
          const isProtected = isProtectedHistoryVersion(item, index)
          const isBatchDeletable = isBatchMode && !isProtected
          const isChecked = isBatchDeletable && selectedBatchIds.has(item.id)
          const timeLabel = formatHistoryTimestamp(item.createdAt, new Date(), {
            today: t('diary.today', '今天'),
            yesterday: t('diary.yesterday', '昨天')
          })

          const bodyContent = (
            <div className={styles.versionItemBody}>
              <div className={styles.versionTopRow}>
                <span className={styles.versionTime}>{timeLabel}</span>
                <span className={styles.sourceBadgeGroup}>
                  {hasLocal ? (
                    <span className={`${styles.sourceBadge} ${styles.sourceBadgeLocal}`}>
                      <HardDrive size={11} aria-hidden />
                      {t('diary.history_source_local', '本地快照')}
                    </span>
                  ) : null}
                  {hasCloud ? (
                    <span className={`${styles.sourceBadge} ${styles.sourceBadgeCloud}`}>
                      <Cloud size={11} aria-hidden />
                      {t('diary.history_source_cloud', '云端快照')}
                    </span>
                  ) : null}
                </span>
              </div>
              <div className={styles.versionMetaRow}>
                {isLatest ? (
                  <span className={styles.cloudHeadTag}>
                    {t('diary.history_latest_badge', '当前最新版')}
                  </span>
                ) : isCloudHead ? (
                  <span className={styles.cloudHeadTag}>
                    {t('diary.history_cloud_head_badge', '当前云端最新版')}
                  </span>
                ) : null}
                {isBatchMode && isProtected ? (
                  <span className={styles.protectedHint}>
                    {t('diary.history_current_protected_hint', '当前状态不可删除')}
                  </span>
                ) : null}
                {typeof resolvedChars === 'number' ? (
                  <span>
                    {t('diary.word_count', '{{total}} 字', {
                      total: resolvedChars.toLocaleString()
                    })}
                  </span>
                ) : null}
                <span>{formatHistoryByteSize(item.sizeBytes)}</span>
                {item.summaryLabel ? <span>{item.summaryLabel}</span> : null}
              </div>
            </div>
          )

          if (isBatchDeletable) {
            return (
              <div
                key={item.id}
                role="option"
                tabIndex={0}
                aria-selected={isSelected}
                className={`${styles.versionItem}${isSelected ? ` ${styles.versionItemActive}` : ''}${
                  isChecked ? ` ${styles.versionItemChecked}` : ''
                }`}
                onClick={() => onToggleBatchItem(item.id)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault()
                    onToggleBatchItem(item.id)
                  }
                }}
              >
                <div className={styles.batchCheckboxWrap} onClick={(e) => e.stopPropagation()}>
                  <Checkbox
                    checked={isChecked}
                    disabled={disabled}
                    aria-label={timeLabel}
                    onChange={() => onToggleBatchItem(item.id)}
                  />
                </div>
                {bodyContent}
              </div>
            )
          }

          return (
            <button
              key={item.id}
              type="button"
              role="option"
              aria-selected={isSelected}
              className={`${styles.versionItem}${isSelected ? ` ${styles.versionItemActive}` : ''}${
                isBatchMode && isProtected ? ` ${styles.versionItemProtected}` : ''
              }`}
              onClick={() => onSelectVersion(item)}
            >
              {isBatchMode && isProtected ? (
                <span className={styles.protectedLockIcon} aria-hidden>
                  <Lock size={13} />
                </span>
              ) : null}
              {bodyContent}
            </button>
          )
        })}
      </div>
    </aside>
  )
}
