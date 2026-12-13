import { useCallback, useState, type MutableRefObject } from 'react'
import type { TFunction } from 'i18next'
import { AIProviderRegistry, generateDiaryTitle } from '@baishou/ai'
import {
  type AIProviderConfig,
  type GlobalModelsConfig,
  formatLocalDate,
  resolveProviderModelSlot,
  resolveReasoningEffortForSlot
} from '@baishou/shared'
import { resolveMobileRuntimeProvider } from '../../services/mobile-companion-stream-host'

export type MobileGenerateDiaryTitleResult =
  | { ok: true; title: string }
  | { ok: false; code: 'EMPTY_CONTENT' | 'NO_MODEL' | 'EMPTY_RESULT' | 'ERROR'; error?: string }

export async function generateMobileDiaryTitle(params: {
  settingsManager: { get: <T>(key: string) => Promise<T | null | undefined> }
  content: string
  dateStr?: string
}): Promise<MobileGenerateDiaryTitleResult> {
  const { settingsManager, content, dateStr } = params
  if (!content.trim()) {
    return { ok: false, code: 'EMPTY_CONTENT' }
  }

  try {
    const [rawProviders, globalModels] = await Promise.all([
      settingsManager.get<AIProviderConfig[]>('ai_providers'),
      settingsManager.get<GlobalModelsConfig>('global_models')
    ])
    const providers = rawProviders || []
    const namingHit = resolveProviderModelSlot(providers, [
      {
        providerId: globalModels?.globalNamingProviderId,
        modelId: globalModels?.globalNamingModelId
      }
    ])
    if (!namingHit) {
      return { ok: false, code: 'NO_MODEL' }
    }

    const providerConfig = providers.find(
      (p) => p.id === namingHit.providerId && p.isEnabled !== false
    )
    if (!providerConfig) {
      return { ok: false, code: 'NO_MODEL' }
    }

    const registry = AIProviderRegistry.getInstance()
    const provider = resolveMobileRuntimeProvider(registry, providerConfig)
    const reasoningEffort = resolveReasoningEffortForSlot(
      globalModels?.reasoningEffortBySlot,
      'naming'
    )

    const title = await generateDiaryTitle({
      provider,
      modelId: namingHit.modelId,
      content,
      dateStr,
      reasoningEffort
    })
    if (!title) {
      return { ok: false, code: 'EMPTY_RESULT' }
    }
    return { ok: true, title }
  } catch (e: unknown) {
    return {
      ok: false,
      code: 'ERROR',
      error: e instanceof Error ? e.message : String(e)
    }
  }
}

export function useMobileDiaryAiTitle(params: {
  settingsManager?: { get: <T>(key: string) => Promise<T | null | undefined> } | null
  flushContent: () => Promise<string>
  selectedDateRef: MutableRefObject<Date>
  onTitleGenerated: (title: string) => void
  t: TFunction
  toast: { showWarning: (msg: string) => void; showError: (msg: string) => void }
}) {
  const { settingsManager, flushContent, selectedDateRef, onTitleGenerated, t, toast } = params
  const [isGeneratingTitle, setIsGeneratingTitle] = useState(false)

  const handleGenerateTitle = useCallback(() => {
    if (isGeneratingTitle || !settingsManager) return
    void (async () => {
      const live = await flushContent()
      if (!live.trim()) {
        toast.showWarning(t('diary.ai_title_empty_content', '先写点正文再让 AI 总结标题吧'))
        return
      }
      setIsGeneratingTitle(true)
      try {
        const res = await generateMobileDiaryTitle({
          settingsManager,
          content: live,
          dateStr: formatLocalDate(selectedDateRef.current)
        })
        if (res.ok) {
          onTitleGenerated(res.title)
          return
        }
        if (res.code === 'NO_MODEL') {
          toast.showWarning(
            t('diary.ai_title_no_model', '请先在设置「全局默认模型」中配置默认命名与日记标题模型')
          )
          return
        }
        toast.showError(res.error || t('diary.ai_title_failed', '生成标题失败，请稍后重试'))
      } finally {
        setIsGeneratingTitle(false)
      }
    })()
  }, [
    flushContent,
    isGeneratingTitle,
    onTitleGenerated,
    selectedDateRef,
    settingsManager,
    t,
    toast
  ])

  return { isGeneratingTitle, handleGenerateTitle }
}
