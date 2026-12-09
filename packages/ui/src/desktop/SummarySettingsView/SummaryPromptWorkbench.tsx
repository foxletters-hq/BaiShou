import React from 'react'
import { useTranslation } from 'react-i18next'
import { RotateCcw } from 'lucide-react'
import { SUMMARY_PROMPT_LOCALE_OPTIONS } from '@baishou/shared'
import { HelpTooltip } from '../HelpTooltip'
import { SegmentedControl } from '../shared/SegmentedControl'
import { Button } from '../Button/Button'
import styles from './SummaryPromptWorkbench.module.css'
import type { SummaryCustomEditorTab } from './summary-settings.types'
import type { SummarySettingsViewModel } from './useSummarySettingsView'

export interface SummaryPromptWorkbenchProps {
  vm: SummarySettingsViewModel
  /** 'custom' includes period tabs + assistant system prompt tab; 'templates' shows period tabs only */
  variant: 'custom' | 'templates'
}

export function SummaryPromptWorkbench({ vm, variant }: SummaryPromptWorkbenchProps) {
  const { t } = useTranslation()
  const { config } = vm
  const isCustomMode = variant === 'custom'
  const isSystemTab = isCustomMode && vm.customEditorTab === 'system'

  const activeTabValue: SummaryCustomEditorTab = isCustomMode ? vm.customEditorTab : vm.activeTab
  const tabOptions = isCustomMode
    ? vm.customModeTabs.map((tab) => ({ value: tab.id, label: tab.label }))
    : vm.tabs.map((tab) => ({ value: tab.id, label: tab.label }))

  const currentValue = isSystemTab ? vm.localSystemPrompt : vm.localText
  const currentPlaceholder = isSystemTab
    ? t(
        'settings.summary_custom_system_prompt_hint',
        '例如：你是一位温暖的回忆伙伴，用简洁忠实的语气撰写总结…'
      )
    : t('settings.summary_ai_prompt_hint', '写下该 AI 在提取并生成总结时的准则...')

  const handleResetClick = isSystemTab ? vm.handleResetSystemPrompt : vm.handleReset

  return (
    <div className={styles.promptWorkbench}>
      <div className={styles.promptToolbarRow}>
        <div className={styles.promptToolbarMeta}>
          <span className={styles.subsectionTitle}>
            {isSystemTab
              ? t('settings.summary_custom_system_prompt_title', '生成回忆助手提示词')
              : t('settings.summary_generation_templates_title', '生成总结模板')}
          </span>
          <HelpTooltip
            size={14}
            content={
              isSystemTab
                ? t(
                    'settings.summary_custom_system_prompt_desc',
                    '自定义提示词模式下，作为生成总结时的助手 system prompt；留空则使用内置默认。'
                  )
                : t(
                    'settings.summary_generation_templates_desc',
                    '周/月/季/年总结的用户侧模板，可按语言分别编辑。'
                  )
            }
          />
          <span className={styles.editingLocaleInline}>
            {t('settings.summary_prompt_editing_locale', '正在编辑模板语言')}:{' '}
            <strong>{vm.activeLocaleLabel}</strong>
          </span>
        </div>

        <div className={styles.langBar}>
          {SUMMARY_PROMPT_LOCALE_OPTIONS.map((lang) => (
            <button
              key={lang.id}
              type="button"
              className={`${styles.langChip}${vm.activePromptLocale === lang.id ? ` ${styles.langChipActive}` : ''}${config.promptLocale === lang.id ? ` ${styles.langChipGeneration}` : ''}`}
              onClick={() => vm.handlePromptLocaleChange(lang.id)}
            >
              {t(lang.labelKey, lang.fallback)}
            </button>
          ))}
        </div>
      </div>

      <SegmentedControl
        stretch
        value={activeTabValue}
        options={tabOptions}
        onChange={(next) => {
          if (isCustomMode) {
            vm.handleCustomEditorTabChange(next as SummaryCustomEditorTab)
          } else if (next !== 'system') {
            vm.handleTabChange(next)
          }
        }}
      />

      <textarea
        className={styles.recessedPromptArea}
        value={currentValue}
        onChange={(e) => {
          if (isSystemTab) {
            vm.systemPromptDirtyRef.current = true
            vm.setLocalSystemPrompt(e.target.value)
          } else {
            vm.setLocalText(e.target.value)
          }
        }}
        onBlur={isSystemTab ? () => vm.emitSettings() : undefined}
        rows={8}
        placeholder={currentPlaceholder}
      />

      <div className={styles.promptFooterRow}>
        <span className={styles.localeHintMeta}>
          {t(
            'settings.summary_prompt_generation_locale',
            '自动生成总结时使用「常规设置」所选语言的模板。'
          )}
        </span>

        <div className={styles.actionsRow}>
          <Button type="button" variant="outlined" size="small" onClick={handleResetClick}>
            <RotateCcw size={13} aria-hidden />
            <span>{t('settings.restore_default', '恢复默认')}</span>
          </Button>
          <Button type="button" variant="outlined" size="small" onClick={vm.handleSave}>
            {t('common.save', '保存')}
          </Button>
        </div>
      </div>
    </div>
  )
}
