import { ipcMain } from 'electron'
import {
  AIProviderConfig,
  GlobalModelsConfig,
  fetchTtsProviderModels,
  isTtsProviderId,
  logger,
  resolveEnabledModelPool,
  resolveProviderBaseUrl,
  resolveProviderDisplayName,
  type ModelReasoningSlot,
  type ReasoningEffortSetting,
  type VaultOverridableModelSlot
} from '@baishou/shared'
import { AIProviderRegistry } from '@baishou/ai'
import { settingsManager } from './settings.ipc'
import {
  patchProviderConfigInStore,
  type ProviderConfigPatch
} from '../services/ai-provider-config.util'

const knownSystemIds = [
  'openai',
  'anthropic',
  'gemini',
  'deepseek',
  'kimi',
  'ollama',
  'siliconflow',
  'openrouter',
  'opencodego',
  'dashscope',
  'doubao',
  'grok',
  'mistral',
  'lmstudio',
  'zhipu',
  'stepfun',
  'hunyuan',
  'minimax',
  'vertexai',
  'vercel',
  'xiaomimimo'
]

function withResolvedProviderBaseUrl(
  config: AIProviderConfig,
  tempKey?: string,
  tempUrl?: string
): AIProviderConfig {
  const clone = { ...config }
  if (tempKey !== undefined) {
    clone.apiKey = tempKey
  }
  const urlInput = tempUrl !== undefined ? tempUrl : clone.baseUrl
  clone.baseUrl = resolveProviderBaseUrl(clone.id, clone.type, urlInput)
  return clone
}

async function loadTtsModelsIpc(providerId: string, apiKey = '', baseUrl = ''): Promise<string[]> {
  try {
    return await fetchTtsProviderModels(providerId, apiKey, baseUrl)
  } catch (error) {
    logger.error('[TTS] Fetch models failed:', error instanceof Error ? error : String(error))
    throw error
  }
}

export async function getAutoFixedProviders(): Promise<AIProviderConfig[]> {
  const providers = (await settingsManager.get<AIProviderConfig[]>('ai_providers')) || []
  let needsSave = false

  for (const p of providers) {
    const lowerId = p.id.toLowerCase()
    if (knownSystemIds.includes(lowerId)) {
      if (p.type === 'custom' || !p.type || p.type !== lowerId) {
        p.type = lowerId as any
        p.isSystem = true
        needsSave = true
      }
    }
  }

  if (needsSave) {
    await settingsManager.set('ai_providers', providers)
  }
  return providers.filter((p) => !isTtsProviderId(p.id))
}

/**
 * 注册与模型提供商、AI模型选择及连接测试相关的 IPC 通道
 */
export function registerSettingsModelsIPC() {
  ipcMain.handle('settings:get-providers', async () => {
    return await getAutoFixedProviders()
  })

  const pruneGlobalModels = async (providers: AIProviderConfig[]) => {
    const globalModels = await settingsManager.getGlobal<GlobalModelsConfig>('global_models')
    if (globalModels) {
      let changed = false
      const isValid = (pId: string, mId: string) => {
        if (!pId || !mId) return true
        const prov = providers.find((p) => p.id === pId && p.isEnabled)
        if (!prov) return false
        if (prov.enabledModels && !prov.enabledModels.includes(mId)) return false
        return true
      }

      if (!isValid(globalModels.globalDialogueProviderId, globalModels.globalDialogueModelId)) {
        globalModels.globalDialogueProviderId = ''
        globalModels.globalDialogueModelId = ''
        changed = true
      }
      if (
        !isValid(globalModels.globalGraphProviderId || '', globalModels.globalGraphModelId || '')
      ) {
        globalModels.globalGraphProviderId = ''
        globalModels.globalGraphModelId = ''
        changed = true
      }
      if (!isValid(globalModels.globalNamingProviderId, globalModels.globalNamingModelId)) {
        globalModels.globalNamingProviderId = ''
        globalModels.globalNamingModelId = ''
        changed = true
      }
      if (!isValid(globalModels.globalSummaryProviderId, globalModels.globalSummaryModelId)) {
        globalModels.globalSummaryProviderId = ''
        globalModels.globalSummaryModelId = ''
        changed = true
      }
      if (!isValid(globalModels.globalEmbeddingProviderId, globalModels.globalEmbeddingModelId)) {
        globalModels.globalEmbeddingProviderId = ''
        globalModels.globalEmbeddingModelId = ''
        changed = true
      }
      // TTS 配置独立于 ai_providers，不在此处裁剪

      if (changed) {
        await settingsManager.set('global_models', globalModels)
      }
    }

    await settingsManager.pruneInvalidVaultModelOverrides(providers)
  }

  ipcMain.handle('settings:set-providers', async (_, providers: AIProviderConfig[]) => {
    await settingsManager.set('ai_providers', providers)
    await pruneGlobalModels(providers)
    return true
  })

  ipcMain.handle(
    'settings:patch-provider',
    async (_, providerId: string, updates: ProviderConfigPatch) => {
      const providers = await getAutoFixedProviders()
      const { providers: nextProviders, provider } = patchProviderConfigInStore(
        providers,
        providerId,
        updates
      )
      await settingsManager.set('ai_providers', nextProviders)
      await pruneGlobalModels(nextProviders)
      return provider
    }
  )

  ipcMain.handle('settings:get-global-models', async () => {
    return (await settingsManager.get<GlobalModelsConfig>('global_models')) || null
  })

  ipcMain.handle('settings:get-global-models-base', async () => {
    return (await settingsManager.getGlobal<GlobalModelsConfig>('global_models')) || null
  })

  ipcMain.handle('settings:set-global-models', async (_, config: GlobalModelsConfig) => {
    await settingsManager.set('global_models', config)
    return true
  })

  ipcMain.handle('settings:patch-global-models', async (_, patch: Partial<GlobalModelsConfig>) => {
    await settingsManager.patchGlobalModels(patch)
    return (await settingsManager.get<GlobalModelsConfig>('global_models')) || null
  })

  ipcMain.handle('settings:get-vault-model-override', async (_, vaultId?: string | null) => {
    const entry = await settingsManager.getVaultOverride(vaultId)
    return entry?.global_models ?? null
  })

  ipcMain.handle(
    'settings:set-vault-model-slot-override',
    async (
      _,
      payload: {
        slot: VaultOverridableModelSlot
        providerId: string
        modelId: string
        reasoningEffort?: ReasoningEffortSetting
        vaultId?: string | null
      }
    ) => {
      const entry = await settingsManager.setVaultModelSlotOverride(
        payload.slot,
        payload.providerId,
        payload.modelId,
        { reasoningEffort: payload.reasoningEffort, vaultId: payload.vaultId }
      )
      return {
        vaultOverride: entry?.global_models ?? null,
        effectiveGlobalModels:
          (await settingsManager.get<GlobalModelsConfig>('global_models')) || null
      }
    }
  )

  ipcMain.handle(
    'settings:set-vault-model-reasoning-effort',
    async (
      _,
      payload: {
        slot: ModelReasoningSlot
        effort: ReasoningEffortSetting
        vaultId?: string | null
      }
    ) => {
      const entry = await settingsManager.setVaultModelSlotReasoningEffort(
        payload.slot,
        payload.effort,
        payload.vaultId
      )
      return {
        vaultOverride: entry?.global_models ?? null,
        effectiveGlobalModels:
          (await settingsManager.get<GlobalModelsConfig>('global_models')) || null
      }
    }
  )

  ipcMain.handle(
    'settings:clear-vault-model-slot-override',
    async (_, payload: { slot: VaultOverridableModelSlot; vaultId?: string | null }) => {
      const entry = await settingsManager.clearVaultModelSlotOverride(payload.slot, payload.vaultId)
      return {
        vaultOverride: entry?.global_models ?? null,
        effectiveGlobalModels:
          (await settingsManager.get<GlobalModelsConfig>('global_models')) || null
      }
    }
  )

  ipcMain.handle('settings:clear-vault-all-model-overrides', async (_, vaultId?: string | null) => {
    await settingsManager.clearVaultAllModelOverrides(vaultId)
    return {
      vaultOverride: null,
      effectiveGlobalModels:
        (await settingsManager.get<GlobalModelsConfig>('global_models')) || null
    }
  })

  ipcMain.handle('settings:add-custom-provider', async (_, input: Partial<AIProviderConfig>) => {
    const providers = await getAutoFixedProviders()
    const maxSort = providers.reduce((max, p) => Math.max(max, p.sortOrder || 0), 0)
    const newProvider: AIProviderConfig = {
      id: `custom_${Date.now()}`,
      name: input.name || 'Custom Provider',
      type: input.type || 'openai',
      baseUrl: input.baseUrl || '',
      apiKey: input.apiKey || '',
      isSystem: false,
      isEnabled: true,
      sortOrder: maxSort + 1,
      enabledModels: [],
      ...input
    } as any
    providers.push(newProvider)
    await settingsManager.set('ai_providers', providers)
    return newProvider
  })

  ipcMain.handle('settings:delete-provider', async (_, providerId: string) => {
    const providers = await getAutoFixedProviders()
    const idx = providers.findIndex((p) => p.id === providerId)
    if (idx < 0) throw new Error('Provider not found')
    if (providers[idx].isSystem) throw new Error('Cannot delete system provider')
    providers.splice(idx, 1)
    await settingsManager.set('ai_providers', providers)
    await pruneGlobalModels(providers)
    return true
  })

  ipcMain.handle('settings:reorder-providers', async (_, orderedIds: string[]) => {
    const providers = await getAutoFixedProviders()

    orderedIds.forEach((id, index) => {
      const p = providers.find((pp) => pp.id === id)
      if (p) {
        p.sortOrder = index
      } else {
        providers.push({
          id,
          name: resolveProviderDisplayName(id),
          type: id as any,
          isSystem: true,
          isEnabled: false,
          sortOrder: index,
          apiKey: '',
          baseUrl: '',
          models: [],
          enabledModels: [],
          defaultDialogueModel: '',
          defaultNamingModel: ''
        } as AIProviderConfig)
      }
    })

    await settingsManager.set('ai_providers', providers)
    return true
  })

  ipcMain.handle(
    'settings:test-connection',
    async (_, providerId: string, tempKey?: string, tempUrl?: string, testModelId?: string) => {
      const providers = await getAutoFixedProviders()
      let config = providers.find((p) => p.id === providerId)
      if (!config) {
        config = {
          id: providerId,
          type: providerId as any,
          name: resolveProviderDisplayName(providerId),
          apiKey: '',
          baseUrl: '',
          isSystem: true,
          isEnabled: false,
          models: [],
          enabledModels: [],
          defaultDialogueModel: '',
          defaultNamingModel: '',
          sortOrder: 999
        } as AIProviderConfig
      }

      const clone = withResolvedProviderBaseUrl(config, tempKey, tempUrl)

      // @ts-ignore
      const registry = AIProviderRegistry.getInstance()
      const provider = registry.createProviderInstance(clone)
      if (!provider) throw new Error('Provider instance creation failed')
      await provider.testConnection(testModelId)
      return { success: true }
    }
  )

  ipcMain.handle(
    'settings:fetch-models',
    async (_, providerId: string, tempKey?: string, tempUrl?: string) => {
      if (isTtsProviderId(providerId)) return loadTtsModelsIpc(providerId, tempKey, tempUrl)
      const providers = await getAutoFixedProviders()
      let config = providers.find((p) => p.id === providerId)
      if (!config) {
        config = {
          id: providerId,
          type: providerId as any,
          name: resolveProviderDisplayName(providerId),
          apiKey: '',
          baseUrl: '',
          isSystem: true,
          isEnabled: false,
          models: [],
          enabledModels: [],
          defaultDialogueModel: '',
          defaultNamingModel: '',
          sortOrder: 999
        } as AIProviderConfig
      }

      const clone = withResolvedProviderBaseUrl(config, tempKey, tempUrl)

      // @ts-ignore
      const registry = AIProviderRegistry.getInstance()
      const provider = registry.createProviderInstance(clone)
      if (!provider) throw new Error('Provider instance creation failed')

      const models = await provider.fetchAvailableModels()
      return models
    }
  )

  ipcMain.handle('settings:get-all-available-models', async () => {
    const providers = await getAutoFixedProviders()
    return providers
      .filter((p: any) => (p.isEnabled !== undefined ? Boolean(p.isEnabled) : Boolean(p.isActive)))
      .map((p: any) => ({
        providerId: p.id,
        providerName: p.name,
        models: resolveEnabledModelPool(p)
      }))
      .filter((p) => p.models.length > 0)
  })
}
