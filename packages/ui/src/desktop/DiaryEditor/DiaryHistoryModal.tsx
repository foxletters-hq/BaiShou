import React, { useMemo } from 'react'
import { Clock, History, Loader2, RotateCcw, X } from 'lucide-react'
import { DIARY_HISTORY_MAX_SNAPSHOTS_OPTIONS } from '@baishou/shared'
import { Button } from '../Button/Button'
import { Modal } from '../Modal/Modal'
import { Select } from '../Select/Select'
import { DiaryHistoryPreviewPane } from './DiaryHistoryPreviewPane'
import { DiaryHistorySidebar } from './DiaryHistorySidebar'
import { useDiaryHistoryModalState } from './useDiaryHistoryModalState'
import type {
  DiaryEditorHistoryManagement,
  DiaryHistoryPreviewResult,
  DiaryHistoryVersionItem
} from './diary-history.types'
import styles from './DiaryHistoryModal.module.css'

export interface DiaryHistoryModalProps extends DiaryEditorHistoryManagement {
  isOpen: boolean
  selectedDate: Date
  currentContent: string
  onClose: () => void
  onLoadVersions: (date: Date) => Promise<DiaryHistoryVersionItem[]>
  onPreviewVersion: (
    version: DiaryHistoryVersionItem,
    date: Date
  ) => Promise<DiaryHistoryPreviewResult | null>
  onRestoreVersion: (
    version: DiaryHistoryVersionItem,
    preview: DiaryHistoryPreviewResult,
    date: Date
  ) => Promise<void>
  management?: DiaryEditorHistoryManagement
}

export const DiaryHistoryModal: React.FC<DiaryHistoryModalProps> = React.memo(
  function DiaryHistoryModal({
    isOpen,
    selectedDate,
    currentContent,
    onClose,
    onLoadVersions,
    onPreviewVersion,
    onRestoreVersion,
    management,
    onGetSettings: onGetSettingsProp,
    onUpdateMaxSnapshots: onUpdateMaxSnapshotsProp,
    onDeleteVersion: onDeleteVersionProp,
    onDeleteVersions: onDeleteVersionsProp
  }) {
    const onGetSettings = onGetSettingsProp ?? management?.onGetSettings
    const onUpdateMaxSnapshots = onUpdateMaxSnapshotsProp ?? management?.onUpdateMaxSnapshots
    const onDeleteVersion = onDeleteVersionProp ?? management?.onDeleteVersion
    const onDeleteVersions = onDeleteVersionsProp ?? management?.onDeleteVersions

    const vm = useDiaryHistoryModalState({
      isOpen,
      selectedDate,
      currentContent,
      onClose,
      onLoadVersions,
      onPreviewVersion,
      onRestoreVersion,
      onGetSettings,
      onUpdateMaxSnapshots,
      onDeleteVersion,
      onDeleteVersions
    })
    const { t } = vm
    const retentionOptions = useMemo(
      () =>
        DIARY_HISTORY_MAX_SNAPSHOTS_OPTIONS.map((opt) => ({
          value: String(opt),
          label: t('diary.history_retention_value', '保留 {{count}} 份', { count: opt })
        })),
      [t]
    )

    return (
      <>
        <Modal
          isOpen={isOpen}
          onClose={() => {
            if (!vm.isBusy) onClose()
          }}
          closeOnOverlayClick={!vm.isBusy && !vm.confirmingBatchDelete}
          animation="fade"
          className={styles.historyModal}
        >
          <header className={styles.modalHeader}>
            <div className={styles.headerTitleGroup}>
              <History size={18} aria-hidden />
              <span>{t('diary.history_modal_title', '历史版本')}</span>
              <span className={styles.headerDateChip}>{vm.dateLabel}</span>
            </div>
            <button
              type="button"
              className={styles.closeBtn}
              onClick={onClose}
              disabled={vm.isBusy}
              aria-label={t('common.close', '关闭')}
            >
              <X size={16} />
            </button>
          </header>

          {vm.isLoadingList ? (
            <div className={styles.stateBox} role="status">
              <Loader2 size={24} className={styles.spinner} aria-hidden />
              <div className={styles.stateDesc}>
                {t('diary.history_loading', '正在读取当前日记的历史版本…')}
              </div>
            </div>
          ) : vm.listError ? (
            <div className={styles.stateBox} role="alert">
              <div className={styles.stateTitle}>
                {t('diary.history_load_failed', '读取历史版本列表失败')}
              </div>
              <div className={styles.stateDesc}>{vm.listError}</div>
            </div>
          ) : vm.versions.length === 0 ? (
            <div className={styles.stateBox}>
              <Clock size={28} aria-hidden />
              <div className={styles.stateTitle}>
                {t('diary.history_empty_title', '暂无历史版本')}
              </div>
              <div className={styles.stateDesc}>
                {t(
                  'diary.history_empty_desc',
                  '保存并修改日记后，这里会自动展示当前日记的历史快照（含本地保存记录与已解锁的云端快照），随时可回看或一键恢复。'
                )}
              </div>
              {onUpdateMaxSnapshots ? (
                <div className={styles.retentionLabelWrap}>
                  <span className={styles.retentionLabelText}>
                    {t('diary.history_retention_label', '保留上限')}
                  </span>
                  <Select
                    size="small"
                    className={styles.retentionSelect}
                    aria-label={t('diary.history_retention_label', '保留上限')}
                    value={String(vm.maxSnapshots)}
                    options={retentionOptions}
                    disabled={vm.isUpdatingRetention}
                    onChange={(e) => void vm.handleChangeMaxSnapshots(Number(e.target.value))}
                  />
                </div>
              ) : null}
            </div>
          ) : (
            <>
              <div className={styles.workspace}>
                <DiaryHistorySidebar
                  versions={vm.versions}
                  selectedId={vm.selectedId}
                  previewCache={vm.previewCache}
                  maxSnapshots={vm.maxSnapshots}
                  isUpdatingRetention={vm.isUpdatingRetention}
                  disabled={vm.isBusy}
                  canBatchManage={vm.canBatchManage}
                  isBatchMode={vm.isBatchMode}
                  deletableCount={vm.deletableCount}
                  selectedBatchIds={vm.selectedBatchIds}
                  allDeletableSelected={vm.allDeletableSelected}
                  onSelectVersion={vm.handleSelectVersion}
                  onChangeMaxSnapshots={
                    onUpdateMaxSnapshots
                      ? (val) => void vm.handleChangeMaxSnapshots(val)
                      : undefined
                  }
                  onEnterBatchMode={vm.handleEnterBatchMode}
                  onExitBatchMode={vm.handleExitBatchMode}
                  onToggleBatchItem={vm.handleToggleBatchItem}
                  onToggleSelectAll={vm.handleToggleSelectAll}
                  onRequestBatchDelete={vm.handleRequestBatchDelete}
                />

                <DiaryHistoryPreviewPane
                  selectedVersion={vm.selectedVersion}
                  isProtectedVersion={vm.isSelectedProtected}
                  activePreview={vm.activePreview}
                  charDelta={vm.charDelta}
                  viewMode={vm.viewMode}
                  diffLines={vm.diffLines}
                  isLoadingPreview={vm.isLoadingPreview}
                  previewError={vm.previewError}
                  confirmingDelete={vm.confirmingDelete}
                  isDeleting={vm.isDeleting}
                  disabled={vm.isBusy}
                  onChangeViewMode={vm.setViewMode}
                  onRequestDelete={
                    onDeleteVersion
                      ? () => {
                          vm.setConfirmingDelete(true)
                          vm.setConfirmingBatchDelete(false)
                          vm.setConfirmingRestore(false)
                        }
                      : undefined
                  }
                  onCancelDelete={() => vm.setConfirmingDelete(false)}
                  onConfirmDelete={
                    onDeleteVersion ? () => void vm.handleConfirmDelete() : undefined
                  }
                />
              </div>

              <footer className={styles.footer}>
                {vm.confirmingRestore ? (
                  <>
                    <span className={styles.footerWarning}>
                      {t(
                        'diary.history_restore_confirm_hint',
                        '恢复后当前编辑器内容将替换为该版本并保存（恢复前会自动留存当前内容备份）'
                      )}
                    </span>
                    <div className={styles.footerActions}>
                      <Button
                        type="button"
                        variant="outlined"
                        size="small"
                        disabled={vm.isRestoring}
                        onClick={() => vm.setConfirmingRestore(false)}
                      >
                        {t('common.cancel', '取消')}
                      </Button>
                      <Button
                        type="button"
                        variant="outlined"
                        size="small"
                        className={styles.restoreBtnPrimary}
                        isLoading={vm.isRestoring}
                        onClick={() => void vm.handleConfirmRestore()}
                      >
                        {t('diary.history_confirm_restore_btn', '确认恢复')}
                      </Button>
                    </div>
                  </>
                ) : (
                  <>
                    <span className={styles.footerHint}>
                      {vm.isSelectedLatest
                        ? t('diary.history_footer_latest_hint', '当前已是最新保存版本，无需恢复')
                        : t(
                            'diary.history_footer_hint',
                            '只读预览历史快照，恢复前不会改动当前正在编辑的内容'
                          )}
                    </span>
                    {!vm.isSelectedLatest ? (
                      <div className={styles.footerActions}>
                        <Button
                          type="button"
                          variant="outlined"
                          size="small"
                          className={styles.restoreBtnPrimary}
                          disabled={!vm.activePreview || vm.isLoadingPreview || vm.isBusy}
                          onClick={() => {
                            vm.setConfirmingRestore(true)
                            vm.setConfirmingDelete(false)
                            vm.setConfirmingBatchDelete(false)
                          }}
                        >
                          <RotateCcw size={14} aria-hidden />
                          <span>{t('diary.history_restore_btn', '恢复此版本')}</span>
                        </Button>
                      </div>
                    ) : null}
                  </>
                )}
              </footer>
            </>
          )}
        </Modal>

        <Modal
          isOpen={isOpen && vm.confirmingBatchDelete}
          onClose={() => {
            if (!vm.isBatchDeleting) vm.setConfirmingBatchDelete(false)
          }}
          closeOnOverlayClick={!vm.isBatchDeleting}
          zIndex={1100}
          animation="fade"
          className={styles.confirmBatchDeleteModal}
          title={t('diary.history_batch_delete_confirm_title', '批量删除历史快照')}
        >
          <p className={styles.confirmBatchDeleteDesc}>
            {t(
              'diary.history_batch_delete_confirm_desc',
              '确定要删除选中的 {{count}} 份历史快照吗？当前最新状态与正在编辑的内容不会受影响，删除后不可恢复。',
              { count: vm.selectedBatchCount }
            )}
          </p>
          <div className={styles.confirmBatchDeleteFooter}>
            <Button
              type="button"
              variant="outlined"
              size="small"
              disabled={vm.isBatchDeleting}
              onClick={() => vm.setConfirmingBatchDelete(false)}
            >
              {t('common.cancel', '取消')}
            </Button>
            <Button
              type="button"
              variant="outlined"
              size="small"
              className={styles.confirmBatchDeleteDangerBtn}
              isLoading={vm.isBatchDeleting}
              onClick={() => void vm.handleConfirmBatchDelete()}
            >
              {t('diary.history_batch_delete_confirm_action', '确认删除')}
            </Button>
          </div>
        </Modal>
      </>
    )
  }
)
