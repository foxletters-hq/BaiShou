import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import {
  ELEVENLABS_TTS_DEFAULT_MODELS,
  ELEVENLABS_TTS_DEFAULT_VOICE,
  ELEVENLABS_TTS_DEFAULT_VOICE_OPTION,
  MIMO_TTS_DEFAULT_MODELS,
  MINIMAX_TTS_DEFAULT_MODELS,
  MINIMAX_TTS_DEFAULT_VOICE,
  type TtsVoiceOption
} from '@baishou/shared'
import { useNativeToast } from '../Toast'
import type {
  ProviderLocalState,
  TtsProviderConfig,
  TTSProviderSettingsProps
} from './tts-provider-settings.types'
import { getInitialConfigs } from './tts-provider-settings.defaults'
import { buildInitializedConfigs } from './useTtsProviderSettings.init'
import { useTtsProviderHandlers } from './useTtsProviderSettings.handlers'

const AUTO_SAVE_DEBOUNCE_MS = 500

export function useTtsProviderSettings({
  initialConfig,
  initialProviderStates,
  activeProviderId,
  onActiveProviderIdChange,
  onSaveConfig,
  onTestTts,
  onFetchModels,
  onFetchVoices,
  onPlayTestAudio,
  onPickRefAudio
}: Pick<
  TTSProviderSettingsProps,
  | 'initialConfig'
  | 'initialProviderStates'
  | 'activeProviderId'
  | 'onActiveProviderIdChange'
  | 'onSaveConfig'
  | 'onTestTts'
  | 'onFetchModels'
  | 'onFetchVoices'
  | 'onPlayTestAudio'
  | 'onPickRefAudio'
>) {
  const { t } = useTranslation()
  const toast = useNativeToast()

  const [providerType, setProviderType] = useState<string>(activeProviderId || 'openai-tts')
  const [configs, setConfigs] = useState<Record<string, ProviderLocalState>>(getInitialConfigs)
  const [voicesByProvider, setVoicesByProvider] = useState<Record<string, TtsVoiceOption[]>>({})
  const [saving, setSaving] = useState(false)
  const [testing, setTesting] = useState(false)
  const [loadingModels, setLoadingModels] = useState(false)
  const [loadingVoices, setLoadingVoices] = useState(false)
  const [testText, setTestText] = useState(() =>
    t('tts.settings.test_default', '你好呀，我是Latte，今天怎么样？')
  )
  const [showApiKey, setShowApiKey] = useState(false)
  const [isInitialized, setIsInitialized] = useState(false)
  const [isModelDropdownOpen, setIsModelDropdownOpen] = useState(false)
  const [isVoiceDropdownOpen, setIsVoiceDropdownOpen] = useState(false)
  const skipAutoSaveRef = useRef(true)
  const autoSaveTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)

  const getProviderName = useCallback(
    (type: string) => {
      switch (type) {
        case 'openai-tts':
          return t('tts.settings.provider_openai')
        case 'mimo-tts':
          return t('tts.settings.provider_mimo')
        case 'minimax-tts':
          return t('tts.settings.provider_minimax')
        case 'elevenlabs-tts':
          return t('tts.settings.provider_elevenlabs', 'ElevenLabs TTS')
        case 'clone-tts':
          return t('tts.settings.provider_clone')
        case 'gpt-sovits':
          return t('tts.settings.provider_gpt_sovits')
        default:
          return type
      }
    },
    [t]
  )

  const defaultMimoVoice = t('tts.settings.default_voice_mimo', '冰糖')

  const providerOptions = useMemo(
    () => [
      { value: 'openai-tts', label: getProviderName('openai-tts') },
      { value: 'mimo-tts', label: getProviderName('mimo-tts') },
      { value: 'minimax-tts', label: getProviderName('minimax-tts') },
      { value: 'elevenlabs-tts', label: getProviderName('elevenlabs-tts') },
      { value: 'clone-tts', label: getProviderName('clone-tts') },
      { value: 'gpt-sovits', label: getProviderName('gpt-sovits') }
    ],
    [getProviderName]
  )

  const langOptions = useMemo(
    () => [
      { value: 'zh', label: t('tts.settings.lang_zh') },
      { value: 'en', label: t('tts.settings.lang_en') },
      { value: 'ja', label: t('tts.settings.lang_ja') },
      { value: 'ko', label: t('tts.settings.lang_ko') },
      { value: 'yue', label: t('tts.settings.lang_yue') }
    ],
    [t]
  )

  const formatOptions = useMemo(
    () =>
      providerType === 'minimax-tts'
        ? [
            { value: 'mp3', label: 'MP3' },
            { value: 'wav', label: 'WAV' },
            { value: 'flac', label: 'FLAC' }
          ]
        : providerType === 'elevenlabs-tts'
          ? [{ value: 'mp3', label: 'MP3' }]
          : [
              { value: 'mp3', label: 'MP3' },
              { value: 'wav', label: 'WAV' },
              { value: 'aac', label: 'AAC' }
            ],
    [providerType]
  )

  useEffect(() => {
    if (!isInitialized) {
      const { configs: merged, providerType: activeType } = buildInitializedConfigs(
        initialProviderStates,
        initialConfig,
        activeProviderId
      )
      setProviderType(activeType)
      setConfigs(merged)
      setIsInitialized(true)
    }
  }, [initialConfig, initialProviderStates, isInitialized, activeProviderId])

  useEffect(() => {
    if (activeProviderId && activeProviderId !== providerType) {
      setProviderType(activeProviderId)
    }
  }, [activeProviderId, providerType])

  useEffect(() => {
    skipAutoSaveRef.current = true
  }, [providerType])

  const currentConfig = useMemo(
    () =>
      configs[providerType] || {
        baseUrl: '',
        apiKey: '',
        modelId: '',
        voice: '',
        speed: 1.0,
        responseFormat: 'mp3',
        availableModels: []
      },
    [configs, providerType]
  )

  const config = useMemo(
    (): TtsProviderConfig => ({
      id: providerType,
      name: getProviderName(providerType),
      ...currentConfig
    }),
    [providerType, currentConfig, getProviderName]
  )

  const updateCurrentConfig = useCallback(
    (updates: Partial<ProviderLocalState>) => {
      setConfigs((prev) => ({
        ...prev,
        [providerType]: {
          ...prev[providerType],
          ...updates
        }
      }))
    },
    [providerType]
  )

  const handleProviderChange = (id: string) => {
    setProviderType(id)
    setShowApiKey(false)
    setIsModelDropdownOpen(false)
    setIsVoiceDropdownOpen(false)
    onActiveProviderIdChange?.(id)
  }

  const getDefaultModelOptions = useCallback(() => {
    if (providerType === 'clone-tts' || providerType === 'gpt-sovits') return ['default']
    if (providerType === 'mimo-tts') return [...MIMO_TTS_DEFAULT_MODELS]
    if (providerType === 'minimax-tts') return [...MINIMAX_TTS_DEFAULT_MODELS]
    if (providerType === 'elevenlabs-tts') return [...ELEVENLABS_TTS_DEFAULT_MODELS]
    return ['tts-1', 'tts-1-hd']
  }, [providerType])

  const getModelOptions = useCallback(() => {
    const { availableModels } = configs[providerType] ?? currentConfig
    const defaults = getDefaultModelOptions()
    return availableModels.length > 0 ? availableModels : defaults
  }, [providerType, configs, currentConfig, getDefaultModelOptions])

  const getVoiceOptions = useCallback((): TtsVoiceOption[] => {
    const fetched = voicesByProvider[providerType]
    if (fetched && fetched.length > 0) return fetched
    if (providerType === 'elevenlabs-tts') {
      return [ELEVENLABS_TTS_DEFAULT_VOICE_OPTION]
    }
    return []
  }, [providerType, voicesByProvider])

  const {
    persistCurrentConfig,
    handleFetchModels,
    handleFetchVoices,
    handleSelectModel,
    handleSelectVoice,
    handleTest,
    handlePickMimoRefAudio
  } = useTtsProviderHandlers({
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
  })

  const state = configs[providerType]
  const persistCurrentConfigRef = useRef(persistCurrentConfig)

  useEffect(() => {
    persistCurrentConfigRef.current = persistCurrentConfig
  }, [persistCurrentConfig])

  useEffect(() => {
    if (!isInitialized || !onSaveConfig || !state) return
    if (skipAutoSaveRef.current) {
      skipAutoSaveRef.current = false
      return
    }

    clearTimeout(autoSaveTimerRef.current)
    autoSaveTimerRef.current = setTimeout(() => {
      void persistCurrentConfigRef.current(state, { silent: true })
    }, AUTO_SAVE_DEBOUNCE_MS)

    return () => clearTimeout(autoSaveTimerRef.current)
    // state 按字段列依赖，避免整个对象引用变化就自动保存
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    isInitialized,
    onSaveConfig,
    providerType,
    state?.modelId,
    state?.voice,
    state?.speed,
    state?.responseFormat,
    state?.baseUrl,
    state?.apiKey,
    state?.refAudioPath,
    state?.refAudioBase64,
    state?.promptText,
    state?.promptLang,
    state?.textLang,
    state?.stream
  ])

  const showSpeedControl =
    providerType === 'openai-tts' ||
    providerType === 'minimax-tts' ||
    providerType === 'elevenlabs-tts' ||
    providerType === 'clone-tts' ||
    providerType === 'gpt-sovits'

  const modelPlaceholder =
    providerType === 'clone-tts' || providerType === 'gpt-sovits'
      ? 'default'
      : providerType === 'mimo-tts'
        ? 'mimo-v2.5-tts'
        : providerType === 'minimax-tts'
          ? 'speech-2.8-hd'
          : providerType === 'elevenlabs-tts'
            ? 'eleven_flash_v2_5'
            : 'tts-1'

  const voicePlaceholder =
    providerType === 'clone-tts' || providerType === 'gpt-sovits'
      ? 'default'
      : providerType === 'mimo-tts'
        ? defaultMimoVoice
        : providerType === 'minimax-tts'
          ? MINIMAX_TTS_DEFAULT_VOICE
          : providerType === 'elevenlabs-tts'
            ? ELEVENLABS_TTS_DEFAULT_VOICE
            : 'alloy'

  return {
    config,
    providerType,
    providerOptions,
    langOptions,
    formatOptions,
    defaultMimoVoice,
    modelPlaceholder,
    voicePlaceholder,
    update: updateCurrentConfig,
    handleProviderChange,
    saving,
    testing,
    loadingModels,
    loadingVoices,
    testText,
    setTestText,
    showApiKey,
    setShowApiKey,
    handleTest,
    handleFetchModels,
    handleFetchVoices,
    handleSelectModel,
    handleSelectVoice,
    handlePickMimoRefAudio,
    getModelOptions,
    getVoiceOptions,
    isModelDropdownOpen,
    setIsModelDropdownOpen,
    isVoiceDropdownOpen,
    setIsVoiceDropdownOpen,
    canFetchModels: !!onFetchModels,
    canFetchVoices: !!onFetchVoices,
    isGptSovits: providerType === 'gpt-sovits',
    isMimoTts: providerType === 'mimo-tts',
    mimoModelId: config.modelId || '',
    showApiKeyField: providerType !== 'clone-tts' && providerType !== 'gpt-sovits',
    apiKeyOptional: providerType === 'openai-tts' || providerType === 'mimo-tts',
    showSpeedControl
  }
}
