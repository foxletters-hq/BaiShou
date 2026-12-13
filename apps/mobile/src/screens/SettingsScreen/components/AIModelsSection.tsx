import React, { useCallback, useEffect, useMemo, useState } from 'react'
import { View, Text, StyleSheet } from 'react-native'
import { useRouter, useFocusEffect } from 'expo-router'
import { useTranslation } from 'react-i18next'
import {
  useNativeTheme,
  useNativeToast,
  useDialog,
  Button,
  ModelSwitcher,
  SegmentedControl
} from '@baishou/ui/native'
import {
  AIProviderConfig,
  GlobalModelsConfig,
  formatReasoningEffortLabel,
  hasAnyVaultModelOverride,
  hasVaultModelSlotOverride,
  isConfiguredDialogueModelId,
  isConfiguredProviderId,
  resolveEffectiveGlobalModels,
  resolveReasoningEffortForSlot,
  setReasoningEffortForSlot,
  type ReasoningEffortSetting,
  type RagConfig,
  type VaultModelOverridePatch
} from '@baishou/shared'
import { getDefaultGlobalModels } from '@baishou/store'
import { useBaishou } from '../../../providers/BaishouProvider'
import { triggerBackgroundEmbeddingMigration } from './ai-models-embedding-migration.util'
import { consumeAiModelsEmbeddingFocus } from '../ai-models-embedding-focus'
import { AIModelSlotCard } from './AIModelSlotCard'
import {
  aiModelsSectionStyles as styles,
  buildFilteredProviders,
  MODEL_FIELD_META,
  selectorReasoningSlot,
  type MobileOverridableSlot,
  type ModelSelectorKey
} from './ai-models-section.styles'
import { resolveMobileModelSlotPresentation } from './ai-models-section.util'

export const AIModelsSection: React.FC = () => {
  const router = useRouter()
  const { t } = useTranslation()
  const { colors, tokens } = useNativeTheme()
  const toast = useNativeToast()
  const dialog = useDialog()
  const { services, dbReady, vaultRevision } = useBaishou()

  const [providers, setProviders] = useState<AIProviderConfig[]>([])
  const [globalBaseModels, setGlobalBaseModels] = useState<GlobalModelsConfig>(() =>
    getDefaultGlobalModels()
  )
  const [vaultOverride, setVaultOverride] = useState<VaultModelOverridePatch | null>(null)
  const [activeVaultName, setActiveVaultName] = useState<string>('')
  const [editScope, setEditScope] = useState<'global' | 'vault'>('global')
  const [activeSelector, setActiveSelector] = useState<ModelSelectorKey | null>(null)

  const displayModels = useMemo(
    () =>
      editScope === 'vault'
        ? resolveEffectiveGlobalModels(globalBaseModels, vaultOverride)
        : globalBaseModels,
    [editScope, globalBaseModels, vaultOverride]
  )

  const vaultOverrideCount = useMemo(() => {
    if (!vaultOverride) return 0
    const slots: MobileOverridableSlot[] = ['summary', 'dialogue', 'graph', 'naming']
    return slots.filter((slot) => hasVaultModelSlotOverride(vaultOverride, slot)).length
  }, [vaultOverride])

  const hasAnyVaultOverride = hasAnyVaultModelOverride(vaultOverride)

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

  const loadConfig = useCallback(async () => {
    if (!dbReady || !services) return
    try {
      const [providerList, globalModelsConfig, vaultEntry] = await Promise.all([
        services.settingsManager.get<AIProviderConfig[]>('ai_providers'),
        services.settingsManager.getGlobal<GlobalModelsConfig>('global_models'),
        services.settingsManager.getVaultOverride()
      ])
      const resolvedProviders = providerList || []
      setProviders(resolvedProviders)
      setGlobalBaseModels({
        ...getDefaultGlobalModels(),
        ...(globalModelsConfig || {})
      })
      setVaultOverride(vaultEntry?.global_models ?? null)
      setActiveVaultName(services.vaultService.getActiveVault()?.name ?? '')

      if (!consumeAiModelsEmbeddingFocus()) return
      setEditScope('global')
      toast.showInfo(t('memory.readiness_need_embedding', '需要先配置嵌入模型'))
      const filtered = buildFilteredProviders(resolvedProviders, true)
      if (filtered.length === 0) {
        toast.showWarning(t('settings.no_models_available'))
        return
      }
      setActiveSelector('globalEmbedding')
    } catch (e) {
      console.warn('Load models config failed', e)
    }
  }, [dbReady, services, t, toast])

  useEffect(() => {
    void loadConfig()
  }, [loadConfig, vaultRevision])

  useFocusEffect(
    useCallback(() => {
      void loadConfig()
    }, [loadConfig])
  )

  const activeFieldMeta = activeSelector
    ? MODEL_FIELD_META.find((f) => f.key === activeSelector)
    : null

  const switcherProviders = useMemo(() => {
    if (!activeFieldMeta) return []
    return buildFilteredProviders(providers, activeFieldMeta.forEmbedding)
  }, [providers, activeFieldMeta])

  const openSelector = (fieldKey: ModelSelectorKey, forEmbedding: boolean) => {
    if (editScope === 'vault' && forEmbedding) {
      setEditScope('global')
      toast.showInfo(
        t('ai_config.embedding_global_only_toast', 'Embedding 向量模型为全库共用，已切换至全局默认')
      )
      return
    }
    const filtered = buildFilteredProviders(providers, forEmbedding)
    if (filtered.length === 0) {
      toast.showWarning(t('settings.no_models_available'))
      return
    }
    setActiveSelector(fieldKey)
  }

  const handleClearSlotOverride = async (slot: MobileOverridableSlot) => {
    if (!services || !dbReady) return
    try {
      const updated = await services.settingsManager.clearVaultModelSlotOverride(slot)
      setVaultOverride(updated?.global_models ?? null)
      toast.showSuccess(t('ai_config.slot_reset_success', '已恢复跟随全局默认'))
    } catch {
      toast.showError(t('common.errors.save_failed'))
    }
  }

  const handleClearAllOverrides = async () => {
    if (!services || !dbReady) return
    try {
      await services.settingsManager.clearVaultAllModelOverrides()
      setVaultOverride(null)
      toast.showSuccess(t('ai_config.slot_reset_success', '已恢复跟随全局默认'))
    } catch {
      toast.showError(t('common.errors.save_failed'))
    }
  }

  const handleSelectModel = async (
    providerId: string,
    modelId: string,
    effort?: ReasoningEffortSetting
  ) => {
    const selectorKey = activeSelector
    if (!selectorKey || !services || !dbReady) return

    const slot = selectorReasoningSlot(selectorKey)
    if (editScope === 'vault' && slot) {
      try {
        const updated = await services.settingsManager.setVaultModelSlotOverride(
          slot,
          providerId,
          modelId,
          { reasoningEffort: effort }
        )
        setVaultOverride(updated?.global_models ?? null)
        toast.showSuccess(t('ai_config.vault_models_updated', '当前小窝模型已更新'))
      } catch {
        toast.showError(t('common.errors.save_failed'))
      } finally {
        setActiveSelector(null)
      }
      return
    }

    const providerKey = `${selectorKey}ProviderId` as keyof GlobalModelsConfig
    const modelKey = `${selectorKey}ModelId` as keyof GlobalModelsConfig

    const latestConfig =
      (await services.settingsManager.getGlobal<GlobalModelsConfig>('global_models')) ||
      getDefaultGlobalModels()

    let embeddingRollbackConfig:
      | {
          globalEmbeddingProviderId: string
          globalEmbeddingModelId: string
          globalEmbeddingDimension: number
        }
      | undefined

    if (selectorKey === 'globalEmbedding') {
      const currentProvider = latestConfig.globalEmbeddingProviderId
      const currentModel = latestConfig.globalEmbeddingModelId
      const isSwitching =
        isConfiguredProviderId(currentProvider) &&
        isConfiguredDialogueModelId(currentModel) &&
        (currentProvider !== providerId || currentModel !== modelId)

      if (isSwitching) {
        const confirmed = await dialog.confirm(t('agent.rag.migration_switch_warning_content'), {
          title: t('agent.rag.migration_switch_warning_title')
        })
        if (!confirmed) {
          setActiveSelector(null)
          return
        }
        embeddingRollbackConfig = {
          globalEmbeddingProviderId: String(currentProvider || ''),
          globalEmbeddingModelId: String(currentModel || ''),
          globalEmbeddingDimension: Number(latestConfig.globalEmbeddingDimension || 0)
        }
      }
    }

    const updatedReasoningEffort =
      slot && effort
        ? setReasoningEffortForSlot(latestConfig.reasoningEffortBySlot, slot, effort)
        : latestConfig.reasoningEffortBySlot

    const newConfig: GlobalModelsConfig = {
      ...latestConfig,
      [providerKey]: providerId,
      [modelKey]: modelId,
      ...(embeddingRollbackConfig ? { globalEmbeddingDimension: 0 } : {}),
      reasoningEffortBySlot: updatedReasoningEffort
    }

    try {
      await services.settingsManager.set('global_models', newConfig)
      setGlobalBaseModels(newConfig)

      if (selectorKey === 'globalEmbedding') {
        const rag =
          (await services.settingsManager.get<RagConfig>('rag_config')) ||
          ({} as Partial<RagConfig>)
        if (rag.ragEnabled === false) {
          await services.settingsManager.set('rag_config', { ...rag, ragEnabled: true })
        }
        if (embeddingRollbackConfig) {
          triggerBackgroundEmbeddingMigration({
            ragService: services.ragService,
            settingsManager: services.settingsManager,
            rollbackConfig: embeddingRollbackConfig,
            t,
            toast,
            onRollbackApplied: (restored) => setGlobalBaseModels(restored)
          })
        } else {
          try {
            await services.ragService.detectDimension()
          } catch (error) {
            toast.showError(
              error instanceof Error
                ? error.message
                : t('settings.rag.detect_failed', '检测失败，请检查模型配置')
            )
          }
        }
      }

      toast.showSuccess(t('settings.global_models_updated', '全局默认模型已更新'))
    } catch {
      toast.showError(t('common.errors.save_failed'))
    } finally {
      setActiveSelector(null)
    }
  }

  const getModelDisplay = (modelKey: keyof GlobalModelsConfig) => {
    const mid = displayModels[modelKey] as string | undefined
    return isConfiguredDialogueModelId(mid) ? mid!.trim() : t('settings.not_set')
  }

  const cardStyle = useMemo(
    () => ({
      backgroundColor: colors.bgSurface,
      borderRadius: tokens.radius.lg,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: colors.borderSubtle
    }),
    [colors, tokens]
  )

  return (
    <View style={styles.section}>
      {activeVaultName ? (
        <View style={[styles.scopeCard, cardStyle]}>
          <SegmentedControl
            size="small"
            value={editScope}
            options={scopeOptions}
            onChange={(next) => {
              setActiveSelector(null)
              setEditScope(next)
            }}
            accessibilityLabel={t('ai_config.scope_switcher_label', '模型作用域切换')}
          />
          <Text style={[styles.scopeHint, { color: colors.textSecondary }]}>
            {editScope === 'vault'
              ? t(
                  'ai_config.scope_vault_hint',
                  '仅对当前小窝「{{name}}」生效，未单独指定的槽位自动跟随全局默认。Embedding 向量模型为全库共用，请前往「全局默认」修改。',
                  { name: activeVaultName }
                )
              : t(
                  'ai_config.scope_global_hint',
                  '作为所有小窝的默认模型；已在单个小窝中覆写的槽位会优先使用该小窝配置。'
                )}
          </Text>
          {editScope === 'vault' && hasAnyVaultOverride ? (
            <View style={styles.scopeResetRow}>
              <Button size="sm" variant="outlined" onPress={() => void handleClearAllOverrides()}>
                {t('ai_config.reset_all_vault_overrides', '全部恢复跟随全局')}
              </Button>
            </View>
          ) : null}
        </View>
      ) : null}

      {MODEL_FIELD_META.map((field) => {
        const displayProviderKey = `${field.key}ProviderId` as keyof GlobalModelsConfig
        const displayModelKey = `${field.key}ModelId` as keyof GlobalModelsConfig
        const providerId = String(displayModels[displayProviderKey] ?? '')
        const isSet = Boolean(
          isConfiguredProviderId(providerId) &&
          isConfiguredDialogueModelId(displayModels[displayModelKey] as string)
        )
        const selectedProvider = isSet ? providers.find((p) => p.id === providerId) : undefined
        const slot = selectorReasoningSlot(field.key)
        const effortLabel = slot
          ? formatReasoningEffortLabel(
              resolveReasoningEffortForSlot(displayModels.reasoningEffortBySlot, slot)
            )
          : null
        const displayModelText = effortLabel
          ? `${getModelDisplay(displayModelKey)} · ${effortLabel}`
          : getModelDisplay(displayModelKey)
        const presentation = resolveMobileModelSlotPresentation({
          editScope,
          forEmbedding: field.forEmbedding,
          isSet,
          hasSlotOverride: slot !== null && hasVaultModelSlotOverride(vaultOverride, slot)
        })

        return (
          <AIModelSlotCard
            key={field.key}
            icon={field.icon}
            label={t(field.labelKey)}
            tooltip={t(field.tooltipKey)}
            forEmbedding={field.forEmbedding}
            cardStyle={cardStyle}
            isSet={isSet}
            providerId={providerId}
            providerType={selectedProvider?.type}
            displayModelText={displayModelText}
            presentation={presentation}
            onPressSelector={() => openSelector(field.key, field.forEmbedding)}
            onEditInGlobal={() => {
              setActiveSelector(null)
              setEditScope('global')
            }}
            onResetToGlobal={slot ? () => void handleClearSlotOverride(slot) : undefined}
          />
        )
      })}

      <ModelSwitcher
        isOpen={activeSelector !== null}
        onClose={() => setActiveSelector(null)}
        providers={switcherProviders}
        currentProviderId={
          activeSelector
            ? (displayModels[`${activeSelector}ProviderId` as keyof GlobalModelsConfig] as string)
            : null
        }
        currentModelId={
          activeSelector
            ? (displayModels[`${activeSelector}ModelId` as keyof GlobalModelsConfig] as string)
            : null
        }
        onSelect={handleSelectModel}
        onManageProviders={() => router.push('/settings/ai-services')}
        showReasoningPanel={Boolean(activeSelector && selectorReasoningSlot(activeSelector))}
        reasoningEffort={
          activeSelector && selectorReasoningSlot(activeSelector)
            ? resolveReasoningEffortForSlot(
                displayModels.reasoningEffortBySlot,
                selectorReasoningSlot(activeSelector) ?? 'dialogue'
              )
            : 'auto'
        }
      />
    </View>
  )
}
