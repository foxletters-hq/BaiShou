import { useCallback, type MutableRefObject } from 'react'
import type { Dispatch, SetStateAction } from 'react'
import type { TFunction } from 'i18next'
import {
  ELEVENLABS_TTS_DEFAULT_VOICE,
  MINIMAX_TTS_DEFAULT_VOICE,
  clampElevenLabsTtsSpeed,
  isMimoVoiceCloneModel,
  validateMimoTtsSettings,
  type TtsVoiceOption
} from '@baishou/shared'
import type {
  TtsProviderConfig,
  ProviderLocalState,
  TTSProviderSettingsProps
} from './tts-provider-settings.types'
import type { useToast } from '../Toast/useToast'

type HandlerDeps = {
  providerType: string
  configs: Record<string, ProviderLocalState>
  testText: string
  defaultMimoVoice: string
  getProviderName: (type: string) => string
  skipAutoSaveRef: MutableRefObject<boolean>
  setConfigs: Dispatch<SetStateAction<Record<string, ProviderLocalState>>>
  setVoicesByProvider: Dispatch<SetStateAction<Record<string, TtsVoiceOption[]>>>
  setIsVoiceDropdownOpen: (v: boolean) => void
  onSaveConfig?: (config: TtsProviderConfig) => Promise<void>
  onTestTts?: TTSProviderSettingsProps['onTestTts']
  onFetchModels?: TTSProviderSettingsProps['onFetchModels']
  onFetchVoices?: TTSProviderSettingsProps['onFetchVoices']
  t: TFunction
  toast: ReturnType<typeof useToast>
  setIsSaving: (v: boolean) => void
  setIsTesting: (v: boolean) => void
  setIsLoadingModels: (v: boolean) => void
  setIsLoadingVoices: (v: boolean) => void
}

function requiresBaseUrl(providerType: string): boolean {
  return (
    providerType === 'openai-tts' || providerType === 'clone-tts' || providerType === 'gpt-sovits'
  )
}

export function buildTtsConfig(
  providerType: string,
  state: ProviderLocalState,
  getProviderName: (type: string) => string,
  defaultMimoVoice: string
): TtsProviderConfig {
  const {
    apiKey,
    baseUrl,
    modelId,
    voice,
    speed,
    responseFormat,
    availableModels,
    refAudioPath,
    refAudioBase64,
    promptText,
    promptLang,
    textLang,
    stream
  } = state
  return {
    id: providerType,
    name: getProviderName(providerType),
    baseUrl: baseUrl.replace(/\/$/, ''),
    apiKey: apiKey.trim(),
    modelId,
    voice:
      providerType === 'mimo-tts' && isMimoVoiceCloneModel(modelId)
        ? ''
        : voice.trim() ||
          (providerType === 'mimo-tts'
            ? defaultMimoVoice
            : providerType === 'minimax-tts'
              ? MINIMAX_TTS_DEFAULT_VOICE
              : providerType === 'elevenlabs-tts'
                ? ELEVENLABS_TTS_DEFAULT_VOICE
                : providerType === 'clone-tts' || providerType === 'gpt-sovits'
                  ? 'default'
                  : 'alloy'),
    speed: providerType === 'elevenlabs-tts' ? clampElevenLabsTtsSpeed(speed) : speed,
    responseFormat,
    availableModels,
    refAudioPath,
    refAudioBase64,
    promptText,
    promptLang,
    textLang,
    stream
  }
}

export function useTTSProviderSettingsHandlers(deps: HandlerDeps) {
  const {
    providerType,
    configs,
    testText,
    defaultMimoVoice,
    getProviderName,
    skipAutoSaveRef,
    setConfigs,
    setVoicesByProvider,
    setIsVoiceDropdownOpen,
    onSaveConfig,
    onTestTts,
    onFetchModels,
    onFetchVoices,
    t,
    toast,
    setIsSaving,
    setIsTesting,
    setIsLoadingModels,
    setIsLoadingVoices
  } = deps

  const persistCurrentConfig = useCallback(
    async (state: ProviderLocalState, options?: { silent?: boolean; successMessage?: string }) => {
      if (!onSaveConfig) return false
      if (!state.baseUrl.trim() && requiresBaseUrl(providerType)) {
        if (!options?.silent) {
          toast.showError(t('tts.settings.base_url_required', '请填写 Base URL'))
        }
        return false
      }
      setIsSaving(true)
      try {
        await onSaveConfig(buildTtsConfig(providerType, state, getProviderName, defaultMimoVoice))
        if (options?.successMessage) {
          toast.showSuccess(options.successMessage)
        } else if (!options?.silent) {
          toast.showSuccess(t('tts.settings.save_success', 'TTS 配置已保存'))
        }
        return true
      } catch (error: unknown) {
        const message = error instanceof Error ? error.message : String(error)
        toast.showError(t('tts.settings.save_failed', '保存失败: ') + message)
        return false
      } finally {
        setIsSaving(false)
      }
    },
    [onSaveConfig, providerType, getProviderName, defaultMimoVoice, t, toast, setIsSaving]
  )

  const handleFetchModels = useCallback(async () => {
    if (!onFetchModels) return
    const state = configs[providerType]
    const trimmedUrl = state.baseUrl.trim()
    if (!trimmedUrl && requiresBaseUrl(providerType)) {
      toast.showError(t('tts.settings.base_url_required', '请填写 Base URL'))
      return
    }
    setIsLoadingModels(true)
    try {
      const models = await onFetchModels(providerType, state.apiKey.trim(), trimmedUrl)
      if (models.length > 0) {
        const currentModelId = state.modelId?.trim()
        const nextModelId =
          currentModelId && models.includes(currentModelId) ? currentModelId : models[0]
        const nextState: ProviderLocalState = {
          ...state,
          availableModels: models,
          modelId: nextModelId,
          ...(providerType === 'clone-tts' || providerType === 'gpt-sovits'
            ? { voice: nextModelId }
            : {})
        }
        skipAutoSaveRef.current = true
        setConfigs((prev) => ({ ...prev, [providerType]: nextState }))
        if (onSaveConfig) {
          await persistCurrentConfig(nextState, {
            silent: true,
            successMessage: t('tts.settings.fetch_models_success', '成功获取模型列表')
          })
        } else {
          toast.showSuccess(t('tts.settings.fetch_models_success', '成功获取模型列表'))
        }
      } else {
        toast.showWarning(t('tts.settings.fetch_models_empty', '未获取到可用模型'))
      }
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : String(error)
      toast.showError(t('tts.settings.fetch_models_failed', '获取模型失败: ') + message)
    } finally {
      setIsLoadingModels(false)
    }
  }, [
    providerType,
    configs,
    onFetchModels,
    onSaveConfig,
    persistCurrentConfig,
    setConfigs,
    t,
    toast,
    setIsLoadingModels,
    skipAutoSaveRef
  ])

  const handleFetchVoices = useCallback(async () => {
    if (!onFetchVoices) return
    const state = configs[providerType]
    const trimmedKey = state.apiKey.trim()
    if (providerType === 'elevenlabs-tts' && !trimmedKey) {
      toast.showError(t('tts.settings.elevenlabs_api_key_required', '请先填写 ElevenLabs API Key'))
      return
    }
    setIsLoadingVoices(true)
    try {
      const voices = await onFetchVoices(providerType, trimmedKey, state.baseUrl.trim())
      if (voices.length > 0) {
        setVoicesByProvider((prev) => ({ ...prev, [providerType]: voices }))
        setIsVoiceDropdownOpen(true)
        const currentVoice = state.voice?.trim()
        if (!currentVoice) {
          const nextState: ProviderLocalState = { ...state, voice: voices[0].id }
          skipAutoSaveRef.current = true
          setConfigs((prev) => ({ ...prev, [providerType]: nextState }))
          if (onSaveConfig) {
            await persistCurrentConfig(nextState, {
              silent: true,
              successMessage: t(
                'tts.settings.fetch_voices_success',
                '已获取 {{count}} 个可用音色',
                {
                  count: voices.length
                }
              )
            })
            return
          }
        }
        toast.showSuccess(
          t('tts.settings.fetch_voices_success', '已获取 {{count}} 个可用音色', {
            count: voices.length
          })
        )
      } else {
        toast.showWarning(t('tts.settings.fetch_voices_empty', '未获取到可用音色'))
      }
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : String(error)
      toast.showError(t('tts.settings.fetch_voices_failed', '获取音色失败: ') + message)
    } finally {
      setIsLoadingVoices(false)
    }
  }, [
    providerType,
    configs,
    onFetchVoices,
    onSaveConfig,
    persistCurrentConfig,
    setConfigs,
    setVoicesByProvider,
    setIsVoiceDropdownOpen,
    t,
    toast,
    setIsLoadingVoices,
    skipAutoSaveRef
  ])

  const handleTest = useCallback(async () => {
    if (!testText.trim()) {
      toast.showError(t('tts.settings.test_text_required', '请输入测试文本'))
      return
    }

    const state = configs[providerType]
    const mimoValidationError = validateMimoTtsSettings(state.modelId || '', {
      refAudioPath: state.refAudioPath,
      refAudioBase64: state.refAudioBase64,
      promptText: state.promptText
    })
    if (mimoValidationError) {
      toast.showError(t(`tts.settings.${mimoValidationError}`))
      return
    }

    setIsTesting(true)
    try {
      const result = await onTestTts?.(
        buildTtsConfig(providerType, configs[providerType], getProviderName, defaultMimoVoice),
        testText.trim()
      )

      if (result?.success && result.audioBase64) {
        const audio = new Audio(`data:audio/${result.format || 'mp3'};base64,${result.audioBase64}`)
        await audio.play()
        toast.showSuccess(t('tts.settings.test_success', '测试成功，正在播放'))
      } else {
        const err = result && 'error' in result ? ` (${(result as { error?: string }).error})` : ''
        toast.showError(t('tts.settings.test_failed', '测试失败') + err)
      }
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : String(error)
      toast.showError(t('tts.settings.test_error', '测试出错: ') + message)
    } finally {
      setIsTesting(false)
    }
  }, [
    providerType,
    configs,
    testText,
    onTestTts,
    getProviderName,
    defaultMimoVoice,
    t,
    toast,
    setIsTesting
  ])

  return { handleFetchModels, handleFetchVoices, handleTest, persistCurrentConfig }
}
