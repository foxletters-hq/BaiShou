import React, { useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { Loader2, Trash2 } from 'lucide-react'
import { SegmentedControl } from '../shared/SegmentedControl'
import {
  hasDiaryHistoryCloudSource,
  hasDiaryHistoryLocalSource,
  isProtectedHistoryVersion,
  type DiaryHistoryDiffLine,
  type DiaryHistoryPreviewResult,
  type DiaryHistoryVersionItem
} from './diary-history.types'
import modalStyles from './DiaryHistoryModal.module.css'
import paneStyles from './DiaryHistoryPreviewPane.module.css'

export type PreviewViewMode = 'preview' | 'diff'

export interface DiaryHistoryPreviewPaneProps {
  selectedVersion: DiaryHistoryVersionItem | null
  isProtectedVersion?: boolean
  activePreview: DiaryHistoryPreviewResult | null
  charDelta: number
  viewMode: PreviewViewMode
  diffLines: DiaryHistoryDiffLine[]
  isLoadingPreview: boolean
  previewError: string | null
  confirmingDelete: boolean
  isDeleting: boolean
  disabled: boolean
  onChangeViewMode: (mode: PreviewViewMode) => void
  onRequestDelete?: () => void
  onCancelDelete: () => void
  onConfirmDelete?: () => void
}

export const DiaryHistoryPreviewPane: React.FC<DiaryHistoryPreviewPaneProps> = ({
  selectedVersion,
  isProtectedVersion,
  activePreview,
  charDelta,
  viewMode,
  diffLines,
  isLoadingPreview,
  previewError,
  confirmingDelete,
  isDeleting,
  disabled,
  onChangeViewMode,
  onRequestDelete,
  onCancelDelete,
  onConfirmDelete
}) => {
  const { t } = useTranslation()
  const isProtected = isProtectedVersion ?? isProtectedHistoryVersion(selectedVersion)
  const canShowDelete = Boolean(
    selectedVersion && !isProtected && onConfirmDelete && onRequestDelete
  )
  const isDecryptingCloudOnly =
    selectedVersion !== null &&
    !hasDiaryHistoryLocalSource(selectedVersion) &&
    hasDiaryHistoryCloudSource(selectedVersion)

  const viewOptions = useMemo(
    () => [
      { value: 'preview' as const, label: t('diary.history_tab_preview', '全文预览') },
      { value: 'diff' as const, label: t('diary.history_tab_diff', '差异对比') }
    ],
    [t]
  )

  return (
    <section className={paneStyles.previewCard}>
      <div className={paneStyles.previewToolbar}>
        <div className={paneStyles.previewMeta}>
          {activePreview ? (
            <>
              <span>
                {t('diary.history_version_chars', '此版本 {{count}} 字', {
                  count: activePreview.charCount
                })}
              </span>
              {charDelta !== 0 ? (
                <span
                  className={charDelta > 0 ? paneStyles.deltaPositive : paneStyles.deltaNegative}
                >
                  {charDelta > 0
                    ? t('diary.history_delta_more', '较当前 +{{count}} 字', {
                        count: charDelta
                      })
                    : t('diary.history_delta_less', '较当前 {{count}} 字', {
                        count: charDelta
                      })}
                </span>
              ) : (
                <span>{t('diary.history_same_length', '字数与当前一致')}</span>
              )}
            </>
          ) : (
            <span>{t('diary.history_preview_header', '版本内容只读预览')}</span>
          )}
        </div>

        <div className={paneStyles.previewToolbarActions}>
          {canShowDelete ? (
            confirmingDelete ? (
              <div className={modalStyles.inlineConfirmGroup}>
                <button
                  type="button"
                  className={modalStyles.inlineCancelBtn}
                  disabled={disabled || isDeleting}
                  onClick={onCancelDelete}
                >
                  {t('common.cancel', '取消')}
                </button>
                <button
                  type="button"
                  className={modalStyles.inlineDangerConfirmBtn}
                  disabled={disabled || isDeleting}
                  onClick={onConfirmDelete}
                >
                  <Trash2 size={13} aria-hidden />
                  <span>
                    {isDeleting
                      ? t('diary.history_deleting', '删除中...')
                      : t('diary.history_delete_confirm', '确认删除')}
                  </span>
                </button>
              </div>
            ) : (
              <button
                type="button"
                className={modalStyles.deleteVersionBtn}
                disabled={disabled || isDeleting}
                onClick={onRequestDelete}
              >
                <Trash2 size={13} aria-hidden />
                <span>{t('diary.history_delete_action', '删除此版本')}</span>
              </button>
            )
          ) : null}

          <SegmentedControl
            value={viewMode}
            options={viewOptions}
            onChange={onChangeViewMode}
            aria-label={t('diary.history_view_mode', '预览模式')}
          />
        </div>
      </div>

      <div className={paneStyles.previewScroll}>
        {isLoadingPreview ? (
          <div className={modalStyles.stateBox} role="status">
            <Loader2 size={22} className={modalStyles.spinner} aria-hidden />
            <div className={modalStyles.stateDesc}>
              {isDecryptingCloudOnly
                ? t('diary.history_decrypting', '正在下载并端到端解密云端快照…')
                : t('diary.history_loading_preview', '正在加载快照内容…')}
            </div>
          </div>
        ) : previewError ? (
          <div className={modalStyles.stateBox} role="alert">
            <div className={modalStyles.stateDesc}>{previewError}</div>
          </div>
        ) : activePreview ? (
          viewMode === 'diff' ? (
            <div className={paneStyles.diffContainer}>
              <div className={paneStyles.diffLegend}>
                <span>{t('diary.history_diff_remove_hint', '- 当前编辑器内容')}</span>
                <span>{t('diary.history_diff_add_hint', '+ 所选历史版本内容')}</span>
              </div>
              {diffLines.map((line, idx) => {
                const isChanged = line.type === 'add' || line.type === 'remove'
                return (
                  <div
                    key={`${idx}-${line.type}`}
                    className={`${isChanged ? paneStyles.diffLine : paneStyles.diffLineSame}${
                      line.type === 'add'
                        ? ` ${paneStyles.diffLineAdd}`
                        : line.type === 'remove'
                          ? ` ${paneStyles.diffLineRemove}`
                          : ''
                    }`}
                  >
                    {isChanged ? (
                      <span className={paneStyles.diffSign}>{line.type === 'add' ? '+' : '-'}</span>
                    ) : null}
                    <span>{line.text || '\u00A0'}</span>
                  </div>
                )
              })}
            </div>
          ) : (
            <pre className={paneStyles.previewText}>
              {activePreview.editorContent || t('diary.history_empty_body', '（此版本内容为空）')}
            </pre>
          )
        ) : null}
      </div>
    </section>
  )
}
