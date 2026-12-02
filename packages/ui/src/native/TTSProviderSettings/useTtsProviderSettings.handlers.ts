import { useCallback, type Dispatch, type MutableRefObject, type SetStateAction } from 'react'
import type { TFunction } from 'i18next'
import {
  ELEVENLABS_TTS_DEFAULT_VOICE,
  MIMO_TTS_VOICECLONE_MODEL_ID,
  MINIMAX_TTS_DEFAULT_VOICE,
  clampElevenLabsTtsSpeed,
  isMimoVoiceCloneModel,
  parseRefAudioPick,
  validateMimoTtsSettings,
  type TtsVoiceOption
} from '@baishou/shared'
import type {
  ProviderLocalState,
  TtsProviderConfig,
  TTSProviderSettingsProps
} from './tts-provider-settings.types'

export function requiresBaseUrl(providerId: string): boolean {
  return providerId === 'openai-tts' || providerId === 'clone-tts' || providerId === 'gpt-sovits'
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

interface UseTtsProviderHandlersParams {
  providerType: string
  configs: Record<string, ProviderLocalState>
  setConfigs: Dispatch<SetStateAction<Record<string, ProviderLocalState>>>
  setVoicesByProvider: Dispatch<SetStateAction<Record<string, TtsVoiceOption[]>>>
  updateCurrentConfig: (updates: Partial<ProviderLocalState>) => void
  setIsModelDropdownOpen: Dispatch<SetStateAction<boolean>>
  setIsVoiceDropdownOpen: Dispatch<SetStateAction<boolean>>
  setSaving: Dispatch<SetStateAction<boolean>>
  setTesting: Dispatch<SetStateAction<boolean>>
  setLoadingModels: Dispatch<SetStateAction<boolean>>
  setLoadingVoices: Dispatch<SetStateAction<boolean>>
  skipAutoSaveRef: MutableRefObject<boolean>
  testText: string
  getProviderName: (type: string) => string
  defaultMimoVoice: string
  t: TFunction
  toast: {
    showSuccess: (msg: string) => void
    showError: (msg: string) => void
    showWarning: (msg: string) => void
  }
  onSaveConfig?: TTSProviderSettingsProps['onSaveConfig']
  onFetchModels?: TTSProviderSettingsProps['onFetchModels']
  onFetchVoices?: TTSProviderSettingsProps['onFetchVoices']
  onTestTts?: TTSProviderSettingsProps['onTestTts']
  onPlayTestAudio?: TTSProviderSettingsProps['onPlayTestAudio']
  onPickRefAudio?: TTSProviderSettingsProps['onPickRefAudio']
}

export function useTtsProviderHandlers({
  providerType,
  configs,
  setConfigs,
  setVoicesByProvider,
  updateCurrentConfig,
  setIsModelDropdownOpen,
  setIsVoiceDropdownOpen,
  setSaving,
  setTesting,
  setLoadingModels,
  setLoadingVoices,
  skipAutoSaveRef,
  testText,
  getProviderName,
  defaultMimoVoice,
  t,
  toast,
  onSaveConfig,
  onFetchModels,
  onFetchVoices,
  onTestTts,
  onPlayTestAudio,
  onPickRefAudio
}: UseTtsProviderHandlersParams) {
  const persistCurrentConfig = useCallback(
    async (state: ProviderLocalState, options?: { silent?: boolean; successMessage?: string }) => {
      if (!onSaveConfig) return false
      if (!state.baseUrl.trim() && requiresBaseUrl(providerType)) {
        if (!options?.silent) {
          toast.showError(t('tts.settings.base_url_required'))
        }
        return false
      }
      setSaving(true)
      try {
        await onSaveConfig(buildTtsConfig(providerType, state, getProviderName, defaultMimoVoice))
        if (options?.successMessage) {
          toast.showSuccess(options.successMessage)
        } else if (!options?.silent) {
          toast.showSuccess(t('tts.settings.save_success'))
        }
        return true
      } catch (error: unknown) {
        const message = error instanceof Error ? error.message : String(error)
        toast.showError(t('tts.settings.save_failed') + message)
        return false
      } finally {
        setSaving(false)
      }
    },
    [onSaveConfig, providerType, getProviderName, defaultMimoVoice, t, toast, setSaving]
  )

  const handleFetchModels = useCallback(async () => {
    if (!onFetchModels) return
    const state = configs[providerType]
    const trimmedUrl = state.baseUrl.trim()
    if (!trimmedUrl && requiresBaseUrl(providerType)) {
      toast.showError(t('tts.settings.base_url_required'))
      return
    }
    setLoadingModels(true)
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
            successMessage: t('tts.settings.fetch_models_success')
          })
        } else {
          toast.showSuccess(t('tts.settings.fetch_models_success'))
        }
      } else {
        toast.showWarning(t('tts.settings.fetch_models_empty'))
      }
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : String(error)
      toast.showError(t('tts.settings.fetch_models_failed') + message)
    } finally {
      setLoadingModels(false)
    }
  }, [
    configs,
    providerType,
    onFetchModels,
    onSaveConfig,
    persistCurrentConfig,
    t,
    toast,
    setLoadingModels,
    skipAutoSaveRef,
    setConfigs
  ])

  const handleSelectModel = useCallback(
    (modelId: string) => {
      const updates =
        providerType === 'clone-tts' || providerType === 'gpt-sovits'
          ? { modelId, voice: modelId }
          : providerType === 'mimo-tts' && isMimoVoiceCloneModel(modelId)
            ? { modelId, voice: '', promptText: '' }
            : { modelId }
      const nextState = { ...configs[providerType], ...updates }
      skipAutoSaveRef.current = true
      updateCurrentConfig(updates)
      setIsModelDropdownOpen(false)
      if (onSaveConfig) {
        void persistCurrentConfig(nextState, { silent: true })
      }
    },
    [
      providerType,
      configs,
      updateCurrentConfig,
      onSaveConfig,
      persistCurrentConfig,
      skipAutoSaveRef,
      setIsModelDropdownOpen
    ]
  )

  const handleFetchVoices = useCallback(async () => {
    if (!onFetchVoices) return
    const state = configs[providerType]
    const trimmedKey = state.apiKey.trim()
    if (providerType === 'elevenlabs-tts' && !trimmedKey) {
      toast.showError(t('tts.settings.elevenlabs_api_key_required'))
      return
    }
    setLoadingVoices(true)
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
              successMessage: t('tts.settings.fetch_voices_success', { count: voices.length })
            })
            return
          }
        }
        toast.showSuccess(t('tts.settings.fetch_voices_success', { count: voices.length }))
      } else {
        toast.showWarning(t('tts.settings.fetch_voices_empty'))
      }
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : String(error)
      toast.showError(t('tts.settings.fetch_voices_failed') + message)
    } finally {
      setLoadingVoices(false)
    }
  }, [
    configs,
    providerType,
    onFetchVoices,
    onSaveConfig,
    persistCurrentConfig,
    setConfigs,
    setVoicesByProvider,
    setIsVoiceDropdownOpen,
    t,
    toast,
    setLoadingVoices,
    skipAutoSaveRef
  ])

  const handleSelectVoice = useCallback(
    (voiceId: string) => {
      const nextState = { ...configs[providerType], voice: voiceId }
      skipAutoSaveRef.current = true
      updateCurrentConfig({ voice: voiceId })
      setIsVoiceDropdownOpen(false)
      if (onSaveConfig) {
        void persistCurrentConfig(nextState, { silent: true })
      }
    },
    [
      providerType,
      configs,
      updateCurrentConfig,
      onSaveConfig,
      persistCurrentConfig,
      skipAutoSaveRef,
      setIsVoiceDropdownOpen
    ]
  )

  const handleTest = useCallback(async () => {
    if (!onTestTts) return
    if (!testText.trim()) {
      toast.showError(t('tts.settings.test_text_required'))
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

    setTesting(true)
    try {
      const result = await onTestTts(
        buildTtsConfig(providerType, state, getProviderName, defaultMimoVoice),
        testText.trim()
      )

      if (result?.success && result.audioBase64) {
        await onPlayTestAudio?.(result.audioBase64, result.format || 'mp3')
        toast.showSuccess(t('tts.settings.test_success'))
      } else {
        const err = result?.message || result?.error ? ` (${result.message ?? result.error})` : ''
        toast.showError(t('tts.settings.test_failed') + err)
      }
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : String(error)
      toast.showError(t('tts.settings.test_error') + message)
    } finally {
      setTesting(false)
    }
  }, [
    onTestTts,
    testText,
    configs,
    providerType,
    getProviderName,
    defaultMimoVoice,
    onPlayTestAudio,
    t,
    toast,
    setTesting
  ])

  const handlePickMimoRefAudio = useCallback(async () => {
    if (!onPickRefAudio) return null
    const picked = await onPickRefAudio()
    const parsed = parseRefAudioPick(picked)
    if (!parsed) return null

    const state = configs[providerType]
    const updates: Partial<ProviderLocalState> = {
      refAudioPath: parsed.path,
      refAudioBase64: parsed.base64
    }
    if (!isMimoVoiceCloneModel(state?.modelId || '')) {
      updates.modelId = MIMO_TTS_VOICECLONE_MODEL_ID
      updates.voice = ''
      updates.promptText = ''
    }
    const nextState = { ...state, ...updates }
    skipAutoSaveRef.current = true
    updateCurrentConfig(updates)
    if (onSaveConfig) {
      await persistCurrentConfig(nextState, { silent: true })
    }
    return parsed.path
  }, [
    onPickRefAudio,
    configs,
    providerType,
    updateCurrentConfig,
    onSaveConfig,
    persistCurrentConfig,
    skipAutoSaveRef
  ])

  return {
    persistCurrentConfig,
    handleFetchModels,
    handleFetchVoices,
    handleSelectModel,
    handleSelectVoice,
    handleTest,
    handlePickMimoRefAudio
  }
}
