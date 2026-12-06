import React, { useState, useEffect } from 'react'
import { useRouter } from 'expo-router'
import { ModelSwitcher as SharedModelSwitcher } from '@baishou/ui/native'
import {
  filterProvidersForModelSwitcher,
  type AIProviderConfig,
  type ModelSwitcherFilterMode,
  type ReasoningEffortSetting
} from '@baishou/shared'
import type { MockAiProviderModel } from '@baishou/ui/native'
import { useBaishou } from '../providers/BaishouProvider'

interface ModelSwitcherProps {
  isVisible: boolean
  onClose: () => void
  onSelect: (providerId: string, modelId: string, reasoningEffort?: ReasoningEffortSetting) => void
  currentProviderId?: string
  currentModelId?: string
  /** 外部已过滤好的供应商列表；传入后首帧即可识别 provider.type，避免异步加载前空闪 */
  providers?: MockAiProviderModel[]
  /** 对话模型（默认）| embedding | tts | vision */
  filterMode?: ModelSwitcherFilterMode
  /** 是否展示思考强度选择区；对话模式默认开启 */
  showReasoningPanel?: boolean
  reasoningEffort?: ReasoningEffortSetting
  onReasoningEffortChange?: (value: ReasoningEffortSetting) => void
  resolveModelReasoningEffort?: (
    providerId: string,
    modelId: string
  ) => ReasoningEffortSetting | undefined
}

export const ModelSwitcher: React.FC<ModelSwitcherProps> = ({
  filterMode = 'dialogue',
  showReasoningPanel,
  providers: externalProviders,
  ...props
}) => {
  const router = useRouter()
  const { services, dbReady } = useBaishou()
  const [loadedProviders, setLoadedProviders] = useState<MockAiProviderModel[]>([])

  useEffect(() => {
    if (!props.isVisible || !dbReady || !services || externalProviders !== undefined) return
    services.settingsManager
      .get<AIProviderConfig[]>('ai_providers')
      .then((list) => setLoadedProviders(filterProvidersForModelSwitcher(list || [], filterMode)))
      .catch(() => setLoadedProviders([]))
  }, [props.isVisible, dbReady, services, filterMode, externalProviders])

  const effectiveProviders = externalProviders ?? loadedProviders
  const resolvedShowReasoningPanel = showReasoningPanel ?? filterMode === 'dialogue'

  return (
    <SharedModelSwitcher
      isOpen={props.isVisible}
      onClose={props.onClose}
      providers={effectiveProviders}
      currentProviderId={props.currentProviderId || null}
      currentModelId={props.currentModelId || null}
      onSelect={props.onSelect}
      onManageProviders={() => router.push('/settings/ai-services')}
      showReasoningPanel={resolvedShowReasoningPanel}
      reasoningEffort={props.reasoningEffort}
      onReasoningEffortChange={props.onReasoningEffortChange}
      resolveModelReasoningEffort={props.resolveModelReasoningEffort}
    />
  )
}
