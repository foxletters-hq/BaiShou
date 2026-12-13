import React, { useMemo, useState } from 'react'
import styles from './AIGlobalModelsView.module.css'
import { useTranslation } from 'react-i18next'
import { useDialog } from '../Dialog'
import { SessionModelMenu } from '../SessionModelMenu'
import { Button } from '../Button/Button'
import { SegmentedControl } from '../shared/SegmentedControl'
import {
  formatReasoningEffortLabel,
  hasAnyVaultModelOverride,
  hasVaultModelSlotOverride,
  isEmbeddingModel,
  isTtsModel,
  resolveEffectiveGlobalModels,
  resolveReasoningEffortForSlot,
  setReasoningEffortForSlot,
  type ReasoningEffortSetting
} from '@baishou/shared'
import { Database, Cloud, MessageCircle, Pencil, ScrollText, Waypoints } from 'lucide-react'
import { HelpTooltip } from '../HelpTooltip'
import { SettingsPageChrome } from '../shared/SettingsPageChrome'
import stack from '../shared/SettingsStack.module.css'
import { useTheme } from '../../hooks/useTheme'
import { getProviderIcon } from '../../utils/provider-icons'
import {
  selectorReasoningSlot,
  type AIGlobalModelsViewProps,
  type AIProviderConfigInfo,
  type ModelEditScope,
  type ModelSelectorKey,
  type OverridableDesktopModelSlot
} from './types'

export type { AIGlobalModelsViewProps, AIProviderConfigInfo, OverridableDesktopModelSlot }

export const AIGlobalModelsView: React.FC<AIGlobalModelsViewProps> = ({
  config,
  availableProviders,
  onChange,
  onEmbeddingMigrationRequest,
  onManageProviders,
  activeVaultName,
  globalModelsBase,
  vaultModelOverride,
  onSetVaultSlotOverride,
  onSetVaultReasoningEffort,
  onClearVaultSlotOverride,
  onClearAllVaultOverrides,
  footer
}) => {
  const { t } = useTranslation()
  const dialog = useDialog()
  const { isDark } = useTheme()

  const supportsVaultScope = Boolean(activeVaultName && onSetVaultSlotOverride)
  const [editScope, setEditScope] = useState<ModelEditScope>('global')
  const [activeSelector, setActiveSelector] = useState<ModelSelectorKey | null>(null)
  const [menuAnchor, setMenuAnchor] = useState<DOMRect | null>(null)

  const effectiveScope: ModelEditScope = supportsVaultScope ? editScope : 'global'
  const baseConfig = globalModelsBase ?? config
  const displayConfig = useMemo(
    () =>
      effectiveScope === 'vault'
        ? resolveEffectiveGlobalModels(baseConfig, vaultModelOverride)
        : baseConfig,
    [effectiveScope, baseConfig, vaultModelOverride]
  )

  const vaultOverrideCount = useMemo(() => {
    if (!vaultModelOverride) return 0
    const slots: OverridableDesktopModelSlot[] = ['summary', 'dialogue', 'graph', 'naming']
    return slots.filter((slot) => hasVaultModelSlotOverride(vaultModelOverride, slot)).length
  }, [vaultModelOverride])

  const hasAnyVaultOverride = hasAnyVaultModelOverride(vaultModelOverride)

  const scopeOptions = useMemo(
    () => [
      {
        value: 'global' as const,
        label: t('ai_config.scope_global', '全局默认')
      },
      {
        value: 'vault' as const,
        label:
          vaultOverrideCount > 0
            ? t('ai_config.scope_vault_with_count', '当前小窝：{{name}} ({{count}})', {
                name: activeVaultName || '',
                count: vaultOverrideCount
              })
            : t('ai_config.scope_vault', '当前小窝：{{name}}', {
                name: activeVaultName || ''
              })
      }
    ],
    [activeVaultName, t, vaultOverrideCount]
  )

  const getProvidersArray = (forEmbedding: boolean, forTts: boolean = false) => {
    return Object.values(availableProviders)
      .filter((p) => p.enabled && p.enabledModels && p.enabledModels.length > 0)
      .map((p) => {
        const validModels = (p.enabledModels || []).filter((m) => {
          const isEmbed = isEmbeddingModel(m)
          const isTts = isTtsModel(m)
          if (forEmbedding) return isEmbed
          if (forTts) return isTts
          return !isEmbed && !isTts
        })

        return {
          id: p.providerId,
          name: p.name || p.providerId,
          type: p.type || 'custom',
          models: validModels,
          enabledModels: validModels
        }
      })
      .filter((p) => p.enabledModels.length > 0)
  }

  const nonEmbeddingProviders = getProvidersArray(false)
  const embeddingProviders = getProvidersArray(true)

  const handleSelectModel = async (providerId: string, modelId: string) => {
    if (!activeSelector) return

    if (effectiveScope === 'vault' && activeSelector !== 'embedding' && onSetVaultSlotOverride) {
      await Promise.resolve(onSetVaultSlotOverride(activeSelector, providerId, modelId))
      return
    }

    const newConfig = { ...baseConfig }

    if (activeSelector === 'embedding') {
      const currentProvider = baseConfig.globalEmbeddingProviderId
      const currentModel = baseConfig.globalEmbeddingModelId
      const isSwitching =
        currentProvider &&
        currentModel &&
        (currentProvider !== providerId || currentModel !== modelId)

      if (isSwitching) {
        setActiveSelector(null)

        const confirmed = await dialog.confirm(
          t(
            'agent.rag.migration_switch_warning_content',
            '新模型可能与现有向量不兼容，更换后将在后台重新嵌入日记数据。是否继续？'
          ),
          t('agent.rag.migration_switch_warning_title', '更换嵌入模型？')
        )
        if (!confirmed) {
          setActiveSelector('embedding')
          return
        }
      }

      newConfig.globalEmbeddingProviderId = providerId
      newConfig.globalEmbeddingModelId = modelId

      await Promise.resolve(onChange(newConfig))

      if (isSwitching && onEmbeddingMigrationRequest) {
        await onEmbeddingMigrationRequest({
          oldModel: `${currentProvider}:${currentModel}`,
          newModel: `${providerId}:${modelId}`,
          rollbackConfig: {
            globalEmbeddingProviderId: currentProvider,
            globalEmbeddingModelId: currentModel,
            globalEmbeddingDimension: baseConfig.globalEmbeddingDimension ?? 0
          }
        })
      }

      setActiveSelector(null)
      return
    } else if (activeSelector === 'dialogue') {
      newConfig.globalDialogueProviderId = providerId
      newConfig.globalDialogueModelId = modelId
    } else if (activeSelector === 'graph') {
      newConfig.globalGraphProviderId = providerId
      newConfig.globalGraphModelId = modelId
    } else if (activeSelector === 'naming') {
      newConfig.globalNamingProviderId = providerId
      newConfig.globalNamingModelId = modelId
    } else if (activeSelector === 'summary') {
      newConfig.globalSummaryProviderId = providerId
      newConfig.globalSummaryModelId = modelId
    }

    await Promise.resolve(onChange(newConfig))
    if (!selectorReasoningSlot(activeSelector)) {
      setActiveSelector(null)
    }
  }

  const handleEffortChange = async (value: ReasoningEffortSetting) => {
    if (!activeSelector) return
    const slot = selectorReasoningSlot(activeSelector)
    if (!slot) return
    if (effectiveScope === 'vault' && onSetVaultReasoningEffort) {
      await Promise.resolve(onSetVaultReasoningEffort(slot, value))
      return
    }
    await Promise.resolve(
      onChange({
        ...baseConfig,
        reasoningEffortBySlot: setReasoningEffortForSlot(
          baseConfig.reasoningEffortBySlot,
          slot,
          value
        )
      })
    )
  }

  const resolveSlotHelpText = (slotKey: ModelSelectorKey): string => {
    switch (slotKey) {
      case 'summary':
        return t(
          'settings.tooltip_summary_model',
          '这个模型是用来生成周记、月报、季报、年鉴的模型，推荐用户选择最好的模型，这样生成出来的质量也会更好。'
        )
      case 'dialogue':
        return t('settings.tooltip_chat_model', '这是用来聊天的模型。')
      case 'graph':
        return t(
          'settings.tooltip_graph_model',
          '用于梳理日记和笔记本中的人物、事件与关系（图关系抽取）。'
        )
      case 'naming':
        return t(
          'settings.tooltip_naming_model',
          '分配一个小体积轻量级模型，专门负责为你的每次对话自动起名，以及在日记中一键总结日记标题，以节约主力模型资源。'
        )
      case 'embedding':
        return t(
          'settings.tooltip_embedding_model',
          '它会在 AI 执行记忆存储（存储到伙伴记忆中）的时候使用的模型。一旦日记发生变动，AI 也会用这个模型帮我们保存向量记忆。向量记忆相比于直接搜索的优点就是，它可以根据语义来进行近似搜索。'
        )
    }
  }

  const slotDescriptors: Array<{
    slotKey: ModelSelectorKey
    heading: string
    glyph: React.ReactNode
    providerId: string
    modelId: string
  }> = [
    {
      slotKey: 'summary',
      heading: t('ai_config.summary_model_title', '长文推演总结'),
      glyph: <ScrollText size={22} />,
      providerId: displayConfig.globalSummaryProviderId,
      modelId: displayConfig.globalSummaryModelId
    },
    {
      slotKey: 'dialogue',
      heading: t('ai_config.dialogue_model_title', '默认对话模型'),
      glyph: <MessageCircle size={22} />,
      providerId: displayConfig.globalDialogueProviderId,
      modelId: displayConfig.globalDialogueModelId
    },
    {
      slotKey: 'graph',
      heading: t('ai_config.graph_model_title', '图关系抽取模型'),
      glyph: <Waypoints size={22} />,
      providerId: displayConfig.globalGraphProviderId,
      modelId: displayConfig.globalGraphModelId
    },
    {
      slotKey: 'naming',
      heading: t('ai_config.naming_model_title', '默认命名与日记标题模型'),
      glyph: <Pencil size={22} />,
      providerId: displayConfig.globalNamingProviderId,
      modelId: displayConfig.globalNamingModelId
    },
    {
      slotKey: 'embedding',
      heading: t('ai_config.embedding_model_title', 'RAG 向量映射层 (Embeddings)'),
      glyph: <Database size={22} />,
      providerId: displayConfig.globalEmbeddingProviderId,
      modelId: displayConfig.globalEmbeddingModelId
    }
  ]

  const currentProviderForSelector = (): string => {
    switch (activeSelector) {
      case 'dialogue':
        return displayConfig.globalDialogueProviderId
      case 'graph':
        return displayConfig.globalGraphProviderId
      case 'naming':
        return displayConfig.globalNamingProviderId
      case 'summary':
        return displayConfig.globalSummaryProviderId
      case 'embedding':
        return displayConfig.globalEmbeddingProviderId
      default:
        return ''
    }
  }

  const currentModelForSelector = (): string => {
    switch (activeSelector) {
      case 'dialogue':
        return displayConfig.globalDialogueModelId
      case 'graph':
        return displayConfig.globalGraphModelId
      case 'naming':
        return displayConfig.globalNamingModelId
      case 'summary':
        return displayConfig.globalSummaryModelId
      case 'embedding':
        return displayConfig.globalEmbeddingModelId
      default:
        return ''
    }
  }

  return (
    <SettingsPageChrome title={t('ai_config.global_models_title', '全局默认模型分配')}>
      <div className={stack.stack}>
        {supportsVaultScope ? (
          <div className={styles.scopeBar}>
            <div className={styles.scopeBarTop}>
              <SegmentedControl
                size="small"
                value={effectiveScope}
                options={scopeOptions}
                onChange={(next) => {
                  setActiveSelector(null)
                  setEditScope(next)
                }}
                aria-label={t('ai_config.scope_switcher_label', '模型作用域切换')}
              />
              {effectiveScope === 'vault' && hasAnyVaultOverride && onClearAllVaultOverrides ? (
                <Button
                  type="button"
                  variant="outlined"
                  size="small"
                  onClick={() => void onClearAllVaultOverrides()}
                >
                  {t('ai_config.reset_all_vault_overrides', '全部恢复跟随全局')}
                </Button>
              ) : null}
            </div>
            <p className={styles.scopeHint}>
              {effectiveScope === 'vault'
                ? t(
                    'ai_config.scope_vault_hint',
                    '仅对当前小窝「{{name}}」生效，未单独指定的槽位自动跟随全局默认。Embedding 向量模型为全库共用，请前往「全局默认」修改。',
                    { name: activeVaultName || '' }
                  )
                : t(
                    'ai_config.scope_global_hint',
                    '作为所有小窝的默认模型；已在单个小窝中覆写的槽位会优先使用该小窝配置。'
                  )}
            </p>
          </div>
        ) : null}

        <div className={styles.grid}>
          {slotDescriptors.map((descriptor) => {
            const hasSelection = Boolean(descriptor.providerId && descriptor.modelId)
            const reasoningSlot = selectorReasoningSlot(descriptor.slotKey)
            const effortLabel = reasoningSlot
              ? formatReasoningEffortLabel(
                  resolveReasoningEffortForSlot(displayConfig.reasoningEffortBySlot, reasoningSlot)
                )
              : null
            const providerMeta = availableProviders[descriptor.providerId]
            const providerIconUrl =
              getProviderIcon(descriptor.providerId, isDark) ||
              (providerMeta?.type ? getProviderIcon(providerMeta.type, isDark) : undefined)
            const isEmbeddingLockedInVault =
              effectiveScope === 'vault' && descriptor.slotKey === 'embedding'
            const isVaultOverridden =
              effectiveScope === 'vault' &&
              descriptor.slotKey !== 'embedding' &&
              hasVaultModelSlotOverride(vaultModelOverride, descriptor.slotKey)
            const isFollowingGlobal =
              effectiveScope === 'vault' && !isEmbeddingLockedInVault && !isVaultOverridden
            const showStatusRow =
              effectiveScope === 'vault' && (isEmbeddingLockedInVault || isVaultOverridden)

            return (
              <div key={descriptor.slotKey} className={styles.routingCard}>
                <div className={styles.routeHeader}>
                  <span className={styles.routeIcon}>{descriptor.glyph}</span>
                  <span className={styles.routeName}>{descriptor.heading}</span>
                  <HelpTooltip
                    content={resolveSlotHelpText(descriptor.slotKey)}
                    className={styles.titleTooltip}
                    size={16}
                  />
                </div>

                <div
                  className={`${styles.selectorBtn} ${hasSelection ? styles.hasValue : ''} ${isEmbeddingLockedInVault ? styles.selectorBtnReadonly : ''}`}
                  onClick={(event) => {
                    if (isEmbeddingLockedInVault) return
                    setMenuAnchor(event.currentTarget.getBoundingClientRect())
                    setActiveSelector(descriptor.slotKey)
                  }}
                >
                  {hasSelection ? (
                    <div className={styles.selectedValueInfo}>
                      <span className={styles.selectedProviderIcon} aria-hidden>
                        {providerIconUrl ? (
                          <img src={providerIconUrl} alt="" />
                        ) : (
                          <Cloud size={18} />
                        )}
                      </span>
                      <span className={styles.selectedModelName}>{descriptor.modelId}</span>
                      {effortLabel ? (
                        <span className={styles.selectedEffort}>{effortLabel}</span>
                      ) : null}
                    </div>
                  ) : (
                    <div className={styles.placeholderText}>
                      {isFollowingGlobal
                        ? t('ai_config.slot_following_global', '跟随全局默认')
                        : t('models.click_to_assign', '点击分配默认处理模型')}
                    </div>
                  )}
                  {!isEmbeddingLockedInVault ? (
                    <span className={styles.selectorTrailing}>
                      {isFollowingGlobal && hasSelection ? (
                        <span className={styles.selectorFollowingBadge}>
                          {t('ai_config.slot_following_global', '跟随全局默认')}
                        </span>
                      ) : null}
                      <span className={styles.dropdownIcon}>▼</span>
                    </span>
                  ) : null}
                </div>

                {showStatusRow ? (
                  <div className={styles.routeStatusRow}>
                    {isEmbeddingLockedInVault ? (
                      <>
                        <span className={styles.statusBadgeInherited}>
                          {t('ai_config.embedding_global_only_badge', '全局共用')}
                        </span>
                        <Button
                          type="button"
                          variant="outlined"
                          size="small"
                          onClick={() => {
                            setActiveSelector(null)
                            setEditScope('global')
                          }}
                        >
                          {t('ai_config.edit_in_global', '前往全局修改')}
                        </Button>
                      </>
                    ) : (
                      <>
                        <span className={styles.statusBadgeOverridden}>
                          {t('ai_config.slot_vault_overridden', '本小窝专属')}
                        </span>
                        {onClearVaultSlotOverride ? (
                          <Button
                            type="button"
                            variant="outlined"
                            size="small"
                            onClick={() =>
                              void onClearVaultSlotOverride(
                                descriptor.slotKey as OverridableDesktopModelSlot
                              )
                            }
                          >
                            {t('ai_config.reset_slot_to_global', '恢复跟随全局')}
                          </Button>
                        ) : null}
                      </>
                    )}
                  </div>
                ) : null}
              </div>
            )
          })}
        </div>

        {footer}
      </div>

      {activeSelector ? (
        <SessionModelMenu
          providers={activeSelector === 'embedding' ? embeddingProviders : nonEmbeddingProviders}
          currentProviderId={currentProviderForSelector()}
          currentModelId={currentModelForSelector()}
          onSelect={handleSelectModel}
          onClose={() => setActiveSelector(null)}
          onManageProviders={onManageProviders}
          reasoningEffort={
            selectorReasoningSlot(activeSelector)
              ? resolveReasoningEffortForSlot(
                  displayConfig.reasoningEffortBySlot,
                  selectorReasoningSlot(activeSelector) ?? 'dialogue'
                )
              : undefined
          }
          onReasoningEffortChange={
            selectorReasoningSlot(activeSelector)
              ? (value) => {
                  void handleEffortChange(value)
                }
              : undefined
          }
          anchorRect={menuAnchor}
          showReasoningPanel={Boolean(selectorReasoningSlot(activeSelector))}
        />
      ) : null}
    </SettingsPageChrome>
  )
}
