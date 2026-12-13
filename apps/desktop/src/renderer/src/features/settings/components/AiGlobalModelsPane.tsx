import React, { useCallback, useEffect, useState } from 'react'
import {
  isTtsProviderId,
  type GlobalModelsConfig,
  type ModelReasoningSlot,
  type ReasoningEffortSetting,
  type VaultModelOverridePatch
} from '@baishou/shared'
import {
  AIGlobalModelsView,
  AgentBehaviorSettingsCard,
  useToast,
  type OverridableDesktopModelSlot
} from '@baishou/ui'
import { useTranslation } from 'react-i18next'
import { showMigrationResultToast } from '../hooks/migration-result-toast'
import { useSettingsScopeNavigation } from '../hooks/useSettingsScopeNavigation'

export const AiGlobalModelsPane: React.FC<{ settings: any }> = ({ settings }) => {
  const { t } = useTranslation()
  const toast = useToast()
  const settingsNav = useSettingsScopeNavigation()

  const [activeVaultName, setActiveVaultName] = useState<string | null>(null)
  const [globalModelsBase, setGlobalModelsBase] = useState<GlobalModelsConfig | null>(null)
  const [vaultModelOverride, setVaultModelOverride] = useState<VaultModelOverridePatch | null>(null)

  const refreshVaultScopeModels = useCallback(async () => {
    try {
      const api = (window as any).api
      const [activeVault, baseModels, overridePatch] = await Promise.all([
        api?.vault?.getActive?.(),
        api?.settings?.getGlobalModelsBase?.(),
        api?.settings?.getVaultModelOverride?.()
      ])
      setActiveVaultName(activeVault?.name ?? null)
      setGlobalModelsBase(baseModels ?? null)
      setVaultModelOverride(overridePatch ?? null)
    } catch (e) {
      console.warn('[AiGlobalModelsPane] load vault model override failed:', e)
    }
  }, [])

  useEffect(() => {
    let cancelled = false
    void (async () => {
      try {
        const api = (window as any).api
        const [activeVault, baseModels, overridePatch] = await Promise.all([
          api?.vault?.getActive?.(),
          api?.settings?.getGlobalModelsBase?.(),
          api?.settings?.getVaultModelOverride?.()
        ])
        if (cancelled) return
        setActiveVaultName(activeVault?.name ?? null)
        setGlobalModelsBase(baseModels ?? null)
        setVaultModelOverride(overridePatch ?? null)
      } catch (e) {
        console.warn('[AiGlobalModelsPane] load vault model override failed:', e)
      }
    })()
    return () => {
      cancelled = true
    }
  }, [settings.globalModels, settings.providers])

  const providerRecord = React.useMemo(() => {
    const rec: Record<string, any> = {}
    if (Array.isArray(settings.providers)) {
      settings.providers.forEach((p: any) => {
        if (isTtsProviderId(p.id)) return
        rec[p.id] = {
          providerId: p.id,
          name: p.name,
          type: p.type,
          enabled: p.isEnabled,
          apiKey: p.apiKey,
          apiBaseUrl: p.baseUrl,
          models: p.models,
          enabledModels: p.enabledModels
        }
      })
    }
    return rec
  }, [settings.providers])

  const handleGlobalChange = useCallback(
    async (config: GlobalModelsConfig) => {
      setGlobalModelsBase(config)
      await settings.setGlobalModels(config)
      await settings.reloadConfigKeys?.(['globalModels'])
      await refreshVaultScopeModels()
    },
    [refreshVaultScopeModels, settings]
  )

  const handleSetVaultSlotOverride = useCallback(
    async (slot: OverridableDesktopModelSlot, providerId: string, modelId: string) => {
      const res = await (window as any).api?.settings?.setVaultModelSlotOverride?.({
        slot,
        providerId,
        modelId
      })
      setVaultModelOverride(res?.vaultOverride ?? null)
      await settings.reloadConfigKeys?.(['globalModels'])
    },
    [settings]
  )

  const handleSetVaultReasoningEffort = useCallback(
    async (slot: ModelReasoningSlot, effort: ReasoningEffortSetting) => {
      const res = await (window as any).api?.settings?.setVaultModelReasoningEffort?.({
        slot,
        effort
      })
      setVaultModelOverride(res?.vaultOverride ?? null)
      await settings.reloadConfigKeys?.(['globalModels'])
    },
    [settings]
  )

  const handleClearVaultSlotOverride = useCallback(
    async (slot: OverridableDesktopModelSlot) => {
      const res = await (window as any).api?.settings?.clearVaultModelSlotOverride?.({ slot })
      setVaultModelOverride(res?.vaultOverride ?? null)
      await settings.reloadConfigKeys?.(['globalModels'])
    },
    [settings]
  )

  const handleClearAllVaultOverrides = useCallback(async () => {
    await (window as any).api?.settings?.clearVaultAllModelOverrides?.()
    setVaultModelOverride(null)
    await settings.reloadConfigKeys?.(['globalModels'])
  }, [settings])

  const handleEmbeddingMigrationRequest = useCallback(
    async ({
      rollbackConfig
    }: {
      rollbackConfig: {
        globalEmbeddingProviderId: string
        globalEmbeddingModelId: string
        globalEmbeddingDimension: number
      }
    }) => {
      settingsNav.goRag()
      // Let RAG settings mount so it can subscribe to migration progress events.
      await new Promise<void>((resolve) => {
        requestAnimationFrame(() => resolve())
      })

      try {
        const result = await (window as any).api?.rag?.triggerMigration({ rollbackConfig })
        await settings.loadConfig?.()
        await refreshVaultScopeModels()

        if (result?.aborted) {
          await settings.loadConfig?.()
        }
        showMigrationResultToast(result, t, toast)
        return result?.outcome === 'completed' || result?.completed === true
      } catch (e: any) {
        console.error('Embedding migration failed:', e)
        await settings.loadConfig?.()
        toast.showError(
          t('settings.rag_migration_failed', '向量库迁移失败：{{message}}', {
            message: e?.message || String(e)
          })
        )
        return false
      }
    },
    [t, toast, settings, settingsNav, refreshVaultScopeModels]
  )

  if (!settings.globalModels) {
    return <div className="settings-pane settings-pane-full" />
  }

  return (
    <div className="settings-pane settings-pane-full">
      <AIGlobalModelsView
        config={settings.globalModels}
        globalModelsBase={globalModelsBase}
        activeVaultName={activeVaultName}
        vaultModelOverride={vaultModelOverride}
        availableProviders={providerRecord}
        onChange={handleGlobalChange}
        onSetVaultSlotOverride={handleSetVaultSlotOverride}
        onSetVaultReasoningEffort={handleSetVaultReasoningEffort}
        onClearVaultSlotOverride={handleClearVaultSlotOverride}
        onClearAllVaultOverrides={handleClearAllVaultOverrides}
        onEmbeddingMigrationRequest={handleEmbeddingMigrationRequest}
        onManageProviders={() => settingsNav.goAiServices()}
        footer={
          settings.agentBehaviorConfig ? (
            <AgentBehaviorSettingsCard
              config={settings.agentBehaviorConfig}
              onChange={(config) => settings.setAgentBehaviorConfig(config)}
            />
          ) : null
        }
      />
    </div>
  )
}
