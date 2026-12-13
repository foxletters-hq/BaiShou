import React, { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Check, ChevronDown, Palette, Plus, RotateCcw } from 'lucide-react'
import {
  DIARY_HEADING_COLOR_PRESETS,
  DIARY_HEADING_LEVELS,
  normalizeDiaryHeadingColors,
  type DiaryHeadingColorsMap,
  type DiaryHeadingLevel
} from '@baishou/ui'
import pane from './GeneralSettingsPane.module.css'
import styles from './DiaryHeadingColorSettings.module.css'

export interface DiaryHeadingColorSettingsProps {
  headingColors: DiaryHeadingColorsMap | undefined
  onSetHeadingColor: (level: DiaryHeadingLevel, color: string | null) => void
  onResetHeadingColor: (level: DiaryHeadingLevel) => void
  onResetAllHeadingColors: () => void
}

interface HeadingRowMeta {
  level: DiaryHeadingLevel
  badge: string
  sampleLabel: string
  defaultCssColor: string
  defaultDotColor: string
  defaultPickerHex: string
  previewClassName: string
}

export const DiaryHeadingColorSettings: React.FC<DiaryHeadingColorSettingsProps> = ({
  headingColors,
  onSetHeadingColor,
  onResetHeadingColor,
  onResetAllHeadingColors
}) => {
  const { t } = useTranslation()
  const [expanded, setExpanded] = useState(false)
  const normalized = useMemo(() => normalizeDiaryHeadingColors(headingColors), [headingColors])

  const customizedCount = useMemo(
    () => DIARY_HEADING_LEVELS.filter((lvl) => Boolean(normalized[lvl])).length,
    [normalized]
  )

  const rows: ReadonlyArray<HeadingRowMeta> = useMemo(
    () => [
      {
        level: 'h1',
        badge: 'H1',
        sampleLabel: t('diary.heading_h1_sample', '一级标题'),
        defaultCssColor: 'var(--text-primary)',
        defaultDotColor: 'color-mix(in srgb, var(--text-primary) 72%, var(--bg-surface))',
        defaultPickerHex: '#1a1c23',
        previewClassName: styles.previewH1
      },
      {
        level: 'h2',
        badge: 'H2',
        sampleLabel: t('diary.heading_h2_sample', '二级标题'),
        defaultCssColor: 'var(--text-primary)',
        defaultDotColor: 'color-mix(in srgb, var(--text-primary) 64%, var(--bg-surface))',
        defaultPickerHex: '#1a1c23',
        previewClassName: styles.previewH2
      },
      {
        level: 'h3',
        badge: 'H3',
        sampleLabel: t('diary.heading_h3_sample', '三级标题'),
        defaultCssColor: 'var(--text-primary)',
        defaultDotColor: 'color-mix(in srgb, var(--text-secondary) 82%, var(--bg-surface))',
        defaultPickerHex: '#334155',
        previewClassName: styles.previewH3
      },
      {
        level: 'h4',
        badge: 'H4',
        sampleLabel: t('diary.heading_h4_sample', '四级标题'),
        defaultCssColor: 'var(--text-primary)',
        defaultDotColor: 'color-mix(in srgb, var(--text-secondary) 72%, var(--bg-surface))',
        defaultPickerHex: '#334155',
        previewClassName: styles.previewH4
      },
      {
        level: 'h5',
        badge: 'H5',
        sampleLabel: t('diary.heading_h5_sample', '12:29 · 五级标题 / 时间戳'),
        defaultCssColor: 'var(--color-primary)',
        defaultDotColor: 'var(--color-primary)',
        defaultPickerHex: '#5ba8f5',
        previewClassName: styles.previewH5
      },
      {
        level: 'h6',
        badge: 'H6',
        sampleLabel: t('diary.heading_h6_sample', '六级标题'),
        defaultCssColor: 'var(--text-secondary)',
        defaultDotColor: 'var(--text-tertiary)',
        defaultPickerHex: '#64748b',
        previewClassName: styles.previewH6
      }
    ],
    [t]
  )

  return (
    <div className={pane.stackGroup}>
      <div className={pane.sectionLabelRow}>
        <h3 className={pane.sectionLabel}>{t('diary.heading_colors_section', '标题颜色配置')}</h3>
      </div>

      <section className={pane.cardSection}>
        <div className={pane.cardBody}>
          <button
            type="button"
            className={`settings-list-tile ${styles.headerButton}${expanded ? ` ${styles.headerButtonExpanded}` : ''}`}
            aria-expanded={expanded}
            aria-controls="diary-heading-colors-panel"
            onClick={() => setExpanded((prev) => !prev)}
          >
            <div className="settings-list-tile-leading">
              <Palette size={20} />
            </div>

            <div className="settings-list-tile-content">
              <div className={styles.titleRow}>
                <span className="settings-list-tile-title">
                  {t('diary.heading_colors_title', '小标题文字颜色')}
                </span>
                {customizedCount > 0 ? (
                  <span className={styles.statusPill}>
                    {t('diary.heading_colors_customized_count', '已自定义 {{count}} 级', {
                      count: customizedCount
                    })}
                  </span>
                ) : null}
              </div>
              <span className="settings-list-tile-subtitle">
                {t(
                  'diary.heading_colors_desc_short',
                  '单独配置 H1–H6 各级标题颜色（H5 对应时间段锚点），未设置时跟随主题默认色'
                )}
              </span>
            </div>

            <div className={styles.headerTrailing}>
              <span
                className={styles.previewDotsStrip}
                data-testid="heading-color-preview-strip"
                aria-hidden
              >
                {rows.map((row) => {
                  const customHex = normalized[row.level]
                  return (
                    <span
                      key={row.level}
                      className={styles.previewDot}
                      data-heading-preview-dot={row.level}
                      data-customized={customHex ? 'true' : 'false'}
                      style={{ backgroundColor: customHex || row.defaultDotColor }}
                    />
                  )
                })}
              </span>

              <span className={styles.expandPill}>
                <span>
                  {expanded
                    ? t('diary.heading_colors_collapse', '收起')
                    : t('diary.heading_colors_expand', '展开配置')}
                </span>
                <ChevronDown
                  size={14}
                  className={`${styles.chevronIcon}${expanded ? ` ${styles.chevronIconExpanded}` : ''}`}
                  aria-hidden
                />
              </span>
            </div>
          </button>

          <div
            id="diary-heading-colors-panel"
            className={`${styles.drawerWrap}${expanded ? ` ${styles.drawerWrapExpanded}` : ''}`}
            aria-hidden={!expanded}
          >
            <div className={styles.drawerInner}>
              <div className={styles.expandedPanel}>
                <div className={styles.headingList}>
                  {rows.map((row) => {
                    const activeColor = normalized[row.level]
                    const isPreset = Boolean(
                      activeColor &&
                      DIARY_HEADING_COLOR_PRESETS.some(
                        (preset) => preset.toLowerCase() === activeColor.toLowerCase()
                      )
                    )
                    const isCustomNonPreset = Boolean(activeColor && !isPreset)

                    return (
                      <div
                        key={row.level}
                        className={styles.headingRow}
                        data-heading-color-row={row.level}
                      >
                        <div className={styles.previewCluster}>
                          <span className={styles.levelBadge}>{row.badge}</span>
                          <div className={styles.previewTextWrap}>
                            <span
                              className={`${styles.previewSample} ${row.previewClassName}`}
                              style={{ color: activeColor || row.defaultCssColor }}
                            >
                              {row.sampleLabel}
                            </span>
                            {activeColor ? (
                              <span className={styles.hexTag}>{activeColor.toUpperCase()}</span>
                            ) : null}
                          </div>
                        </div>

                        <div className={styles.controlsCluster}>
                          <button
                            type="button"
                            className={`${styles.defaultChip}${!activeColor ? ` ${styles.defaultChipActive}` : ''}`}
                            onClick={() => onResetHeadingColor(row.level)}
                            aria-pressed={!activeColor}
                          >
                            {t('diary.heading_color_default', '默认')}
                          </button>

                          <div className={styles.swatchGroup}>
                            {DIARY_HEADING_COLOR_PRESETS.map((preset) => {
                              const selected = activeColor?.toLowerCase() === preset.toLowerCase()
                              return (
                                <button
                                  key={preset}
                                  type="button"
                                  className={`${styles.swatchBtn}${selected ? ` ${styles.swatchBtnActive}` : ''}`}
                                  style={{ backgroundColor: preset }}
                                  onClick={() => onSetHeadingColor(row.level, preset)}
                                  title={preset.toUpperCase()}
                                  aria-label={`${row.badge} ${preset.toUpperCase()}`}
                                  aria-pressed={selected}
                                >
                                  {selected ? (
                                    <Check size={11} strokeWidth={3} aria-hidden />
                                  ) : null}
                                </button>
                              )
                            })}

                            <label
                              className={`${styles.customPickerLabel}${isCustomNonPreset ? ` ${styles.customPickerActive}` : ''}`}
                              style={isCustomNonPreset ? { background: activeColor } : undefined}
                              title={t('diary.heading_custom_color', '自定义颜色')}
                            >
                              <input
                                type="color"
                                className={styles.nativeColorInput}
                                aria-label={t(
                                  'diary.heading_custom_color_input',
                                  '{{badge}} 自定义颜色',
                                  { badge: row.badge }
                                )}
                                value={activeColor || row.defaultPickerHex}
                                onChange={(e) => onSetHeadingColor(row.level, e.target.value)}
                              />
                              {isCustomNonPreset ? (
                                <Check size={11} strokeWidth={3} aria-hidden />
                              ) : (
                                <Plus size={11} strokeWidth={2.6} aria-hidden />
                              )}
                            </label>
                          </div>

                          <span className={styles.resetSlot}>
                            {activeColor ? (
                              <button
                                type="button"
                                className={styles.resetIconBtn}
                                onClick={() => onResetHeadingColor(row.level)}
                                title={t('settings.restore_default', '恢复默认')}
                                aria-label={t(
                                  'diary.heading_reset_single',
                                  '恢复 {{badge}} 默认颜色',
                                  { badge: row.badge }
                                )}
                              >
                                <RotateCcw size={13} />
                              </button>
                            ) : null}
                          </span>
                        </div>
                      </div>
                    )
                  })}
                </div>

                {customizedCount > 0 ? (
                  <div className={styles.expandedFooter}>
                    <span className={styles.expandedFooterHint}>
                      {t('diary.heading_colors_customized_count', '已自定义 {{count}} 级', {
                        count: customizedCount
                      })}
                    </span>
                    <button
                      type="button"
                      className={styles.resetAllGhostBtn}
                      onClick={onResetAllHeadingColors}
                    >
                      <RotateCcw size={13} aria-hidden />
                      <span>{t('diary.heading_colors_reset_all', '全部恢复默认')}</span>
                    </button>
                  </div>
                ) : null}
              </div>
            </div>
          </div>
        </div>
      </section>
    </div>
  )
}
