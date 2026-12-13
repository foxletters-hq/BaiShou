import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import {
  getReasoningCatalogEpoch,
  listSessionReasoningEffortSettings,
  nextReasoningEffortMap,
  resolveReasoningEffortForSlot,
  resolveReasoningEffortFromMap,
  subscribeReasoningCatalog,
  type GlobalModelsConfig,
  type ReasoningEffortSetting
} from '@baishou/shared'
import {
  loadMobileModelReasoningEffortMap,
  loadMobileSessionReasoningEffort,
  resolveMobileModelReasoningEffort,
  saveMobileSessionReasoningEffort,
  setMobileSessionReasoningEffortMemory,
  syncMobileSessionReasoningEffortOverride
} from '@/src/services/mobile-reasoning-effort-session'
import { useBaishou } from '@/src/providers/BaishouProvider'

export interface SessionReasoningEffortController {
  value: ReasoningEffortSetting
  options: ReasoningEffortSetting[]
  onChange: (next: ReasoningEffortSetting) => void
  /** 在切换模型的同时写入新模型对应的思考强度，避免沿用旧模型 options 闭包误判 */
  applyForModel: (params: {
    providerId: string
    modelId: string
    providerType?: string | null
    effort: ReasoningEffortSetting
  }) => Promise<ReasoningEffortSetting>
  /** 查询指定模型已记忆的思考强度（无记录则回退对话槽位默认档位），供 ModelSwitcher 点选预览 */
  resolveForModel: (providerId: string, modelId: string) => ReasoningEffortSetting
  /** 仅切换模型未显式指定思考强度时，载入新模型记忆档位并同步会话覆盖 */
  syncAfterModelSwitch: (params: {
    providerId: string
    modelId: string
    providerType?: string | null
  }) => Promise<ReasoningEffortSetting>
}

function buildPendingSelectionKey(
  sessionId: string | null,
  providerId: string | null | undefined,
  modelId: string | null | undefined
): string {
  return `${sessionId ?? ''}::${providerId ?? ''}::${modelId ?? ''}`
}

export function useSessionReasoningEffort({
  sessionId,
  providerId,
  providerType,
  modelId,
  globalModels
}: {
  sessionId: string | null
  providerId: string | null
  providerType?: string | null
  modelId: string | null
  globalModels?: GlobalModelsConfig | null
}): SessionReasoningEffortController {
  const { services, dbReady } = useBaishou()
  const epoch = useSyncExternalStore(
    subscribeReasoningCatalog,
    getReasoningCatalogEpoch,
    getReasoningCatalogEpoch
  )
  const [value, setValue] = useState<ReasoningEffortSetting>('auto')
  const modelEffortMapRef = useRef<Record<string, string>>({})
  const dialogueFallbackRef = useRef<ReasoningEffortSetting>('auto')
  const mutationVersionRef = useRef(0)
  const pendingSelectionRef = useRef<{
    key: string
    value: ReasoningEffortSetting
  } | null>(null)

  const options = useMemo(() => {
    void epoch
    return listSessionReasoningEffortSettings(
      modelId || '',
      providerType || providerId || undefined
    )
  }, [epoch, modelId, providerId, providerType])
  const optionKey = options.join('|')
  const providedDialogueFallback =
    globalModels !== undefined
      ? resolveReasoningEffortForSlot(globalModels?.reasoningEffortBySlot, 'dialogue')
      : undefined

  useEffect(() => {
    let cancelled = false
    const capturedVersion = mutationVersionRef.current
    const currentKey = buildPendingSelectionKey(sessionId, providerId, modelId)
    const pending = pendingSelectionRef.current

    if (pending && pending.key === currentKey) {
      pendingSelectionRef.current = null
      const clamped = options.includes(pending.value) ? pending.value : 'auto'
      setValue(clamped)
      setMobileSessionReasoningEffortMemory(clamped)
      return undefined
    }

    void (async () => {
      let fallback: ReasoningEffortSetting = providedDialogueFallback ?? 'auto'
      if (providedDialogueFallback === undefined && dbReady && services) {
        const models = await services.settingsManager.get<GlobalModelsConfig>('global_models')
        fallback = resolveReasoningEffortForSlot(models?.reasoningEffortBySlot, 'dialogue')
      }
      const byModel = await loadMobileModelReasoningEffortMap()
      const next = await loadMobileSessionReasoningEffort(
        sessionId,
        providerId,
        modelId,
        fallback,
        options,
        byModel
      )
      if (cancelled || mutationVersionRef.current !== capturedVersion) return
      dialogueFallbackRef.current = fallback
      modelEffortMapRef.current = byModel
      const clamped = options.includes(next) ? next : 'auto'
      setValue(clamped)
      setMobileSessionReasoningEffortMemory(clamped)
    })()
    return () => {
      cancelled = true
    }
  }, [
    dbReady,
    modelId,
    optionKey,
    options,
    providedDialogueFallback,
    providerId,
    services,
    sessionId
  ])

  const selected = options.includes(value) ? value : 'auto'

  const onChange = useCallback(
    (next: ReasoningEffortSetting) => {
      const nextValue = options.includes(next) ? next : 'auto'
      mutationVersionRef.current += 1
      setValue(nextValue)
      setMobileSessionReasoningEffortMemory(nextValue)
      if (providerId && modelId) {
        modelEffortMapRef.current = nextReasoningEffortMap(
          modelEffortMapRef.current,
          providerId,
          modelId,
          nextValue
        )
      }
      void saveMobileSessionReasoningEffort(sessionId, providerId, modelId, nextValue)
    },
    [modelId, options, providerId, sessionId]
  )

  const applyForModel = useCallback(
    async ({
      providerId: nextProviderId,
      modelId: nextModelId,
      providerType: nextProviderType,
      effort
    }: {
      providerId: string
      modelId: string
      providerType?: string | null
      effort: ReasoningEffortSetting
    }): Promise<ReasoningEffortSetting> => {
      const nextOptions = listSessionReasoningEffortSettings(
        nextModelId,
        nextProviderType || nextProviderId || undefined
      )
      const resolved = nextOptions.includes(effort) ? effort : 'auto'
      mutationVersionRef.current += 1
      const isModelChanging = nextProviderId !== providerId || nextModelId !== modelId
      pendingSelectionRef.current = isModelChanging
        ? {
            key: buildPendingSelectionKey(sessionId, nextProviderId, nextModelId),
            value: resolved
          }
        : null
      setValue(resolved)
      setMobileSessionReasoningEffortMemory(resolved)
      modelEffortMapRef.current = nextReasoningEffortMap(
        modelEffortMapRef.current,
        nextProviderId,
        nextModelId,
        resolved
      )
      await saveMobileSessionReasoningEffort(sessionId, nextProviderId, nextModelId, resolved)
      return resolved
    },
    [modelId, providerId, sessionId]
  )

  const resolveForModel = useCallback(
    (nextProviderId: string, nextModelId: string): ReasoningEffortSetting => {
      const remembered = resolveReasoningEffortFromMap(
        modelEffortMapRef.current,
        nextProviderId,
        nextModelId
      )
      return remembered !== 'auto' ? remembered : dialogueFallbackRef.current
    },
    []
  )

  const syncAfterModelSwitch = useCallback(
    async ({
      providerId: nextProviderId,
      modelId: nextModelId,
      providerType: nextProviderType
    }: {
      providerId: string
      modelId: string
      providerType?: string | null
    }): Promise<ReasoningEffortSetting> => {
      const nextOptions = listSessionReasoningEffortSettings(
        nextModelId,
        nextProviderType || nextProviderId || undefined
      )
      const cachedRemembered = resolveReasoningEffortFromMap(
        modelEffortMapRef.current,
        nextProviderId,
        nextModelId
      )
      const optimisticCandidate =
        cachedRemembered !== 'auto' ? cachedRemembered : dialogueFallbackRef.current
      const optimistic = nextOptions.includes(optimisticCandidate) ? optimisticCandidate : 'auto'

      mutationVersionRef.current += 1
      const capturedVersion = mutationVersionRef.current
      const isModelChanging = nextProviderId !== providerId || nextModelId !== modelId
      pendingSelectionRef.current = isModelChanging
        ? {
            key: buildPendingSelectionKey(sessionId, nextProviderId, nextModelId),
            value: optimistic
          }
        : null
      setValue(optimistic)
      setMobileSessionReasoningEffortMemory(optimistic)

      const resolved = await resolveMobileModelReasoningEffort(
        nextProviderId,
        nextModelId,
        dialogueFallbackRef.current,
        nextOptions
      )
      if (mutationVersionRef.current !== capturedVersion) return resolved
      setValue(resolved)
      await syncMobileSessionReasoningEffortOverride(sessionId, resolved)
      return resolved
    },
    [modelId, providerId, sessionId]
  )

  return useMemo(
    () => ({
      value: selected,
      options,
      onChange,
      applyForModel,
      resolveForModel,
      syncAfterModelSwitch
    }),
    [selected, options, onChange, applyForModel, resolveForModel, syncAfterModelSwitch]
  )
}
