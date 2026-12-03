import React from 'react'
import { useTranslation } from 'react-i18next'
import { CalendarDays, CalendarRange, Database, FileText, Layers, Sparkles } from 'lucide-react'
import { HelpTooltip } from '../HelpTooltip'
import { SegmentedControl } from '../shared/SegmentedControl'
import { SummaryPromptWorkbench } from './SummaryPromptWorkbench'
import styles from './SummarySettingsView.module.css'
import stack from '../shared/SettingsStack.module.css'
import type { SummarySettingsViewModel } from './useSummarySettingsView'

export function SummaryTemplateSection({ vm }: { vm: SummarySettingsViewModel }) {
  const { t } = useTranslation()
  const { config } = vm
  const includesMonthlyDiaries = config.monthlySummarySource === 'diaries'
  const showStandaloneTemplatesCard = config.generationMode === 'assistant'

  const dataSourceCards = [
    {
      key: 'weekly',
      icon: <CalendarDays size={16} strokeWidth={2} />,
      toneClass: styles.sourceToneBlue,
      title: t('settings.summary_tab_weekly', '周记'),
      flow: t('settings.summary_source_flow_weekly', '该周日记 → 周记'),
      desc: t(
        'settings.summary_source_desc_weekly',
        '汇总当周记录的全部日记正文，提炼本周脉络与重点。'
      )
    },
    {
      key: 'monthly',
      icon: <CalendarRange size={16} strokeWidth={2} />,
      toneClass: styles.sourceToneEmerald,
      title: t('settings.summary_tab_monthly', '月报'),
      flow: includesMonthlyDiaries
        ? t('settings.summary_source_flow_monthly_diaries', '本月周记 + 全部日记 → 月报')
        : t('settings.summary_source_flow_monthly_weeklies', '本月周记 → 月报'),
      desc: includesMonthlyDiaries
        ? t(
            'settings.summary_source_desc_monthly_diaries',
            '同时读取本月周记与原始日记，兼顾月度主线与鲜活细节。'
          )
        : t(
            'settings.summary_source_desc_monthly_weeklies',
            '仅读取本月已生成的周记，快速串联整月核心变化。'
          )
    },
    {
      key: 'quarterly',
      icon: <Layers size={16} strokeWidth={2} />,
      toneClass: styles.sourceToneAmber,
      title: t('settings.summary_tab_quarterly', '季报'),
      flow: t('settings.summary_source_flow_quarterly', '本季月报 → 季报'),
      desc: t(
        'settings.summary_source_desc_quarterly',
        '读取该季度内的各月月报，归纳阶段性状态与成长轨迹。'
      )
    },
    {
      key: 'yearly',
      icon: <Sparkles size={16} strokeWidth={2} />,
      toneClass: styles.sourceTonePurple,
      title: t('settings.summary_tab_yearly', '年报'),
      flow: t('settings.summary_source_flow_yearly', '本年季报 → 年报'),
      desc: t(
        'settings.summary_source_desc_yearly',
        '读取全年四个季度的季报，沉淀整年关键节点与长线回忆。'
      )
    }
  ]

  return (
    <>
      <div className={stack.stackGroup}>
        <div className={stack.sectionLabelRow}>
          <h3 className={stack.sectionLabel}>
            {t('summary.settings_sources_section', '素材与数据源')}
          </h3>
        </div>
        <section className={stack.cardSection}>
          <div className={styles.cardInlineRow}>
            <div className={styles.rowLeadGroup}>
              <span className={`${styles.iconBadge} ${styles.iconBadgeNeutral}`} aria-hidden>
                <Database size={17} />
              </span>
              <div className={styles.rowTextCol}>
                <div className={styles.rowTitleLine}>
                  <span className={styles.rowTitle}>
                    {t('settings.summary_data_sources_title', '生成时读取的数据源')}
                  </span>
                  <HelpTooltip
                    size={14}
                    content={t(
                      'settings.summary_data_sources_desc',
                      '生成各类型总结时，会读取该周期内的下列素材。'
                    )}
                  />
                </div>
                <p className={styles.rowDesc}>
                  {t(
                    'settings.summary_data_sources_desc',
                    '生成各类型总结时，会读取该周期内的下列素材。'
                  )}
                </p>
              </div>
            </div>
          </div>

          <div className={styles.hairlineDivider} />

          <div className={styles.sectionBody}>
            <div className={styles.dataSourceGrid}>
              {dataSourceCards.map((card) => (
                <div key={card.key} className={styles.dataSourceCard}>
                  <div className={styles.dataSourceCardHeader}>
                    <span className={`${styles.dataSourceIconBadge} ${card.toneClass}`} aria-hidden>
                      {card.icon}
                    </span>
                    <span className={styles.dataSourceCardTitle}>{card.title}</span>
                    <span className={styles.dataSourceFlowPill}>{card.flow}</span>
                  </div>
                  <p className={styles.dataSourceCardDesc}>{card.desc}</p>
                </div>
              ))}
            </div>
          </div>

          <div className={styles.hairlineDivider} />

          <div className={styles.cardInlineRow}>
            <div className={styles.rowTextCol}>
              <div className={styles.rowTitleLine}>
                <span className={styles.rowTitle}>
                  {t('settings.monthly_summary_data_source', '月度总结数据源')}
                </span>
                <HelpTooltip
                  size={14}
                  content={t(
                    'settings.monthly_summary_data_source_desc',
                    '选择 AI 在生成月报时读取的原始素材'
                  )}
                />
              </div>
              <p className={styles.rowDesc}>
                {t(
                  'settings.monthly_summary_data_source_desc',
                  '选择 AI 在生成月报时读取的原始素材'
                )}
              </p>
            </div>

            <div className={styles.rowControl}>
              <SegmentedControl
                inline
                value={config.monthlySummarySource}
                options={[
                  {
                    value: 'weeklies',
                    label: t('settings.read_only_weeklies', '仅读取周记')
                  },
                  {
                    value: 'diaries',
                    label: t('settings.read_all_diaries', '读取全部日记')
                  }
                ]}
                onChange={(monthlySummarySource) => vm.emitSettings({ monthlySummarySource })}
              />
            </div>
          </div>
        </section>
      </div>

      {showStandaloneTemplatesCard ? (
        <div className={stack.stackGroup}>
          <div className={stack.sectionLabelRow}>
            <h3 className={stack.sectionLabel}>
              {t('summary.settings_templates_section', '周期提示词模板')}
            </h3>
          </div>
          <section className={stack.cardSection}>
            <div className={styles.cardInlineRow}>
              <div className={styles.rowLeadGroup}>
                <span className={`${styles.iconBadge} ${styles.iconBadgeNeutral}`} aria-hidden>
                  <FileText size={17} />
                </span>
                <div className={styles.rowTextCol}>
                  <div className={styles.rowTitleLine}>
                    <span className={styles.rowTitle}>
                      {t('settings.summary_generation_templates_title', '生成总结模板')}
                    </span>
                    <HelpTooltip
                      size={14}
                      content={t(
                        'settings.summary_generation_templates_desc',
                        '周/月/季/年总结的用户侧模板，可按语言分别编辑。'
                      )}
                    />
                  </div>
                  <p className={styles.rowDesc}>
                    {t(
                      'settings.summary_generation_templates_desc',
                      '周/月/季/年总结的用户侧模板，可按语言分别编辑。'
                    )}
                  </p>
                </div>
              </div>
            </div>

            <div className={styles.hairlineDivider} />
            <SummaryPromptWorkbench vm={vm} variant="templates" />
          </section>
        </div>
      ) : null}
    </>
  )
}
