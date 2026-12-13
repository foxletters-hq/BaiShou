import React from 'react'
import { useTranslation } from 'react-i18next'
import {
  Check,
  ChevronDown,
  ChevronsUpDown,
  Cloud,
  Feather,
  MessageCircleHeart,
  ScrollText
} from 'lucide-react'
import { formatReasoningEffortLabel, pickPreferredSummaryAssistant } from '@baishou/shared'
import { HelpTooltip } from '../HelpTooltip'
import { SegmentedControl } from '../shared/SegmentedControl'
import { Button } from '../Button/Button'
import { Modal } from '../Modal/Modal'
import { SessionModelMenu } from '../SessionModelMenu'
import { resolveDesktopAssistantAvatarSrc } from '../assistant-avatar.util'
import { useTheme } from '../../hooks/useTheme'
import { getProviderIcon } from '../../utils/provider-icons'
import { SummaryPromptWorkbench } from './SummaryPromptWorkbench'
import styles from './SummarySettingsView.module.css'
import stack from '../shared/SettingsStack.module.css'
import type { SummarySettingsAssistantOption } from './summary-settings.types'
import type { SummarySettingsViewModel } from './useSummarySettingsView'

function renderPartnerAvatar(assistant?: SummarySettingsAssistantOption) {
  const src = resolveDesktopAssistantAvatarSrc(assistant?.avatarPath)
  return (
    <span
      className={styles.partnerAvatar}
      aria-hidden
      style={{ backgroundImage: `url("${src}")` }}
    />
  )
}

export function SummaryGenerationSection({ vm }: { vm: SummarySettingsViewModel }) {
  const { t } = useTranslation()
  const { isDark } = useTheme()
  const { config, assistants, summaryModel } = vm
  const isAssistantMode = config.generationMode === 'assistant'

  const activeProvider = summaryModel?.providers.find((p) => p.id === summaryModel.providerId)
  const providerIconUrl = summaryModel?.providerId
    ? getProviderIcon(summaryModel.providerId, isDark) ||
      (activeProvider?.type ? getProviderIcon(activeProvider.type, isDark) : undefined)
    : undefined
  const isModelAssigned = Boolean(summaryModel?.providerId && summaryModel?.modelId)
  const effortLabel = summaryModel?.reasoningEffort
    ? formatReasoningEffortLabel(summaryModel.reasoningEffort)
    : null

  return (
    <div className={stack.stackGroup}>
      <div className={stack.sectionLabelRow}>
        <h3 className={stack.sectionLabel}>{t('summary.settings_mode_section', '撰写方式')}</h3>
      </div>

      <section className={stack.cardSection}>
        <div className={styles.cardInlineRow}>
          <div className={styles.rowLeadGroup}>
            <span className={styles.iconBadge} aria-hidden>
              {isAssistantMode ? <MessageCircleHeart size={18} /> : <Feather size={18} />}
            </span>
            <div className={styles.rowTextCol}>
              <div className={styles.rowTitleLine}>
                <span className={styles.rowTitle}>
                  {t('settings.summary_generation_mode_title', '生成模式')}
                </span>
                <HelpTooltip
                  size={14}
                  content={t(
                    'settings.summary_generation_mode_desc',
                    '使用「伙伴模式」沿用指定伙伴的人设，或自定义「生成回忆助手」提示词；两种模式都使用全局总结模型。'
                  )}
                />
              </div>
              <p className={styles.rowDesc}>
                {isAssistantMode
                  ? t(
                      'summary.settings_mode_assistant_desc',
                      '使用指定伙伴的人设与绑定模型生成周期总结'
                    )
                  : t(
                      'summary.settings_mode_prompt_desc',
                      '独立指定总结模型与周/月/季/年提示词模板'
                    )}
              </p>
            </div>
          </div>

          <div className={styles.rowControl}>
            <SegmentedControl
              inline
              value={config.generationMode}
              options={[
                {
                  value: 'assistant',
                  label: t('settings.summary_generation_mode_assistant', '伙伴模式')
                },
                {
                  value: 'prompt',
                  label: t('settings.summary_generation_mode_prompt', '自定义提示词')
                }
              ]}
              onChange={(generationMode) => {
                if (generationMode === 'prompt') {
                  vm.emitSettings({ generationMode: 'prompt' })
                  return
                }
                if (assistants.length === 0) {
                  vm.toast.showError(
                    t(
                      'settings.summary_generation_assistant_required',
                      '请先选择一位伙伴，或改回自定义提示词模式'
                    )
                  )
                  return
                }
                const nextId =
                  config.generationAssistantId &&
                  assistants.some((a) => a.id === config.generationAssistantId)
                    ? config.generationAssistantId
                    : (pickPreferredSummaryAssistant(assistants)?.id ?? assistants[0]!.id)
                vm.emitSettings({
                  generationMode: 'assistant',
                  generationAssistantId: nextId
                })
              }}
            />
          </div>
        </div>

        {isAssistantMode ? (
          <>
            <div className={styles.hairlineDivider} />
            <div
              className={styles.partnerInlineRow}
              role="button"
              tabIndex={0}
              aria-label={t('settings.summary_generation_assistant_label', '生成总结伙伴')}
              onClick={() => vm.setPartnerPickerOpen(true)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault()
                  vm.setPartnerPickerOpen(true)
                }
              }}
            >
              <div className={styles.partnerLeadGroup}>
                {renderPartnerAvatar(vm.selectedPartner)}
                <div className={styles.partnerMeta}>
                  <span className={styles.partnerName}>
                    {vm.selectedPartner?.name ||
                      t('settings.summary_generation_assistant_placeholder', '选择一位伙伴')}
                  </span>
                  <span className={styles.partnerHint}>
                    {t('summary.settings_active_partner_hint', '当前用于撰写周期总结的伙伴')}
                  </span>
                </div>
              </div>

              <Button
                type="button"
                variant="outlined"
                size="small"
                className={styles.changePartnerBtn}
                onClick={(e) => {
                  e.stopPropagation()
                  vm.setPartnerPickerOpen(true)
                }}
              >
                <span>{t('summary.settings_change_partner', '更换伙伴')}</span>
                <ChevronsUpDown size={13} aria-hidden />
              </Button>
            </div>
          </>
        ) : null}

        {summaryModel ? (
          <>
            <div className={styles.hairlineDivider} />
            <div className={styles.cardInlineRow}>
              <div className={styles.rowLeadGroup}>
                <span className={`${styles.iconBadge} ${styles.iconBadgeNeutral}`} aria-hidden>
                  <ScrollText size={17} />
                </span>
                <div className={styles.rowTextCol}>
                  <div className={styles.rowTitleLine}>
                    <span className={styles.rowTitle}>
                      {t('summary.settings_model_row_title', '总结生成模型')}
                    </span>
                    <HelpTooltip
                      size={14}
                      content={t(
                        'settings.tooltip_summary_model',
                        '这个模型是用来生成周记、月报、季报、年鉴的模型，推荐用户选择最好的模型，这样生成出来的质量也会更好。'
                      )}
                    />
                  </div>
                  <p className={styles.rowDesc}>
                    {t(
                      'summary.settings_model_row_desc',
                      '负责推演并撰写周、月、季、年度回忆总结的模型'
                    )}
                  </p>
                </div>
              </div>

              <div className={styles.rowControl}>
                <button
                  type="button"
                  className={styles.modelPickerBtn}
                  onClick={(event) => {
                    vm.setModelMenuAnchor(event.currentTarget.getBoundingClientRect())
                  }}
                >
                  {isModelAssigned ? (
                    <>
                      <span className={styles.modelProviderIcon} aria-hidden>
                        {providerIconUrl ? (
                          <img src={providerIconUrl} alt="" />
                        ) : (
                          <Cloud size={15} />
                        )}
                      </span>
                      <span className={styles.modelPickerName}>{summaryModel.modelId}</span>
                      {effortLabel ? (
                        <span className={styles.modelEffortBadge}>{effortLabel}</span>
                      ) : null}
                    </>
                  ) : (
                    <span className={styles.modelPlaceholder}>
                      {t('summary.settings_model_assign_placeholder', '选择总结模型')}
                    </span>
                  )}
                  <ChevronDown size={14} className={styles.modelPickerChevron} aria-hidden />
                </button>
              </div>
            </div>
          </>
        ) : null}

        {!isAssistantMode ? (
          <>
            <div className={styles.hairlineDivider} />
            <SummaryPromptWorkbench vm={vm} variant="custom" />
          </>
        ) : null}
      </section>

      <Modal
        isOpen={vm.partnerPickerOpen}
        onClose={() => vm.setPartnerPickerOpen(false)}
        title={t('settings.summary_generation_assistant_placeholder', '选择一位伙伴')}
        closeOnOverlayClick
      >
        <div className={styles.partnerPickerList}>
          {assistants.length === 0 ? (
            <p className={styles.emptyHint}>
              {t(
                'settings.summary_generation_assistant_required',
                '请先选择一位伙伴，或改回自定义提示词模式'
              )}
            </p>
          ) : (
            assistants.map((a) => {
              const active = a.id === vm.effectiveAssistantId
              return (
                <button
                  key={a.id}
                  type="button"
                  className={`${styles.partnerPickerItem}${active ? ` ${styles.partnerPickerItemActive}` : ''}`}
                  onClick={() => {
                    vm.emitSettings({
                      generationMode: 'assistant',
                      generationAssistantId: a.id
                    })
                    vm.setPartnerPickerOpen(false)
                  }}
                >
                  {renderPartnerAvatar(a)}
                  <span className={styles.partnerName}>{a.name}</span>
                  {active ? <Check size={15} className={styles.partnerCheckIcon} /> : null}
                </button>
              )
            })
          )}
        </div>
      </Modal>

      {summaryModel && vm.modelMenuAnchor ? (
        <SessionModelMenu
          providers={summaryModel.providers}
          currentProviderId={summaryModel.providerId}
          currentModelId={summaryModel.modelId}
          onSelect={(providerId, modelId) => {
            summaryModel.onSelectModel(providerId, modelId)
            vm.setModelMenuAnchor(null)
          }}
          onClose={() => vm.setModelMenuAnchor(null)}
          onManageProviders={summaryModel.onManageProviders}
          reasoningEffort={summaryModel.reasoningEffort}
          onReasoningEffortChange={summaryModel.onChangeReasoningEffort}
          anchorRect={vm.modelMenuAnchor}
          showReasoningPanel={Boolean(summaryModel.onChangeReasoningEffort)}
        />
      ) : null}
    </div>
  )
}
