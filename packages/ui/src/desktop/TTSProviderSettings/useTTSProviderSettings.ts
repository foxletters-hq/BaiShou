import React, { useState, useEffect, useCallback, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import {
  ELEVENLABS_TTS_DEFAULT_MODELS,
  ELEVENLABS_TTS_DEFAULT_VOICE_OPTION,
  MIMO_TTS_DEFAULT_MODELS,
  MIMO_TTS_VOICECLONE_MODEL_ID,
  MINIMAX_TTS_DEFAULT_MODELS,
  isMimoVoiceCloneModel,
  parseRefAudioPick,
  type TtsVoiceOption
} from '@baishou/shared'
import { useToast } from '../Toast/useToast'
import type { TTSProviderSettingsProps, ProviderLocalState } from './tts-provider-settings.types'
import { getInitialConfigs } from './tts-provider-settings.defaults'
import { buildInitializedConfigs } from './useTTSProviderSettings.init'
import { useTTSProviderSettingsHandlers } from './useTTSProviderSettings.handlers'

const AUTO_SAVE_DEBOUNCE_MS = 500

export function useTTSProviderSettings({
  initialConfig,
  initialProviderStates,
  onSaveConfig,
  onTestTts,
  onFetchModels,
  onFetchVoices,
  onPickRefAudio
}: TTSProviderSettingsProps) {
  const { t } = useTranslation()
  const toast = useToast()

  const [providerType, setProviderType] = useState<string>('openai-tts')
  const [configs, setConfigs] = useState<Record<string, ProviderLocalState>>(getInitialConfigs)
  const [voicesByProvider, setVoicesByProvider] = useState<Record<string, TtsVoiceOption[]>>({})

  const [testText, setTestText] = useState(() =>
    t('tts.settings.test_default', '你好呀，我是Latte，今天怎么样？')
  )
  const [isTesting, setIsTesting] = useState(false)
  const [isSaving, setIsSaving] = useState(false)
  const [isLoadingModels, setIsLoadingModels] = useState(false)
  const [isLoadingVoices, setIsLoadingVoices] = useState(false)
  const [isDropdownOpen, setIsDropdownOpen] = useState(false)
  const [isVoiceDropdownOpen, setIsVoiceDropdownOpen] = useState(false)
  const comboboxRef = useRef<HTMLDivElement>(null)
  const voiceComboboxRef = useRef<HTMLDivElement>(null)
  const [isInitialized, setIsInitialized] = useState(false)
  const [showApiKey, setShowApiKey] = useState(false)
  const skipAutoSaveRef = useRef(true)
  const autoSaveTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)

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

  useEffect(() => {
    if (!isInitialized) {
      const { configs: merged, providerType: activeType } = buildInitializedConfigs(
        initialProviderStates,
        initialConfig
      )
      setProviderType(activeType)
      setConfigs(merged)
      setIsInitialized(true)
    }
  }, [initialConfig, initialProviderStates, isInitialized])

  useEffect(() => {
    skipAutoSaveRef.current = true
    setIsDropdownOpen(false)
    setIsVoiceDropdownOpen(false)
  }, [providerType])

  const currentConfig = configs[providerType] || {
    baseUrl: '',
    apiKey: '',
    modelId: '',
    voice: '',
    speed: 1.0,
    responseFormat: 'mp3',
    availableModels: []
  }

  const getProviderName = useCallback(
    (type: string) => {
      switch (type) {
        case 'openai-tts':
          return t('tts.settings.provider_openai', 'OpenAI 兼容 TTS')
        case 'mimo-tts':
          return t('tts.settings.provider_mimo', '小米 MiMo TTS')
        case 'minimax-tts':
          return t('tts.settings.provider_minimax', 'MiniMax TTS')
        case 'elevenlabs-tts':
          return t('tts.settings.provider_elevenlabs', 'ElevenLabs TTS')
        case 'clone-tts':
          return t('tts.settings.provider_clone', 'CloneTTS 本地服务')
        case 'gpt-sovits':
          return t('tts.settings.provider_gpt_sovits', 'GPT-SoVITS 本地服务')
        default:
          return type
      }
    },
    [t]
  )

  const providerOptions = React.useMemo(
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

  const langOptions = React.useMemo(
    () => [
      { value: 'zh', label: t('tts.settings.lang_zh', '中文 (zh)') },
      { value: 'en', label: t('tts.settings.lang_en', '英文 (en)') },
      { value: 'ja', label: t('tts.settings.lang_ja', '日文 (ja)') },
      { value: 'ko', label: t('tts.settings.lang_ko', '韩文 (ko)') },
      { value: 'yue', label: t('tts.settings.lang_yue', '粤语 (yue)') }
    ],
    [t]
  )

  const defaultMimoVoice = t('tts.settings.default_voice_mimo', '冰糖')

  const formatOptions =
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
          ]

  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (comboboxRef.current && !comboboxRef.current.contains(event.target as Node)) {
        setIsDropdownOpen(false)
      }
      if (voiceComboboxRef.current && !voiceComboboxRef.current.contains(event.target as Node)) {
        setIsVoiceDropdownOpen(false)
      }
    }
    if (isDropdownOpen || isVoiceDropdownOpen) {
      document.addEventListener('mousedown', handleClickOutside)
    }
    return () => {
      document.removeEventListener('mousedown', handleClickOutside)
    }
  }, [isDropdownOpen, isVoiceDropdownOpen])

  const getModelOptions = useCallback(() => {
    const { availableModels } = configs[providerType]
    const defaults =
      providerType === 'clone-tts' || providerType === 'gpt-sovits'
        ? ['default']
        : providerType === 'mimo-tts'
          ? [...MIMO_TTS_DEFAULT_MODELS]
          : providerType === 'minimax-tts'
            ? [...MINIMAX_TTS_DEFAULT_MODELS]
            : providerType === 'elevenlabs-tts'
              ? [...ELEVENLABS_TTS_DEFAULT_MODELS]
              : ['tts-1', 'tts-1-hd']
    return availableModels.length > 0 ? availableModels : defaults
  }, [providerType, configs])

  const getVoiceOptions = useCallback((): TtsVoiceOption[] => {
    const fetched = voicesByProvider[providerType]
    if (fetched && fetched.length > 0) return fetched
    if (providerType === 'elevenlabs-tts') {
      return [ELEVENLABS_TTS_DEFAULT_VOICE_OPTION]
    }
    return []
  }, [providerType, voicesByProvider])

  const { handleFetchModels, handleFetchVoices, handleTest, persistCurrentConfig } =
    useTTSProviderSettingsHandlers({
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
    })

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
    [configs, providerType, updateCurrentConfig, onSaveConfig, persistCurrentConfig]
  )

  const handleSelectModel = useCallback(
    (val: string) => {
      const updates =
        providerType === 'clone-tts' || providerType === 'gpt-sovits'
          ? { modelId: val, voice: val }
          : providerType === 'mimo-tts' && isMimoVoiceCloneModel(val)
            ? { modelId: val, voice: '', promptText: '' }
            : { modelId: val }
      const nextState = { ...configs[providerType], ...updates }
      skipAutoSaveRef.current = true
      updateCurrentConfig(updates)
      setIsDropdownOpen(false)
      if (onSaveConfig) {
        void persistCurrentConfig(nextState, { silent: true })
      }
    },
    [updateCurrentConfig, providerType, configs, onSaveConfig, persistCurrentConfig]
  )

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
    if (!isMimoVoiceCloneModel(state.modelId || '')) {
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
    persistCurrentConfig
  ])

  const handlePickRefAudioForProvider = useCallback(async () => {
    if (providerType === 'mimo-tts') {
      return handlePickMimoRefAudio()
    }
    return onPickRefAudio?.() ?? null
  }, [providerType, handlePickMimoRefAudio, onPickRefAudio])

  return {
    t,
    providerType,
    setProviderType,
    configs,
    currentConfig,
    updateCurrentConfig,
    testText,
    setTestText,
    isTesting,
    isSaving,
    isLoadingModels,
    isLoadingVoices,
    isDropdownOpen,
    setIsDropdownOpen,
    isVoiceDropdownOpen,
    setIsVoiceDropdownOpen,
    comboboxRef,
    voiceComboboxRef,
    showApiKey,
    setShowApiKey,
    providerOptions,
    langOptions,
    defaultMimoVoice,
    formatOptions,
    getModelOptions,
    getVoiceOptions,
    handleSelectModel,
    handleSelectVoice,
    handleFetchModels,
    handleFetchVoices,
    handleTest,
    showSpeedControl,
    onFetchModels,
    onFetchVoices,
    onPickRefAudio: handlePickRefAudioForProvider
  }
}

export type TTSProviderSettingsViewModel = ReturnType<typeof useTTSProviderSettings>
