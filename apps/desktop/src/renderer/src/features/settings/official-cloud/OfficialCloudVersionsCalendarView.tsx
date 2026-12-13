import React, { useMemo } from 'react'
import { Calendar, ChevronLeft, ChevronRight, Cloud, HardDrive, Trash2 } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import {
  buildHistoryMonthCalendarCells,
  isRealLocalCalendarDate,
  type VaultDiaryHistoryEntry,
  type VaultDiaryHistoryGroup
} from '@baishou/shared'
import { Button, SegmentedControl } from '@baishou/ui'
import { formatCloudDate } from './official-cloud-format.util'
import { OfficialCloudVaultPicker } from './OfficialCloudVaultPicker'
import type { TimeMachineFilterMode } from './useOfficialCloudTimeMachine'
import modalStyles from './OfficialCloudModals.module.css'
import tmStyles from './OfficialCloudVersionsModal.module.css'

export interface OfficialCloudVersionsCalendarViewProps {
  groups: readonly VaultDiaryHistoryGroup[]
  activeGroup: VaultDiaryHistoryGroup
  filterMode: TimeMachineFilterMode
  viewYear: number
  viewMonth: number
  availableMonths: readonly string[]
  onSelectVault: (vaultKey: string) => void
  onChangeFilterMode: (mode: TimeMachineFilterMode) => void
  onPrevMonth: () => void
  onNextMonth: () => void
  onJumpToMonth: (yearMonth: string) => void
  onSelectEntry: (entry: VaultDiaryHistoryEntry) => void
}

const WEEKDAY_HEADER_FALLBACK = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const

function formatEntryDateWithWeekday(
  dateKey: string | null,
  fallbackName: string,
  isoWeekdays: readonly string[]
): string {
  if (!dateKey || !isRealLocalCalendarDate(dateKey)) return fallbackName
  const [y, m, d] = dateKey.split('-').map((n) => Number.parseInt(n, 10))
  if (!y || !m || !d) return dateKey
  const jsDay = new Date(y, m - 1, d).getDay()
  const isoDay = jsDay === 0 ? 7 : jsDay
  const label = isoWeekdays[isoDay] ?? ''
  return label ? `${dateKey} · ${label}` : dateKey
}

export const OfficialCloudVersionsCalendarView: React.FC<
  OfficialCloudVersionsCalendarViewProps
> = ({
  groups,
  activeGroup,
  filterMode,
  viewYear,
  viewMonth,
  availableMonths,
  onSelectVault,
  onChangeFilterMode,
  onPrevMonth,
  onNextMonth,
  onJumpToMonth,
  onSelectEntry
}) => {
  const { t } = useTranslation()

  const { calendarWeekLabels, isoWeekdays } = useMemo(() => {
    const raw = t('common.weekdays', { returnObjects: true })
    if (Array.isArray(raw) && raw.length >= 8 && raw.every((x) => typeof x === 'string')) {
      const list = raw as string[]
      return {
        calendarWeekLabels: [list[7]!, list[1]!, list[2]!, list[3]!, list[4]!, list[5]!, list[6]!],
        isoWeekdays: list
      }
    }
    return {
      calendarWeekLabels: [...WEEKDAY_HEADER_FALLBACK],
      isoWeekdays: ['', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']
    }
  }, [t])

  const calendarCells = useMemo(
    () => buildHistoryMonthCalendarCells(viewYear, viewMonth, activeGroup.entries),
    [activeGroup.entries, viewMonth, viewYear]
  )

  const deletedEntries = useMemo(
    () => activeGroup.entries.filter((entry) => entry.isDeleted),
    [activeGroup.entries]
  )

  const currentYm = `${viewYear}-${String(viewMonth).padStart(2, '0')}`
  const monthHasEntries = useMemo(
    () => calendarCells.some((cell) => cell.entry !== null),
    [calendarCells]
  )
  const latestAvailableMonth = availableMonths[0] ?? null

  const renderEntryRow = (entry: VaultDiaryHistoryEntry) => (
    <Button
      key={entry.id}
      type="button"
      variant="outlined"
      size="small"
      className={`${tmStyles.entryRowBtn}${entry.isDeleted ? ` ${tmStyles.entryRowDeleted}` : ''}`}
      onClick={() => onSelectEntry(entry)}
    >
      <span className={tmStyles.entryRowMain}>
        <span className={tmStyles.entryTitleLine}>
          <span className={tmStyles.entryTitleText}>
            {formatEntryDateWithWeekday(entry.dateKey, entry.displayName, isoWeekdays)}
          </span>
          {entry.isDeleted ? (
            <span className={tmStyles.deletedBadge}>
              <Trash2 size={11} aria-hidden />
              {t('official_cloud.versions_tag_deleted', '已删除')}
            </span>
          ) : null}
        </span>
        <span className={tmStyles.entryMetaLine}>
          {entry.hasCloud ? (
            <span className={`${tmStyles.sourceTagInline} ${tmStyles.sourceTagCloud}`}>
              <Cloud size={11} aria-hidden />
              {t('diary.history_source_cloud', '白守云')}
            </span>
          ) : null}
          {entry.hasLocal ? (
            <span className={`${tmStyles.sourceTagInline} ${tmStyles.sourceTagLocal}`}>
              <HardDrive size={11} aria-hidden />
              {t('diary.history_source_local', '本机')}
            </span>
          ) : null}
          {entry.lastModified ? <span>{formatCloudDate(entry.lastModified, t)}</span> : null}
        </span>
      </span>
      <ChevronRight size={15} className={tmStyles.chevronMuted} aria-hidden />
    </Button>
  )

  return (
    <>
      <div className={tmStyles.topFilterBlock}>
        <OfficialCloudVaultPicker
          groups={groups}
          activeGroup={activeGroup}
          onSelectVault={onSelectVault}
        />

        <SegmentedControl<TimeMachineFilterMode>
          value={filterMode}
          onChange={onChangeFilterMode}
          size="small"
          stretch
          className={modalStyles.modalSegmented}
          options={[
            {
              value: 'all',
              label: t('official_cloud.versions_filter_all', '全部日记 ({{count}})', {
                count: activeGroup.totalCount
              })
            },
            {
              value: 'deleted',
              label: t('official_cloud.versions_filter_deleted', '已删除 ({{count}})', {
                count: activeGroup.deletedCount
              })
            }
          ]}
        />
      </div>

      {filterMode === 'all' ? (
        <div className={tmStyles.calendarPanel}>
          <div className={tmStyles.calendarHeader}>
            <Button
              type="button"
              variant="outlined"
              size="small"
              className={tmStyles.monthNavBtn}
              aria-label={t('official_cloud.versions_prev_month', '上一个月')}
              onClick={onPrevMonth}
            >
              <ChevronLeft size={15} aria-hidden />
            </Button>

            <div className={tmStyles.monthTitleWrap}>
              <Calendar size={15} className={tmStyles.monthTitleIcon} aria-hidden />
              <span>
                {t('official_cloud.versions_calendar_month_title', '{{year}} 年 {{month}} 月', {
                  year: viewYear,
                  month: viewMonth
                })}
              </span>
            </div>

            <Button
              type="button"
              variant="outlined"
              size="small"
              className={tmStyles.monthNavBtn}
              aria-label={t('official_cloud.versions_next_month', '下一个月')}
              onClick={onNextMonth}
            >
              <ChevronRight size={15} aria-hidden />
            </Button>
          </div>

          <div className={tmStyles.weekHeaderGrid}>
            {calendarWeekLabels.map((label, idx) => (
              <span key={idx} className={tmStyles.weekLabel}>
                {label}
              </span>
            ))}
          </div>

          <div className={tmStyles.daysGrid}>
            {calendarCells.map((cell) => {
              if (cell.dayNumber === null) {
                return <div key={cell.key} className={tmStyles.dayEmptySlot} aria-hidden />
              }
              const entry = cell.entry
              if (!entry) {
                return (
                  <div key={cell.key} className={tmStyles.dayStaticCell}>
                    <span>{cell.dayNumber}</span>
                    <span className={tmStyles.dayDot} aria-hidden />
                  </div>
                )
              }
              const isDeleted = entry.isDeleted
              return (
                <Button
                  key={cell.key}
                  type="button"
                  variant="outlined"
                  size="small"
                  aria-label={cell.dateKey ?? String(cell.dayNumber)}
                  className={`${tmStyles.dayRecordBtn} ${
                    isDeleted ? tmStyles.dayRecordDeleted : tmStyles.dayRecordActive
                  }`}
                  onClick={() => onSelectEntry(entry)}
                >
                  <span>{cell.dayNumber}</span>
                  <span
                    className={`${tmStyles.dayDot} ${
                      isDeleted ? tmStyles.dayDotDeleted : tmStyles.dayDotActive
                    }`}
                    aria-hidden
                  />
                </Button>
              )
            })}
          </div>

          <div className={tmStyles.calendarFooter}>
            <div className={tmStyles.legendGroup}>
              <span className={tmStyles.legendItem}>
                <span className={`${tmStyles.legendDot} ${tmStyles.dayDotActive}`} aria-hidden />
                {t('official_cloud.versions_legend_active', '正常日记')}
              </span>
              <span className={tmStyles.legendItem}>
                <span className={`${tmStyles.legendDot} ${tmStyles.dayDotDeleted}`} aria-hidden />
                {t('official_cloud.versions_legend_deleted', '已删除（可找回）')}
              </span>
            </div>

            {!monthHasEntries && latestAvailableMonth && latestAvailableMonth !== currentYm ? (
              <Button
                type="button"
                variant="outlined"
                size="small"
                onClick={() => onJumpToMonth(latestAvailableMonth)}
              >
                {t('official_cloud.versions_jump_latest_month', '跳至 {{ym}}', {
                  ym: latestAvailableMonth
                })}
              </Button>
            ) : null}
          </div>
        </div>
      ) : (
        <div className={tmStyles.entryListSection}>
          <div className={tmStyles.sectionHeaderRow}>
            <span className={tmStyles.sectionTitle}>
              {t('official_cloud.versions_deleted_list_title', '已删除日记（可找回 / 彻底清除）')}
            </span>
            <span className={tmStyles.sectionMeta}>
              {t('official_cloud.versions_entry_count', '{{count}} 篇', {
                count: deletedEntries.length
              })}
            </span>
          </div>

          {deletedEntries.length === 0 ? (
            <div className={tmStyles.centerStateBox}>
              <div className={tmStyles.emptyDesc}>
                {t(
                  'official_cloud.versions_no_deleted_in_vault',
                  '该小窝下暂无已删除日记的历史版本'
                )}
              </div>
            </div>
          ) : (
            <div className={tmStyles.entryListStack}>
              {deletedEntries.map((entry) => renderEntryRow(entry))}
            </div>
          )}
        </div>
      )}
    </>
  )
}
