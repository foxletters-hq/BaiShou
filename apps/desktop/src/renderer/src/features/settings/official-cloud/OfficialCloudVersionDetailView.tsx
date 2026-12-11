import React from 'react'
import {
  ArrowLeft,
  Cloud,
  Folder,
  HardDrive,
  Loader2,
  ShieldAlert,
  ShieldCheck
} from 'lucide-react'
import { useTranslation } from 'react-i18next'
import type { VaultDiaryHistoryEntry } from '@baishou/shared'
import {
  Button,
  SegmentedControl,
  formatHistoryByteSize,
  formatHistoryTimestamp,
  hasDiaryHistoryLocalSource,
  resolveDiaryHistorySources,
  type DiaryHistoryDiffLine,
  type DiaryHistoryPreviewResult,
  type DiaryHistoryVersionItem
} from '@baishou/ui'
import type { TimeMachinePreviewMode } from './useOfficialCloudTimeMachine'
import styles from './OfficialCloudSync.module.css'
import tmStyles from './OfficialCloudVersionsModal.module.css'
import detailStyles from './OfficialCloudVersionDetail.module.css'

export interface OfficialCloudVersionDetailViewProps {
  entry: VaultDiaryHistoryEntry
  isDeletedEntry: boolean
  loading: boolean
  loadError: string | null
  versions: readonly DiaryHistoryVersionItem[]
  selectedId: string | null
  selectedVersion: DiaryHistoryVersionItem | null
  activePreview: DiaryHistoryPreviewResult | null
  loadingPreview: boolean
  previewError: string | null
  viewMode: TimeMachinePreviewMode
  currentDiskContent: string | null
  diffLines: readonly DiaryHistoryDiffLine[]
  timestampLabels: { today: string; yesterday: string }
  onBack: () => void
  onSelectVersion: (id: string) => void
  onChangeViewMode: (mode: TimeMachinePreviewMode) => void
}

export const OfficialCloudVersionDetailView: React.FC<OfficialCloudVersionDetailViewProps> = ({
  entry,
  isDeletedEntry,
  loading,
  loadError,
  versions,
  selectedId,
  selectedVersion,
  activePreview,
  loadingPreview,
  previewError,
  viewMode,
  currentDiskContent,
  diffLines,
  timestampLabels,
  onBack,
  onSelectVersion,
  onChangeViewMode
}) => {
  const { t } = useTranslation()

  const isDeletedWithoutSnapshots = isDeletedEntry && !loading && versions.length === 0
  const stateBadgeLabel = !isDeletedEntry
    ? t('official_cloud.versions_state_active', '正常存在')
    : isDeletedWithoutSnapshots
      ? t('official_cloud.versions_state_deleted_empty', '已删除 · 无留存快照')
      : t('official_cloud.versions_state_deleted_recoverable', '已删除 · 可找回')

  const stateBadgeClass = !isDeletedEntry
    ? detailStyles.stateBadgeActive
    : isDeletedWithoutSnapshots
      ? detailStyles.stateBadgeEmpty
      : detailStyles.stateBadgeDeleted

  return (
    <>
      <div className={detailStyles.detailHeaderBar}>
        <div className={detailStyles.detailHeaderLeft}>
          <Button type="button" variant="outlined" size="small" onClick={onBack}>
            <ArrowLeft size={14} aria-hidden />
            {t('official_cloud.versions_back_to_calendar', '返回日历')}
          </Button>
          <span className={detailStyles.detailEntryTitle}>{entry.displayName}</span>
          <span className={detailStyles.metaBadge}>
            <Folder size={12} aria-hidden />
            {entry.vaultName || t('official_cloud.versions_unknown_vault', '小窝')}
          </span>
          <span className={`${detailStyles.metaBadge} ${stateBadgeClass}`}>{stateBadgeLabel}</span>
        </div>

        <span className={tmStyles.sectionMeta}>
          {t('diary.history_count', '共 {{count}} 个', { count: versions.length })}
        </span>
      </div>

      {loadError ? (
        <div className={`${styles.alertBox} ${styles.alertBoxWarn}`} role="alert">
          <div className={styles.alertTextCol}>
            <div className={styles.alertTitle}>
              <ShieldAlert size={14} />
              {loadError}
            </div>
          </div>
        </div>
      ) : null}

      {loading ? (
        <div className={tmStyles.centerStateBox} role="status">
          <Loader2 size={22} className={tmStyles.spinIcon} aria-hidden />
          <div className={tmStyles.emptyDesc}>
            {t('diary.loading_history', '正在加载历史版本…')}
          </div>
        </div>
      ) : versions.length === 0 ? (
        <div className={tmStyles.centerStateBox}>
          <div className={tmStyles.emptyTitle}>
            {t('official_cloud.versions_empty_list', '该文件暂无历史版本记录')}
          </div>
          <div className={tmStyles.emptyDesc}>
            {t(
              'official_cloud.versions_detail_empty_hint',
              '该日记当前没有留存的云端或本机历史快照（可能尚未产生修改历史、已超期或因空间回收被清理，或已被手动清除）。'
            )}
          </div>
        </div>
      ) : (
        <>
          <div className={detailStyles.timelineStrip} role="listbox">
            {versions.map((item, idx) => {
              const selected = item.id === selectedId
              const sources = resolveDiaryHistorySources(item)
              const showCurrentBadge = (!isDeletedEntry && idx === 0) || Boolean(item.isCloudHead)
              return (
                <Button
                  key={item.id}
                  type="button"
                  variant="outlined"
                  size="small"
                  role="option"
                  aria-selected={selected}
                  className={`${detailStyles.versionChipBtn}${
                    selected ? ` ${detailStyles.versionChipBtnActive}` : ''
                  }`}
                  onClick={() => onSelectVersion(item.id)}
                >
                  <span className={detailStyles.versionChipTime}>
                    {formatHistoryTimestamp(item.createdAt, new Date(), timestampLabels)}
                  </span>
                  <span className={detailStyles.miniPillsRow}>
                    {showCurrentBadge ? (
                      <span className={`${detailStyles.miniPill} ${detailStyles.miniPillCloud}`}>
                        <ShieldCheck size={10} aria-hidden />
                        {t('diary.history_latest_badge', '当前最新版')}
                      </span>
                    ) : null}
                    {sources.includes('cloud') ? (
                      <span className={`${detailStyles.miniPill} ${detailStyles.miniPillCloud}`}>
                        <Cloud size={10} aria-hidden />
                        {t('diary.history_source_cloud', '白守云')}
                      </span>
                    ) : null}
                    {sources.includes('local') ? (
                      <span className={`${detailStyles.miniPill} ${detailStyles.miniPillLocal}`}>
                        <HardDrive size={10} aria-hidden />
                        {t('diary.history_source_local', '本机')}
                      </span>
                    ) : null}
                  </span>
                  <span className={detailStyles.versionChipMeta}>
                    {formatHistoryByteSize(item.sizeBytes)}
                    {item.summaryLabel ? ` · ${item.summaryLabel}` : ''}
                  </span>
                </Button>
              )
            })}
          </div>

          <div className={detailStyles.previewSection}>
            <div className={detailStyles.previewToolbar}>
              {currentDiskContent !== null ? (
                <SegmentedControl<TimeMachinePreviewMode>
                  size="small"
                  value={viewMode}
                  onChange={onChangeViewMode}
                  options={[
                    { value: 'preview', label: t('diary.history_tab_preview', '全文预览') },
                    { value: 'diff', label: t('diary.history_tab_diff', '差异对比') }
                  ]}
                />
              ) : (
                <span className={tmStyles.sectionTitle}>
                  {t('diary.history_tab_preview', '全文预览')}
                </span>
              )}

              {activePreview ? (
                <span className={tmStyles.sectionMeta}>
                  {t('diary.history_version_chars', '此版本 {{count}} 字', {
                    count: activePreview.charCount
                  })}
                </span>
              ) : null}
            </div>

            <div className={detailStyles.previewBox}>
              {loadingPreview ? (
                <div className={tmStyles.centerStateBox} role="status">
                  <Loader2 size={20} className={tmStyles.spinIcon} aria-hidden />
                  <div className={tmStyles.emptyDesc}>
                    {selectedVersion && !hasDiaryHistoryLocalSource(selectedVersion)
                      ? t('diary.decrypting_snapshot', '正在解密云端快照…')
                      : t('diary.loading_snapshot', '正在加载快照…')}
                  </div>
                </div>
              ) : previewError ? (
                <div className={`${styles.alertBox} ${styles.alertBoxWarn}`} role="alert">
                  <div className={styles.alertTextCol}>
                    <div className={styles.alertTitle}>
                      <ShieldAlert size={14} />
                      {previewError}
                    </div>
                  </div>
                </div>
              ) : !activePreview ? (
                <div className={tmStyles.emptyDesc}>
                  {t('diary.history_preview_header', '版本内容只读预览')}
                </div>
              ) : viewMode === 'preview' ? (
                <pre className={detailStyles.previewPre}>
                  {activePreview.editorContent ||
                    t('diary.history_empty_body', '（此版本内容为空）')}
                </pre>
              ) : (
                <div className={detailStyles.diffWrap}>
                  {diffLines.map((line, idx) => {
                    const isAdd = line.type === 'add'
                    const isRemove = line.type === 'remove'
                    return (
                      <div
                        key={`${idx}-${line.type}`}
                        className={`${detailStyles.diffRow}${
                          isAdd
                            ? ` ${detailStyles.diffRowAdd}`
                            : isRemove
                              ? ` ${detailStyles.diffRowRemove}`
                              : ''
                        }`}
                      >
                        {isAdd || isRemove ? (
                          <span
                            className={`${detailStyles.diffSign} ${
                              isAdd ? detailStyles.diffSignAdd : detailStyles.diffSignRemove
                            }`}
                          >
                            {isAdd ? '+' : '-'}
                          </span>
                        ) : null}
                        <span>{line.text || '\u00A0'}</span>
                      </div>
                    )
                  })}
                </div>
              )}
            </div>
          </div>
        </>
      )}
    </>
  )
}
