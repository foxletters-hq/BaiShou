import React from 'react'
import { useTranslation } from 'react-i18next'
import { BarChart3, BookOpen, Calendar, CalendarRange, Columns3, LayoutGrid } from 'lucide-react'
import { DEFAULT_STROKE_WIDTH } from '../../shared/icons/icon-sizes'
import './DashboardStatsCard.css'

export interface DashboardStatsCardProps {
  totalDiaryCount: number
  totalWeeklyCount: number
  totalMonthlyCount: number
  totalQuarterlyCount: number
  totalYearlyCount: number
}

export const DashboardStatsCard: React.FC<DashboardStatsCardProps> = ({
  totalDiaryCount,
  totalWeeklyCount,
  totalMonthlyCount,
  totalQuarterlyCount,
  totalYearlyCount
}) => {
  const { t } = useTranslation()
  const totalArchives =
    totalWeeklyCount + totalMonthlyCount + totalQuarterlyCount + totalYearlyCount
  const totalRecords = totalDiaryCount + totalArchives
  const diarySharePct = totalRecords > 0 ? Math.round((totalDiaryCount / totalRecords) * 100) : 0
  const archiveSharePct = totalRecords > 0 ? Math.max(0, 100 - diarySharePct) : 0
  const countUnit = t('summary.copy_preview_unit', '篇')
  const diaryArchiveLabel = t('recall.tab_diary', '日记档案')
  const diarySublabel =
    totalRecords > 0 ? `${diaryArchiveLabel} · ${diarySharePct}%` : diaryArchiveLabel

  const periodItems = [
    {
      key: 'weekly',
      icon: Columns3,
      count: totalWeeklyCount,
      label: t('summary.stats_weekly', '周度'),
      toneClass: 'stats-seg-weekly'
    },
    {
      key: 'monthly',
      icon: LayoutGrid,
      count: totalMonthlyCount,
      label: t('summary.stats_monthly', '月度'),
      toneClass: 'stats-seg-monthly'
    },
    {
      key: 'quarterly',
      icon: CalendarRange,
      count: totalQuarterlyCount,
      label: t('summary.stats_quarterly', '季度'),
      toneClass: 'stats-seg-quarterly'
    },
    {
      key: 'yearly',
      icon: Calendar,
      count: totalYearlyCount,
      label: t('summary.stats_yearly', '年度'),
      toneClass: 'stats-seg-yearly'
    }
  ]

  const compositionSegments = [
    { key: 'diary', count: totalDiaryCount, className: 'stats-seg-diary' },
    ...periodItems.map((item) => ({
      key: item.key,
      count: item.count,
      className: item.toneClass
    }))
  ].filter((seg) => seg.count > 0)

  return (
    <div className="dashboard-stats-card">
      <div className="stats-header">
        <div className="stats-header-main">
          <BarChart3
            size={18}
            strokeWidth={DEFAULT_STROKE_WIDTH}
            className="stats-header-icon"
            aria-hidden="true"
          />
          <span className="stats-header-title">{t('summary.stats_panel', '统计面板')}</span>
        </div>
        <span className="stats-header-meta">
          {t('summary.stats_archives_summary', `归档 ${totalArchives} 篇`, {
            count: totalArchives
          })}
        </span>
      </div>

      <div className="stats-body">
        <div className="stats-primary-card">
          <div className="stats-primary-main">
            <span className="stats-primary-icon" aria-hidden="true">
              <BookOpen size={18} strokeWidth={DEFAULT_STROKE_WIDTH} />
            </span>
            <div className="stats-primary-copy">
              <span className="stats-primary-label">{t('summary.stats_daily', '日记')}</span>
              <span className="stats-primary-sublabel">{diarySublabel}</span>
            </div>
          </div>
          <div className="stats-primary-metric">
            <span className="stats-primary-count">{totalDiaryCount}</span>
            {countUnit ? <span className="stats-primary-unit">{countUnit}</span> : null}
          </div>
        </div>

        <div className="stats-period-grid">
          {periodItems.map((item) => {
            const Icon = item.icon
            return (
              <div key={item.key} className="stats-period-tile">
                <div className="stats-period-leading">
                  <span className="stats-period-icon-wrap" aria-hidden="true">
                    <Icon
                      size={14}
                      strokeWidth={DEFAULT_STROKE_WIDTH}
                      className="stats-period-icon"
                    />
                  </span>
                  <span className="stats-period-label">{item.label}</span>
                </div>
                <span className="stats-period-count">{item.count}</span>
              </div>
            )
          })}
        </div>
      </div>

      <div className="stats-composition">
        <div className="stats-composition-meta">
          <span className="stats-composition-total">
            {t('summary.copy_preview_total', `共 ${totalRecords} 项`, { count: totalRecords })}
          </span>
          <div className="stats-composition-legend">
            <span className="stats-legend-item">
              <span className="stats-legend-dot stats-seg-diary" aria-hidden="true" />
              {t('summary.stats_daily', '日记')} {diarySharePct}%
            </span>
            <span className="stats-legend-item">
              <span className="stats-legend-dot stats-seg-weekly" aria-hidden="true" />
              {t('summary.history_tab', '历史归档')} {archiveSharePct}%
            </span>
          </div>
        </div>
        <div className="stats-composition-bar" aria-hidden="true">
          {compositionSegments.map((seg) => (
            <span
              key={seg.key}
              className={`stats-composition-segment ${seg.className}`}
              style={{ flexGrow: seg.count }}
            />
          ))}
        </div>
      </div>
    </div>
  )
}
