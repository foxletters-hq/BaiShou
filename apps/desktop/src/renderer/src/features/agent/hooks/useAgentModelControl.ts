import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { getProviderIcon, useReasoningCatalogEpoch, useTheme } from '@baishou/ui'
import {
  getReasoningControlForModel,
  isConfiguredDialogueModelId,
  normalizeReasoningEffortSetting,
  resolveDialogueEffortPreference,
  type ReasoningEffortSetting
} from '@baishou/shared'
import {
  getReasoningEffortForModel,
  setReasoningEffortForModel,
  setSessionReasoningEffortOverride
} from '../reasoning-effort-session'
import {
  buildModelReasoningPreviewMap,
  formatCompactReasoningChipLabel,
  formatReasoningControlPreview
} from '../format-reasoning-control-preview'
import { useDialogueSlotEffort } from '../use-dialogue-slot-effort'

interface UseAgentModelControlParams {
  currentProviderId?: string
  currentModelId?: string
  providers: Array<{ id: string; type?: string; models?: string[]; enabledModels?: string[] }>
  showModelSwitcher: boolean
  setShowModelSwitcher: (open: boolean) => void
  noModelFallbackLabel: string
  defaultEffortLabel?: string
}

export function useAgentModelControl({
  currentProviderId,
  currentModelId,
  providers,
  showModelSwitcher,
  setShowModelSwitcher,
  noModelFallbackLabel,
  defaultEffortLabel
}: UseAgentModelControlParams) {
  const { isDark } = useTheme()
  const modelTriggerRef = useRef<HTMLButtonElement>(null)
  const [modelMenuAnchor, setModelMenuAnchor] = useState<DOMRect | null>(null)

  const providerIconUrl = useMemo(() => {
    if (!currentProviderId || currentProviderId === 'unknown') return undefined
    const providerRecord = providers.find((provider) => provider.id === currentProviderId)
    return (
      getProviderIcon(currentProviderId, isDark) ||
      (providerRecord?.type ? getProviderIcon(providerRecord.type, isDark) : undefined)
    )
  }, [currentProviderId, providers, isDark])

  const noModelSelected = !isConfiguredDialogueModelId(currentModelId)
  const displayModelName = noModelSelected ? noModelFallbackLabel : currentModelId || ''

  const dialogueSlotEffort = useDialogueSlotEffort()
  const [reasoningEffort, setReasoningEffort] = useState<ReasoningEffortSetting>(() =>
    resolveDialogueEffortPreference(
      getReasoningEffortForModel(currentProviderId, currentModelId),
      dialogueSlotEffort
    )
  )
  const [reasoningPreviewTick, setReasoningPreviewTick] = useState(0)

  const reasoningProviderType = useMemo(() => {
    const provider = providers.find((p) => p.id === currentProviderId)
    return provider?.type || currentProviderId || undefined
  }, [currentProviderId, providers])

  const reasoningCatalogEpoch = useReasoningCatalogEpoch()
  const reasoningControl = useMemo(() => {
    void reasoningCatalogEpoch
    return getReasoningControlForModel(currentModelId || '', reasoningProviderType)
  }, [currentModelId, reasoningProviderType, reasoningCatalogEpoch])

  useEffect(() => {
    const next = resolveDialogueEffortPreference(
      getReasoningEffortForModel(currentProviderId, currentModelId),
      dialogueSlotEffort
    )
    setReasoningEffort(next)
    setSessionReasoningEffortOverride(next)
  }, [dialogueSlotEffort, currentProviderId, currentModelId])

  const handleReasoningEffortChange = useCallback(
    (value: ReasoningEffortSetting) => {
      const normalized = normalizeReasoningEffortSetting(value)
      setReasoningEffort(normalized)
      setSessionReasoningEffortOverride(normalized)
      if (currentProviderId && currentModelId) {
        setReasoningEffortForModel(currentProviderId, currentModelId, normalized)
        setReasoningPreviewTick((n) => n + 1)
      }
    },
    [currentProviderId, currentModelId]
  )

  const modelReasoningPreviews = useMemo(
    () => buildModelReasoningPreviewMap(providers),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- tick refreshes after persist
    [providers, reasoningPreviewTick, showModelSwitcher]
  )

  const effortSuffix = formatReasoningControlPreview({
    modelId: currentModelId,
    providerTypeOrId: reasoningProviderType,
    effort: reasoningEffort
  })
  const compactEffortSuffix = formatCompactReasoningChipLabel(effortSuffix, defaultEffortLabel)

  const openModelSwitcher = useCallback(() => {
    setModelMenuAnchor(modelTriggerRef.current?.getBoundingClientRect() ?? null)
    setShowModelSwitcher(true)
  }, [setShowModelSwitcher])

  return {
    modelTriggerRef,
    modelMenuAnchor,
    providerIconUrl,
    noModelSelected,
    displayModelName,
    reasoningEffort,
    reasoningControl,
    modelReasoningPreviews,
    effortSuffix,
    compactEffortSuffix,
    openModelSwitcher,
    handleReasoningEffortChange
  }
}
