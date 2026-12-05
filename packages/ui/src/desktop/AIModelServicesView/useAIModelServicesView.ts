import React, { useState, useEffect, useMemo, useRef, useCallback } from 'react'
import { useSensors, useSensor, PointerSensor } from '@dnd-kit/core'
import { resolveProviderDisplayName } from '@baishou/shared'
import { arrayMove } from '@dnd-kit/sortable'
import { useTranslation } from 'react-i18next'
import { useDialog } from '../Dialog'
import { useToast } from '../Toast/useToast'
import { getProviderIcon } from '../../utils/provider-icons'
import { useTheme } from '../../hooks'
import type { AIModelServicesViewProps } from './ai-model-services.types'
import { useAIModelProviderActions } from './useAIModelProviderActions'
import {
  BASE_KNOWN_PROVIDERS_CONFIG,
  PROVIDER_NAME_I18N_MAP,
  PROVIDER_TYPES
} from './ai-model-services.constants'
import { buildSortedProvidersList, nextLocalProvidersList } from './sorted-providers-list.util'

export function useAIModelServicesView(props: AIModelServicesViewProps) {
  const {
    providers,
    onUpdateProvider,
    onDeleteProvider,
    onReorderProviders,
    onTestConnection,
    onFetchModels
  } = props
  const { t } = useTranslation()
  const dialog = useDialog()
  const toast = useToast()
  const { isDark } = useTheme()

  const BASE_KNOWN_PROVIDERS = useMemo(
    () =>
      BASE_KNOWN_PROVIDERS_CONFIG.map((p) => ({
        ...p,
        name: PROVIDER_NAME_I18N_MAP[p.id] ? t(PROVIDER_NAME_I18N_MAP[p.id], p.name) : p.name,
        iconUrl: getProviderIcon(p.id, isDark)
      })),
    [t, isDark]
  )

  const allProvidersList = useMemo(() => {
    const knownIds = new Set(BASE_KNOWN_PROVIDERS.map((item) => item.id))
    const customIds = Object.keys(providers).filter((id) => !knownIds.has(id))
    return [
      ...BASE_KNOWN_PROVIDERS,
      ...customIds.map((id) => ({
        id,
        name: providers[id]?.name || resolveProviderDisplayName(id),
        iconUrl:
          getProviderIcon(id, isDark) ||
          (providers[id]?.type ? getProviderIcon(providers[id].type!, isDark) : undefined),
        defaultBase: providers[id]?.apiBaseUrl || '',
        isSystem: false,
        sortOrder: providers[id]?.sortOrder ?? 999
      }))
    ]
  }, [BASE_KNOWN_PROVIDERS, providers, isDark])

  const sortedProvidersList = useMemo(
    () => buildSortedProvidersList(allProvidersList, providers),
    [allProvidersList, providers]
  )

  const firstProviderId = sortedProvidersList[0]?.id
  const [selectedProviderId, setSelectedProviderId] = useState<string>(firstProviderId || '')

  const [localFormData, setLocalFormDataState] = useState<{
    baseUrl: string
    apiKey: string
  }>({
    baseUrl: '',
    apiKey: ''
  })

  const [isResetPending, setIsResetPending] = useState(false)
  const isResetPendingRef = useRef(false)

  const setResetPending = useCallback((v: boolean) => {
    isResetPendingRef.current = v
    setIsResetPending(v)
  }, [])

  const setLocalFormData: React.Dispatch<
    React.SetStateAction<{ baseUrl: string; apiKey: string }>
  > = useCallback((action) => {
    setLocalFormDataState((prev) => {
      const next = typeof action === 'function' ? action(prev) : action
      if (next.apiKey.trim().length > 0) {
        isResetPendingRef.current = false
        setIsResetPending(false)
      }
      return next
    })
  }, [])

  const [isObscure, setIsObscure] = useState(true)
  const [isTesting, setIsTesting] = useState(false)
  const [isFetchingModels, setIsFetchingModels] = useState(false)

  const [localProvidersList, setLocalProvidersList] = useState(sortedProvidersList)
  useEffect(() => {
    setLocalProvidersList((prev) => nextLocalProvidersList(prev, sortedProvidersList))
  }, [sortedProvidersList])

  const sensors = useSensors(
    useSensor(PointerSensor, {
      activationConstraint: {
        distance: 8
      }
    })
  )

  const [activeDragId, setActiveDragId] = useState<string | null>(null)

  const handleDragStart = (event: any) => {
    console.log('[Drag Tracking] dnd-kit DragStart:', event.active.id)
    setActiveDragId(event.active.id as string)
  }

  const handleDragEnd = (event: any) => {
    setActiveDragId(null)
    const { active, over } = event
    console.log('[Drag Tracking] dnd-kit DragEnd result:', event)
    if (over && active.id !== over.id) {
      const oldIndex = localProvidersList.findIndex((p) => p.id === active.id)
      const newIndex = localProvidersList.findIndex((p) => p.id === over.id)
      const updatedList = arrayMove(localProvidersList, oldIndex, newIndex)
      setLocalProvidersList(updatedList)

      if (onReorderProviders) {
        console.log(`[Drag Tracking] dnd-kit invoking onReorderProviders with current ordered IDs`)
        onReorderProviders(updatedList.map((x) => x.id))
      }
    }
  }

  const [isAddModalOpen, setIsAddModalOpen] = useState(false)
  const [isTypeDropdownOpen, setIsTypeDropdownOpen] = useState(false)
  const [addModalData, setAddModalData] = useState({
    name: '',
    type: 'openai',
    baseUrl: '',
    modelsText: ''
  })

  const [isTestModalOpen, setIsTestModalOpen] = useState(false)
  const [testModelId, setTestModelId] = useState('')
  const [testModelOptions, setTestModelOptions] = useState<string[]>([])
  const [isTestModelDropdownOpen, setIsTestModelDropdownOpen] = useState(false)

  const activeProviderMeta =
    allProvidersList.find((p) => p.id === selectedProviderId) || allProvidersList[0]
  const activeConfig = providers[selectedProviderId] || {
    providerId: selectedProviderId,
    enabled: false,
    apiKey: '',
    apiBaseUrl: ''
  }

  const hasLoadedModels = Boolean(activeConfig.models?.length)
  const sortSnapshotKey = `${selectedProviderId}:${hasLoadedModels ? '1' : '0'}`
  const [prevSortSnapshotKey, setPrevSortSnapshotKey] = useState(sortSnapshotKey)
  const [delayedEnabledModelsState, setDelayedEnabledModels] = useState<string[]>(
    activeConfig.enabledModels || []
  )

  // 仅在切换供应商或首次异步加载出模型列表时同步排序快照；
  // 用户在当前列表中点击开关启用/禁用模型时保持原位，避免列表重排跳转到顶部
  let delayedEnabledModels = delayedEnabledModelsState
  if (prevSortSnapshotKey !== sortSnapshotKey) {
    const nextSnapshotModels = activeConfig.enabledModels || []
    setPrevSortSnapshotKey(sortSnapshotKey)
    setDelayedEnabledModels(nextSnapshotModels)
    delayedEnabledModels = nextSnapshotModels
  }

  const actions = useAIModelProviderActions({
    t,
    toast,
    dialog,
    providers,
    onUpdateProvider,
    onDeleteProvider,
    onTestConnection,
    onFetchModels,
    selectedProviderId,
    setSelectedProviderId,
    localFormData,
    setLocalFormData,
    isResetPendingRef,
    setResetPending,
    setDelayedEnabledModels,
    activeProviderMeta: activeProviderMeta!,
    activeConfig,
    setIsTesting,
    setIsFetchingModels,
    setIsTestModalOpen,
    setTestModelId,
    setTestModelOptions,
    testModelId,
    setIsAddModalOpen,
    setIsTypeDropdownOpen,
    addModalData,
    setAddModalData,
    firstProviderId,
    localProvidersList,
    BASE_KNOWN_PROVIDERS,
    isDark
  })

  useEffect(() => {
    if (!selectedProviderId && firstProviderId) {
      setSelectedProviderId(firstProviderId)
    }
  }, [firstProviderId, selectedProviderId])

  useEffect(() => {
    setResetPending(false)
  }, [selectedProviderId, setResetPending])

  useEffect(() => {
    if (!selectedProviderId) return
    actions.populateControllers(selectedProviderId)
    // actions 每轮都是新对象，只在供应商变化时回填表单
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedProviderId, providers])

  return {
    t,
    dialog,
    toast,
    providers,
    onUpdateProvider,
    onDeleteProvider,
    onReorderProviders,
    onTestConnection,
    onFetchModels,
    BASE_KNOWN_PROVIDERS,
    PROVIDER_TYPES,
    allProvidersList,
    sortedProvidersList,
    firstProviderId,
    selectedProviderId,
    setSelectedProviderId,
    localFormData,
    setLocalFormData,
    isResetPending,
    isObscure,
    setIsObscure,
    isTesting,
    setIsTesting,
    isFetchingModels,
    setIsFetchingModels,
    localProvidersList,
    setLocalProvidersList,
    sensors,
    activeDragId,
    setActiveDragId,
    handleDragStart,
    handleDragEnd,
    isAddModalOpen,
    setIsAddModalOpen,
    isTypeDropdownOpen,
    setIsTypeDropdownOpen,
    addModalData,
    setAddModalData,
    isTestModalOpen,
    setIsTestModalOpen,
    testModelId,
    setTestModelId,
    testModelOptions,
    setTestModelOptions,
    isTestModelDropdownOpen,
    setIsTestModelDropdownOpen,
    activeProviderMeta,
    activeConfig,
    delayedEnabledModels,
    setDelayedEnabledModels,
    ...actions
  }
}

export type AIModelServicesViewModel = ReturnType<typeof useAIModelServicesView>
