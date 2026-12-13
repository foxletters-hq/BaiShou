import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Loader2, RefreshCw, RotateCcw, ShieldAlert, Trash2 } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { collectAvailableHistoryMonths } from '@baishou/shared'
import { Button, HelpTooltip, Modal, useDialog, useToast } from '@baishou/ui'
import { OfficialCloudVersionsCalendarView } from './OfficialCloudVersionsCalendarView'
import { OfficialCloudVersionDetailView } from './OfficialCloudVersionDetailView'
import {
  useOfficialCloudTimeMachine,
  type TimeMachineFilterMode
} from './useOfficialCloudTimeMachine'
import modalStyles from './OfficialCloudModals.module.css'
import styles from './OfficialCloudSync.module.css'
import tmStyles from './OfficialCloudVersionsModal.module.css'

export interface OfficialCloudVersionsModalProps {
  isOpen: boolean
  canAccessVersions?: boolean
  onClose: () => void
  onVersionRestored?: () => void
}

function parseYearMonth(ym: string): { year: number; month: number } {
  const [yStr, mStr] = ym.split('-')
  const year = Number.parseInt(yStr ?? '', 10)
  const month = Number.parseInt(mStr ?? '', 10)
  if (Number.isFinite(year) && Number.isFinite(month) && month >= 1 && month <= 12) {
    return { year, month }
  }
  const now = new Date()
  return { year: now.getFullYear(), month: now.getMonth() + 1 }
}

export const OfficialCloudVersionsModal: React.FC<OfficialCloudVersionsModalProps> = ({
  isOpen,
  canAccessVersions = true,
  onClose,
  onVersionRestored
}) => {
  const { t } = useTranslation()
  const dialog = useDialog()
  const toast = useToast()

  const tm = useOfficialCloudTimeMachine({
    isOpen,
    canAccessVersions,
    t,
    toast,
    dialog,
    onVersionRestored
  })

  const now = new Date()
  const [selectedVaultKey, setSelectedVaultKey] = useState<string>('')
  const [filterMode, setFilterMode] = useState<TimeMachineFilterMode>('all')
  const [viewYear, setViewYear] = useState<number>(now.getFullYear())
  const [viewMonth, setViewMonth] = useState<number>(now.getMonth() + 1)
  const autoAlignedKeyRef = useRef<string>('')

  useEffect(() => {
    if (!isOpen) {
      autoAlignedKeyRef.current = ''
      setFilterMode('all')
    }
  }, [isOpen])

  useEffect(() => {
    if (tm.groups.length === 0) {
      setSelectedVaultKey('')
      return
    }
    if (!selectedVaultKey || !tm.groups.some((g) => g.vaultKey === selectedVaultKey)) {
      setSelectedVaultKey(tm.groups[0]!.vaultKey)
    }
  }, [selectedVaultKey, tm.groups])

  const activeGroup = useMemo(
    () => tm.groups.find((g) => g.vaultKey === selectedVaultKey) ?? tm.groups[0] ?? null,
    [selectedVaultKey, tm.groups]
  )

  const availableMonths = useMemo(
    () => (activeGroup ? collectAvailableHistoryMonths(activeGroup.entries) : []),
    [activeGroup]
  )

  useEffect(() => {
    if (availableMonths.length === 0) return
    const alignKey = `${activeGroup?.vaultKey ?? ''}::${availableMonths[0] ?? ''}`
    if (autoAlignedKeyRef.current === alignKey) return
    autoAlignedKeyRef.current = alignKey
    const latest = parseYearMonth(availableMonths[0]!)
    setViewYear(latest.year)
    setViewMonth(latest.month)
  }, [activeGroup?.vaultKey, availableMonths])

  useEffect(() => {
    if (!isOpen) return
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !e.defaultPrevented && !tm.isConfirming && tm.busyAction === null) {
        e.preventDefault()
        onClose()
      }
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [isOpen, onClose, tm.busyAction, tm.isConfirming])

  const handlePrevMonth = useCallback(() => {
    setViewMonth((prev) => {
      if (prev === 1) {
        setViewYear((y) => y - 1)
        return 12
      }
      return prev - 1
    })
  }, [])

  const handleNextMonth = useCallback(() => {
    setViewMonth((prev) => {
      if (prev === 12) {
        setViewYear((y) => y + 1)
        return 1
      }
      return prev + 1
    })
  }, [])

  const handleJumpToMonth = useCallback((ym: string) => {
    const parsed = parseYearMonth(ym)
    setViewYear(parsed.year)
    setViewMonth(parsed.month)
  }, [])

  const isRefreshing = tm.activeEntry ? tm.loadingDetail : tm.loadingIndex || tm.refreshingIndex

  const handleRefresh = () => {
    if (tm.activeEntry) {
      void tm.loadEntryVersions(tm.activeEntry)
    } else {
      void tm.loadHistoryIndex()
    }
  }

  const helpContent = t(
    'official_cloud.versions_help_content',
    '1. 双重守护来源：自动汇总「白守云加密快照」与「本机历史快照」，断网或仅本机编辑也能回退。\n2. 正常日记（蓝点）：当前仍在小窝中的日记。点击日历上的日期可查看历次修改记录、对比内容差异，并一键回退到旧版本（恢复前会自动备份当前内容）。\n3. 已删除（红点）：正文已被删除、但云端或本机仍留有历史快照的日记（相当于日记回收站）。切换到「已删除」可跨月份一眼找回整篇日记，或点击「彻底清除历史」永久销毁以释放空间。\n4. 留存规则：单篇日记默认保留最近 5 个版本（可在日记历史设置中调整）；云端快照保留 30 天，且每篇最新 1 份快照豁免超期自动清理。'
  )

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      closeOnOverlayClick={!tm.isConfirming && tm.busyAction === null}
      className={modalStyles.modalShell}
      title={
        <div className={modalStyles.modalTitleRow}>
          <div className={tmStyles.titleLeft}>
            <span>{t('official_cloud.versions_page_title', '历史版本时光机')}</span>
            <HelpTooltip
              aria-label={t('official_cloud.versions_help_label', '历史版本时光机说明')}
              content={<div className={tmStyles.helpTooltipBox}>{helpContent}</div>}
            />
          </div>
          <div className={tmStyles.titleRight}>
            <Button
              type="button"
              variant="outlined"
              size="small"
              className={tmStyles.refreshBtn}
              disabled={isRefreshing || tm.busyAction !== null}
              isLoading={isRefreshing}
              onClick={handleRefresh}
              aria-label={t('official_cloud.btn_refresh_overview', '刷新状态')}
            >
              {!isRefreshing ? <RefreshCw size={13} aria-hidden /> : null}
              {t('official_cloud.btn_refresh_overview', '刷新状态')}
            </Button>
          </div>
        </div>
      }
      animation="fade"
    >
      <div className={tmStyles.tmModalBody}>
        <div className={tmStyles.scrollArea}>
          {!canAccessVersions ? (
            <div className={`${styles.alertBox} ${styles.alertBoxWarn}`} role="status">
              <div className={styles.alertTextCol}>
                <div className={styles.metaText}>
                  {t(
                    'official_cloud.err_versions_subscription_locked',
                    '当前云同步会员未开通或已超过 30 天宽限期，暂无法查看云端历史版本；请先开通或续费会员。'
                  )}
                </div>
              </div>
            </div>
          ) : null}

          {!tm.activeEntry && tm.loadError ? (
            <div className={`${styles.alertBox} ${styles.alertBoxWarn}`} role="alert">
              <div className={styles.alertTextCol}>
                <div className={styles.alertTitle}>
                  <ShieldAlert size={14} />
                  {tm.loadError}
                </div>
              </div>
            </div>
          ) : null}

          {tm.activeEntry ? (
            <OfficialCloudVersionDetailView
              entry={tm.activeEntry}
              isDeletedEntry={tm.isDeletedEntry}
              loading={tm.loadingDetail}
              loadError={tm.detailError}
              versions={tm.versions}
              selectedId={tm.selectedId}
              selectedVersion={tm.selectedVersion}
              activePreview={tm.activePreview}
              loadingPreview={tm.loadingPreview}
              previewError={tm.previewError}
              viewMode={tm.viewMode}
              currentDiskContent={tm.currentDiskContent}
              diffLines={tm.diffLines}
              timestampLabels={tm.timestampLabels}
              onBack={tm.closeEntryDetail}
              onSelectVersion={tm.setSelectedId}
              onChangeViewMode={tm.setViewMode}
            />
          ) : tm.loadingIndex ? (
            <div className={tmStyles.centerStateBox} role="status">
              <Loader2 size={24} className={tmStyles.spinIcon} aria-hidden />
              <div className={tmStyles.emptyDesc}>
                {t('official_cloud.versions_loading_index', '正在整理各小窝的云端与本机历史版本…')}
              </div>
            </div>
          ) : !activeGroup ? (
            !tm.loadError ? (
              <div className={tmStyles.centerStateBox}>
                <div className={tmStyles.emptyTitle}>
                  {t('official_cloud.versions_no_candidates', '暂未检索到可回退的日记历史记录')}
                </div>
                <div className={tmStyles.emptyDesc}>
                  {t(
                    'official_cloud.versions_empty_index_desc',
                    '后续编辑、同步或删除日记后，会自动在此按小窝与日期归档历史快照，支持随时找回或彻底清除。'
                  )}
                </div>
              </div>
            ) : null
          ) : (
            <OfficialCloudVersionsCalendarView
              groups={tm.groups}
              activeGroup={activeGroup}
              filterMode={filterMode}
              viewYear={viewYear}
              viewMonth={viewMonth}
              availableMonths={availableMonths}
              onSelectVault={setSelectedVaultKey}
              onChangeFilterMode={setFilterMode}
              onPrevMonth={handlePrevMonth}
              onNextMonth={handleNextMonth}
              onJumpToMonth={handleJumpToMonth}
              onSelectEntry={tm.openEntryDetail}
            />
          )}
        </div>

        <div
          className={
            tm.activeEntry && tm.versions.length > 0
              ? `${modalStyles.modalFooter} ${tmStyles.footerDetailStack}`
              : modalStyles.modalFooter
          }
        >
          {tm.activeEntry && tm.versions.length > 0 ? (
            <>
              {!tm.isDeletedEntry && tm.isSelectedProtected ? (
                <div className={tmStyles.footerProtectedHint}>
                  {tm.hasPurgeableHistory
                    ? t(
                        'official_cloud.versions_latest_selected_protected_hint',
                        '当前选中的是正在使用的最新正文（受保护不可删除）；点选上方旧时间点快照可单独删除或恢复，也可点击「彻底清除历史」清空全部旧快照。'
                      )
                    : t(
                        'official_cloud.versions_latest_only_protected_hint',
                        '当前仅存正在使用的最新日记正文（受保护不可在此删除）；修改日记后产生的旧历史快照可在此回退或清理。'
                      )}
                </div>
              ) : null}

              <div className={tmStyles.footerActionsRow}>
                <div className={tmStyles.footerGroup}>
                  <Button
                    type="button"
                    variant="outlined"
                    size="small"
                    className={tmStyles.dangerBtn}
                    disabled={!tm.hasPurgeableHistory || tm.busyAction !== null}
                    isLoading={tm.busyAction === 'purge'}
                    onClick={() => void tm.handlePurgeAll()}
                  >
                    {tm.busyAction !== 'purge' ? <Trash2 size={13} aria-hidden /> : null}
                    {t('official_cloud.btn_purge_all_history', '彻底清除历史')}
                  </Button>
                  <Button
                    type="button"
                    variant="outlined"
                    size="small"
                    className={tmStyles.dangerBtn}
                    disabled={
                      !tm.selectedVersion || tm.isSelectedProtected || tm.busyAction !== null
                    }
                    isLoading={tm.busyAction === 'delete'}
                    onClick={() => void tm.handleDeleteSelected()}
                  >
                    {t('diary.history_delete_action', '删除此版本')}
                  </Button>
                </div>

                <div className={tmStyles.footerGroup}>
                  <Button
                    type="button"
                    variant="elevated"
                    size="small"
                    className={styles.primaryBtn}
                    disabled={!tm.canRestoreSelected || tm.busyAction !== null || tm.loadingPreview}
                    isLoading={tm.busyAction === 'restore'}
                    onClick={() => void tm.handleRestoreSelected()}
                  >
                    {tm.busyAction !== 'restore' ? <RotateCcw size={13} aria-hidden /> : null}
                    {t('official_cloud.btn_restore_version', '恢复此版本')}
                  </Button>
                  <Button
                    type="button"
                    variant="outlined"
                    size="small"
                    disabled={tm.busyAction !== null}
                    onClick={onClose}
                  >
                    {t('common.close', '关闭')}
                  </Button>
                </div>
              </div>
            </>
          ) : (
            <Button
              type="button"
              variant="outlined"
              size="small"
              disabled={tm.busyAction !== null}
              onClick={onClose}
            >
              {t('common.close', '关闭')}
            </Button>
          )}
        </div>
      </div>
    </Modal>
  )
}
