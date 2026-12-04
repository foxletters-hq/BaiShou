import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Keyboard } from 'react-native'
import { useTranslation } from 'react-i18next'
import { useDialog, useNativeToast } from '@baishou/ui/native'
import { AIProviderConfig, GlobalModelsConfig, parseCustomModelNames } from '@baishou/shared'
import { useBaishou } from '../../../providers/BaishouProvider'
import { ProviderBrandIcon } from './ProviderBrandIcon'
import {
  buildAndCacheProviderListItems,
  computeSortOrderOnEnable,
  effectiveProviderBaseUrl,
  fetchProviderModelsViaRegistry,
  getChatModelsForTest,
  getProviderConfig,
  patchProviderInList,
  testProviderConnectionViaRegistry,
  type ProviderListItem
} from '../utils/provider-settings'

const MODEL_PAGE_SIZE = 10

/**
 * AI 供应商配置表单的数据与动作：本地草稿、模型拉取、连接测试和持久化。
 * 组件只负责渲染，避免表单 JSX 与持久化逻辑互相牵连。
 */
export function useAIProviderConfigForm(input: {
  providerId: string
  providerMeta?: ProviderListItem
  savedProviders: AIProviderConfig[]
  onProvidersChange: (next: AIProviderConfig[]) => void
}) {
  const { providerId, providerMeta, savedProviders, onProvidersChange } = input
  const { t } = useTranslation()
  const { services, dbReady } = useBaishou()
  const toast = useNativeToast()
  const dialog = useDialog()

  const [localApiKey, setLocalApiKeyState] = useState('')
  const [localBaseUrl, setLocalBaseUrl] = useState('')
  const [modelSearchQuery, setModelSearchQuery] = useState('')
  const [modelVisibleCount, setModelVisibleCount] = useState(MODEL_PAGE_SIZE)
  const [isTesting, setIsTesting] = useState(false)
  const [isFetching, setIsFetching] = useState(false)
  const savedProvidersRef = useRef(savedProviders)
  const pendingResetRef = useRef(false)

  const setLocalApiKey: React.Dispatch<React.SetStateAction<string>> = useCallback((action) => {
    setLocalApiKeyState((prev) => {
      const next = typeof action === 'function' ? action(prev) : action
      if (next.trim().length > 0) {
        pendingResetRef.current = false
      }
      return next
    })
  }, [])

  useEffect(() => {
    savedProvidersRef.current = savedProviders
  }, [savedProviders])

  useEffect(() => {
    pendingResetRef.current = false
  }, [providerId])

  const activeConfig = useMemo(
    () => getProviderConfig(savedProviders, providerId, providerMeta),
    [savedProviders, providerId, providerMeta]
  )

  useEffect(() => {
    setLocalApiKeyState(activeConfig.apiKey || '')
    setLocalBaseUrl(activeConfig.baseUrl || providerMeta?.defaultBase || '')
    setModelSearchQuery('')
    setModelVisibleCount(MODEL_PAGE_SIZE)
  }, [providerId, activeConfig.apiKey, activeConfig.baseUrl, providerMeta?.defaultBase])

  useEffect(() => {
    setModelVisibleCount(MODEL_PAGE_SIZE)
  }, [providerId, modelSearchQuery, activeConfig.models])

  const isKeylessLocalProvider = useMemo(() => {
    const pType = String(activeConfig.type || '').toLowerCase()
    const pId = String(providerId || '').toLowerCase()
    return pType === 'ollama' || pType === 'lmstudio' || pId === 'ollama' || pId === 'lmstudio'
  }, [activeConfig.type, providerId])

  const pruneGlobalModels = async (providers: AIProviderConfig[]) => {
    if (!services || !dbReady) return
    const globalModels =
      await services.settingsManager.getGlobal<GlobalModelsConfig>('global_models')
    if (globalModels) {
      let changed = false
      const isValid = (pId?: string, mId?: string) => {
        if (!pId || !mId) return true
        const prov = providers.find((p) => p.id === pId && p.isEnabled)
        if (!prov) return false
        if (prov.enabledModels && !prov.enabledModels.includes(mId)) return false
        return true
      }

      const nextGlobal = { ...globalModels }
      if (!isValid(nextGlobal.globalDialogueProviderId, nextGlobal.globalDialogueModelId)) {
        nextGlobal.globalDialogueProviderId = ''
        nextGlobal.globalDialogueModelId = ''
        changed = true
      }
      if (!isValid(nextGlobal.globalGraphProviderId, nextGlobal.globalGraphModelId)) {
        nextGlobal.globalGraphProviderId = ''
        nextGlobal.globalGraphModelId = ''
        changed = true
      }
      if (!isValid(nextGlobal.globalNamingProviderId, nextGlobal.globalNamingModelId)) {
        nextGlobal.globalNamingProviderId = ''
        nextGlobal.globalNamingModelId = ''
        changed = true
      }
      if (!isValid(nextGlobal.globalSummaryProviderId, nextGlobal.globalSummaryModelId)) {
        nextGlobal.globalSummaryProviderId = ''
        nextGlobal.globalSummaryModelId = ''
        changed = true
      }
      if (!isValid(nextGlobal.globalEmbeddingProviderId, nextGlobal.globalEmbeddingModelId)) {
        nextGlobal.globalEmbeddingProviderId = ''
        nextGlobal.globalEmbeddingModelId = ''
        changed = true
      }
      if (changed) {
        await services.settingsManager.set('global_models', nextGlobal)
      }
    }
    await services.settingsManager.pruneInvalidVaultModelOverrides(providers)
  }

  const normalizeBaseUrlOnBlur = (url: string) => {
    if (url.includes('generativelanguage.googleapis.com') && !url.includes('v1')) {
      return url.replace(/\/+$/, '') + '/v1beta'
    }
    return url
  }

  const dismissKeyboardAndNormalizeBaseUrl = (): string => {
    Keyboard.dismiss()
    const normalized = normalizeBaseUrlOnBlur(localBaseUrl)
    if (normalized !== localBaseUrl) {
      setLocalBaseUrl(normalized)
    }
    return normalized
  }

  const persistProvider = async (
    updates: Partial<AIProviderConfig>
  ): Promise<AIProviderConfig[]> => {
    const current = savedProvidersRef.current
    const next = patchProviderInList(current, providerId, updates, providerMeta)
    if (!services || !dbReady) return next
    savedProvidersRef.current = next
    await services.settingsManager.set('ai_providers', next)
    await pruneGlobalModels(next)
    onProvidersChange(next)
    return next
  }

  const handleSaveConfig = async () => {
    const normalizedUrl = dismissKeyboardAndNormalizeBaseUrl()
    const baseUrl = effectiveProviderBaseUrl(
      providerId,
      activeConfig.type,
      normalizedUrl,
      providerMeta?.defaultBase || ''
    )
    try {
      const trimmedKey = localApiKey.trim()
      const isResetSave = pendingResetRef.current && trimmedKey.length === 0
      const updates: Partial<AIProviderConfig> = {
        apiKey: trimmedKey.length === 0 ? '' : localApiKey,
        baseUrl
      }
      if (!trimmedKey && !isKeylessLocalProvider) {
        updates.isEnabled = false
      }
      if (isResetSave) {
        updates.models = []
        updates.enabledModels = []
        updates.defaultDialogueModel = ''
        updates.defaultNamingModel = ''
        updates.isEnabled = false
      } else if (!activeConfig.isEnabled && (trimmedKey.length > 0 || isKeylessLocalProvider)) {
        const items = buildAndCacheProviderListItems(savedProvidersRef.current, t)
        updates.isEnabled = true
        updates.sortOrder = computeSortOrderOnEnable(items)
      }
      await persistProvider(updates)
      if (isResetSave) {
        pendingResetRef.current = false
      }
      toast.showSuccess(t('ai_config.save_success', { id: providerId }))
    } catch (e: unknown) {
      toast.showError(
        e instanceof Error ? e.message : t('ai_config.save_failed', { message: String(e) })
      )
    }
  }

  const handleResetConfig = () => {
    Keyboard.dismiss()
    pendingResetRef.current = true
    setLocalBaseUrl(providerMeta?.defaultBase || '')
    setLocalApiKeyState('')
    toast.showSuccess(t('ai_config.reset_success'))
  }

  const handleToggleEnable = async (enabled: boolean) => {
    if (enabled) {
      const items = buildAndCacheProviderListItems(savedProvidersRef.current, t)
      const sortOrder = computeSortOrderOnEnable(items)
      await persistProvider({ isEnabled: enabled, sortOrder })
      return
    }
    await persistProvider({ isEnabled: enabled })
  }

  const handleFetchModels = async () => {
    const normalizedUrl = dismissKeyboardAndNormalizeBaseUrl()
    if (!localApiKey.trim() && !isKeylessLocalProvider) {
      toast.showWarning(t('ai_config.fill_api_key_hint'))
      return
    }
    const baseUrl = effectiveProviderBaseUrl(
      providerId,
      activeConfig.type,
      normalizedUrl,
      providerMeta?.defaultBase || ''
    )
    setIsFetching(true)
    try {
      const persisted = await persistProvider({ apiKey: localApiKey, baseUrl })
      const config = getProviderConfig(persisted, providerId, providerMeta)
      const models = await fetchProviderModelsViaRegistry(
        { ...config, apiKey: localApiKey, baseUrl },
        localApiKey,
        baseUrl
      )
      // 新获取的模型默认全部关闭，仅保留用户此前已启用的模型；同时保留用户手动配置并启用的模型
      const prevModels = config.models || []
      const prevEnabled = new Set(config.enabledModels || [])
      const remoteSet = new Set(models)
      const retainedCustom = prevModels.filter((m) => prevEnabled.has(m) && !remoteSet.has(m))
      const mergedModels = [...models, ...retainedCustom]
      const enabledModels = mergedModels.filter((m) => prevEnabled.has(m))
      const shouldEnable = !config.isEnabled
      const items = shouldEnable ? buildAndCacheProviderListItems(savedProvidersRef.current, t) : []
      await persistProvider({
        models: mergedModels,
        enabledModels,
        apiKey: localApiKey,
        baseUrl,
        ...(shouldEnable ? { isEnabled: true, sortOrder: computeSortOrderOnEnable(items) } : {})
      })
      toast.showSuccess(t('ai_config.fetch_models_success'))
    } catch (e: unknown) {
      toast.showError(
        e instanceof Error ? e.message : t('ai_config.fetch_models_failed', { e: String(e) })
      )
    } finally {
      setIsFetching(false)
    }
  }

  const runTestConnection = async (testModelId: string, normalizedUrlOverride?: string) => {
    const resolvedInputUrl = normalizedUrlOverride ?? dismissKeyboardAndNormalizeBaseUrl()
    const baseUrl = effectiveProviderBaseUrl(
      providerId,
      activeConfig.type,
      resolvedInputUrl,
      providerMeta?.defaultBase || ''
    )
    setIsTesting(true)
    try {
      const persisted = await persistProvider({ apiKey: localApiKey, baseUrl })
      const config = getProviderConfig(persisted, providerId, providerMeta)
      await testProviderConnectionViaRegistry(
        { ...config, apiKey: localApiKey, baseUrl },
        localApiKey,
        baseUrl,
        testModelId
      )
      toast.showSuccess(t('ai_config.test_connection_success'))
    } catch (e: unknown) {
      toast.showError(
        t('ai_config.test_connection_failed', {
          e: e instanceof Error ? e.message : String(e)
        })
      )
    } finally {
      setIsTesting(false)
    }
  }

  const handleTestConnection = async () => {
    const normalizedUrl = dismissKeyboardAndNormalizeBaseUrl()
    if (!localApiKey.trim() && !isKeylessLocalProvider) {
      toast.showWarning(t('ai_config.fill_api_key_hint'))
      return
    }
    const latestConfig = getProviderConfig(savedProvidersRef.current, providerId, providerMeta)
    const chatModels = getChatModelsForTest(latestConfig)
    if (chatModels.length === 0) {
      toast.showWarning(t('ai_config.no_chat_models_for_test'))
      return
    }
    if (chatModels.length === 1) {
      await runTestConnection(chatModels[0], normalizedUrl)
      return
    }
    const picked = await dialog.choose(
      t('ai_config.test_connection_title', '选择测试模型'),
      chatModels.map((modelId) => ({
        label: modelId,
        value: modelId,
        leading: <ProviderBrandIcon providerId={providerId} size={18} />
      })),
      t('ai_config.test_connection_desc')
    )
    if (picked) await runTestConnection(picked, normalizedUrl)
  }

  const handleDeleteProvider = async () => {
    if (activeConfig.isSystem) {
      toast.showWarning(t('settings.provider_disabled'))
      return
    }
    const providerName = activeConfig.name || providerMeta?.name || providerId
    const confirmed = await dialog.confirm(
      t('agent.provider.delete_confirm', '确定要删除"$name"吗？').replace('$name', providerName),
      {
        title: t('agent.provider.delete_title', '删除供应商'),
        confirmText: t('common.delete'),
        destructive: true
      }
    )
    if (!confirmed || !services || !dbReady) return
    const next = savedProvidersRef.current.filter((p) => p.id !== providerId)
    savedProvidersRef.current = next
    await services.settingsManager.set('ai_providers', next)
    await pruneGlobalModels(next)
    onProvidersChange(next)
    toast.showSuccess(t('common.delete_success'))
  }

  const sortedDisplayModels = useMemo(() => {
    const models = activeConfig.models || []
    const enabledSet = new Set(activeConfig.enabledModels || [])
    const q = modelSearchQuery.trim().toLowerCase()
    return [...models]
      .filter((m) => !q || m.toLowerCase().includes(q))
      .sort((a, b) => {
        const aOn = enabledSet.has(a)
        const bOn = enabledSet.has(b)
        if (aOn !== bOn) return aOn ? -1 : 1
        return a.localeCompare(b)
      })
  }, [activeConfig.models, activeConfig.enabledModels, modelSearchQuery])

  const visibleModels = useMemo(
    () => sortedDisplayModels.slice(0, modelVisibleCount),
    [sortedDisplayModels, modelVisibleCount]
  )

  const hasMoreModels = modelVisibleCount < sortedDisplayModels.length
  const showAllLoadedHint = !hasMoreModels && sortedDisplayModels.length > MODEL_PAGE_SIZE

  const toggleModelEnabled = async (modelId: string, nextEnabled?: boolean) => {
    const currentConfig = getProviderConfig(savedProvidersRef.current, providerId, providerMeta)
    const enabled = new Set(currentConfig.enabledModels || [])
    const shouldEnable = nextEnabled ?? !enabled.has(modelId)
    if (shouldEnable) enabled.add(modelId)
    else enabled.delete(modelId)
    await persistProvider({ enabledModels: Array.from(enabled) })
  }

  const handlePromptAddModel = async () => {
    const rawInput = await dialog.prompt(
      t('agent.provider.add_model_prompt', '请输入模型名称 / ID (多个模型可用逗号分隔)：'),
      '',
      {
        title: t('agent.provider.add_model_title', '手动添加模型'),
        placeholder: t('agent.provider.add_model_placeholder', '请输入模型名称')
      }
    )
    if (!rawInput || typeof rawInput !== 'string') return
    const newModels = parseCustomModelNames(rawInput)
    if (!newModels.length) return

    const currentConfig = getProviderConfig(savedProvidersRef.current, providerId, providerMeta)
    const currentModels = currentConfig.models || []
    const currentEnabled = new Set(currentConfig.enabledModels || [])

    const modelsToAdd = newModels.filter((m) => !currentModels.includes(m))
    if (!modelsToAdd.length) {
      toast.showWarning(t('agent.provider.add_model_exists', '所输入的模型已全部存在于列表中'))
      return
    }

    const nextModels = [...currentModels, ...modelsToAdd]
    for (const m of modelsToAdd) {
      currentEnabled.add(m)
    }
    const nextEnabled = Array.from(currentEnabled)

    const updates: Partial<AIProviderConfig> = {
      models: nextModels,
      enabledModels: nextEnabled
    }
    if (!currentConfig.defaultDialogueModel && nextEnabled.length > 0) {
      updates.defaultDialogueModel = nextEnabled[0]
    }

    await persistProvider(updates)
    toast.showSuccess(t('agent.provider.add_model_success', '已添加并启用模型'))
  }

  const handleDeleteModel = async (modelId: string) => {
    const confirmed = await dialog.confirm(
      t('agent.provider.delete_model_confirm', '确定要删除模型「{{model}}」吗？', {
        model: modelId
      }),
      {
        title: t('agent.provider.delete_model_title', '删除模型'),
        confirmText: t('common.delete'),
        destructive: true
      }
    )
    if (!confirmed) return

    const currentConfig = getProviderConfig(savedProvidersRef.current, providerId, providerMeta)
    const nextModels = (currentConfig.models || []).filter((m) => m !== modelId)
    const nextEnabled = (currentConfig.enabledModels || []).filter((m) => m !== modelId)

    const updates: Partial<AIProviderConfig> = {
      models: nextModels,
      enabledModels: nextEnabled
    }
    if (currentConfig.defaultDialogueModel === modelId) {
      updates.defaultDialogueModel = nextEnabled[0] || ''
    }

    await persistProvider(updates)
    toast.showSuccess(t('agent.provider.delete_model_success', '模型已删除'))
  }

  const loadMoreModels = () => {
    setModelVisibleCount((count) => count + MODEL_PAGE_SIZE)
  }

  return {
    activeConfig,
    localApiKey,
    setLocalApiKey,
    localBaseUrl,
    setLocalBaseUrl,
    modelSearchQuery,
    setModelSearchQuery,
    isTesting,
    isFetching,
    normalizeBaseUrlOnBlur,
    handleSaveConfig,
    handleResetConfig,
    handleToggleEnable,
    handleFetchModels,
    handlePromptAddModel,
    handleDeleteModel,
    handleTestConnection,
    handleDeleteProvider,
    sortedDisplayModels,
    visibleModels,
    hasMoreModels,
    showAllLoadedHint,
    toggleModelEnabled,
    loadMoreModels
  }
}
