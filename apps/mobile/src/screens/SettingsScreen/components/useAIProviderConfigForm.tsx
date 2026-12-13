import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Keyboard } from 'react-native'
import { useTranslation } from 'react-i18next'
import { useDialog, useNativeToast } from '@baishou/ui/native'
import { AIProviderConfig, ProviderType, parseCustomModelNames } from '@baishou/shared'
import { useBaishou } from '../../../providers/BaishouProvider'
import { ProviderBrandIcon } from './ProviderBrandIcon'
import {
  buildProviderListItems,
  computeSortOrderOnEnable,
  effectiveProviderBaseUrl,
  fetchProviderModelsViaRegistry,
  getChatModelsForTest,
  getProviderConfig,
  mutateProviderSettings,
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

  const hasLoadedModels = Boolean(activeConfig.models?.length)
  const sortSnapshotKey = `${providerId}:${hasLoadedModels ? '1' : '0'}`
  const [prevSortSnapshotKey, setPrevSortSnapshotKey] = useState(sortSnapshotKey)
  const [sortEnabledModels, setSortEnabledModels] = useState<string[]>(
    () => activeConfig.enabledModels || []
  )

  // 仅在切换供应商或首次异步加载出模型列表时同步排序快照；
  // 点击开关启用/禁用模型时保持当前行顺序，避免列表重排跳转到顶部
  let effectiveSortEnabledModels = sortEnabledModels
  if (prevSortSnapshotKey !== sortSnapshotKey) {
    const nextSnapshotModels = activeConfig.enabledModels || []
    setPrevSortSnapshotKey(sortSnapshotKey)
    setSortEnabledModels(nextSnapshotModels)
    effectiveSortEnabledModels = nextSnapshotModels
  }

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

  type ProviderUpdatesInput =
    | Partial<AIProviderConfig>
    | ((
        latestProviders: AIProviderConfig[],
        latestConfig: AIProviderConfig
      ) => Partial<AIProviderConfig> | null)

  const persistProvider = async (
    updatesOrBuilder: ProviderUpdatesInput
  ): Promise<AIProviderConfig[]> => {
    if (!services || !dbReady) {
      const current = savedProvidersRef.current
      const currentConfig = getProviderConfig(current, providerId, providerMeta)
      const updates =
        typeof updatesOrBuilder === 'function'
          ? updatesOrBuilder(current, currentConfig)
          : updatesOrBuilder
      return updates ? patchProviderInList(current, providerId, updates, providerMeta) : current
    }
    const next = await mutateProviderSettings(
      services.settingsManager,
      (latest) => {
        const latestConfig = getProviderConfig(latest, providerId, providerMeta)
        const updates =
          typeof updatesOrBuilder === 'function'
            ? updatesOrBuilder(latest, latestConfig)
            : updatesOrBuilder
        if (!updates) return latest
        return patchProviderInList(latest, providerId, updates, providerMeta)
      },
      { pruneGlobalModels: true }
    )
    savedProvidersRef.current = next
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
      await persistProvider((latest, latestConfig) => {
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
          if (
            providerId === 'openai' &&
            (latestConfig.type === ProviderType.OpenAIResponses ||
              latestConfig.type === ProviderType.OpenAIChat)
          ) {
            updates.type = ProviderType.OpenAI
          }
        } else if (!latestConfig.isEnabled && (trimmedKey.length > 0 || isKeylessLocalProvider)) {
          const items = buildProviderListItems(latest, t)
          updates.isEnabled = true
          updates.sortOrder = computeSortOrderOnEnable(items)
        }
        return updates
      })
      if (isResetSave) {
        pendingResetRef.current = false
        setSortEnabledModels([])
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
      await persistProvider((latest) => {
        const items = buildProviderListItems(latest, t)
        const sortOrder = computeSortOrderOnEnable(items)
        return { isEnabled: enabled, sortOrder }
      })
      return
    }
    await persistProvider({ isEnabled: enabled })
  }

  const handleToggleResponsesProtocol = async (useResponses: boolean) => {
    await persistProvider({
      type: useResponses ? ProviderType.OpenAIResponses : ProviderType.OpenAIChat
    })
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
      let resolvedEnabledModels: string[] = []
      await persistProvider((latest, latestConfig) => {
        const prevModels = latestConfig.models || []
        const prevEnabled = new Set(latestConfig.enabledModels || [])
        const remoteSet = new Set(models)
        const retainedCustom = prevModels.filter((m) => prevEnabled.has(m) && !remoteSet.has(m))
        const mergedModels = [...models, ...retainedCustom]
        const enabledModels = mergedModels.filter((m) => prevEnabled.has(m))
        resolvedEnabledModels = enabledModels
        const shouldEnable = !latestConfig.isEnabled
        const items = shouldEnable ? buildProviderListItems(latest, t) : []
        return {
          models: mergedModels,
          enabledModels,
          apiKey: localApiKey,
          baseUrl,
          ...(shouldEnable ? { isEnabled: true, sortOrder: computeSortOrderOnEnable(items) } : {})
        }
      })
      setSortEnabledModels(resolvedEnabledModels)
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
    const next = await mutateProviderSettings(
      services.settingsManager,
      (latest) => latest.filter((p) => p.id !== providerId),
      { pruneGlobalModels: true }
    )
    savedProvidersRef.current = next
    onProvidersChange(next)
    toast.showSuccess(t('common.delete_success'))
  }

  const sortedDisplayModels = useMemo(() => {
    const models = activeConfig.models || []
    const enabledSet = new Set(effectiveSortEnabledModels)
    const q = modelSearchQuery.trim().toLowerCase()
    return [...models]
      .filter((m) => !q || m.toLowerCase().includes(q))
      .sort((a, b) => {
        const aOn = enabledSet.has(a)
        const bOn = enabledSet.has(b)
        if (aOn !== bOn) return aOn ? -1 : 1
        return a.localeCompare(b)
      })
  }, [activeConfig.models, effectiveSortEnabledModels, modelSearchQuery])

  const visibleModels = useMemo(
    () => sortedDisplayModels.slice(0, modelVisibleCount),
    [sortedDisplayModels, modelVisibleCount]
  )

  const hasMoreModels = modelVisibleCount < sortedDisplayModels.length
  const showAllLoadedHint = !hasMoreModels && sortedDisplayModels.length > MODEL_PAGE_SIZE

  const toggleModelEnabled = async (modelId: string, nextEnabled?: boolean) => {
    await persistProvider((_latest, currentConfig) => {
      const enabled = new Set(currentConfig.enabledModels || [])
      const shouldEnable = nextEnabled ?? !enabled.has(modelId)
      if (shouldEnable) enabled.add(modelId)
      else enabled.delete(modelId)
      return { enabledModels: Array.from(enabled) }
    })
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

    let addedModels: string[] = []
    await persistProvider((_latest, currentConfig) => {
      const currentModels = currentConfig.models || []
      const currentEnabled = new Set(currentConfig.enabledModels || [])

      const modelsToAdd = newModels.filter((m) => !currentModels.includes(m))
      if (!modelsToAdd.length) return null
      addedModels = modelsToAdd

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
      return updates
    })

    if (!addedModels.length) {
      toast.showWarning(t('agent.provider.add_model_exists', '所输入的模型已全部存在于列表中'))
      return
    }
    setSortEnabledModels((prev) => Array.from(new Set([...prev, ...addedModels])))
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

    await persistProvider((_latest, currentConfig) => {
      const nextModels = (currentConfig.models || []).filter((m) => m !== modelId)
      const nextEnabled = (currentConfig.enabledModels || []).filter((m) => m !== modelId)

      const updates: Partial<AIProviderConfig> = {
        models: nextModels,
        enabledModels: nextEnabled
      }
      if (currentConfig.defaultDialogueModel === modelId) {
        updates.defaultDialogueModel = nextEnabled[0] || ''
      }
      return updates
    })
    setSortEnabledModels((prev) => prev.filter((m) => m !== modelId))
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
    handleToggleResponsesProtocol,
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
