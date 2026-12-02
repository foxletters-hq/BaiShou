import React from 'react'
import { Button } from '../Button/Button'
import { Input } from '../Input/Input'
import { Select } from '../Select/Select'
import { Switch } from '../Switch/Switch'
import styles from './TTSProviderSettings.module.css'
import type { TTSProviderSettingsViewModel } from './useTTSProviderSettings'
import {
  ELEVENLABS_TTS_DEFAULT_VOICE,
  ELEVENLABS_TTS_MAX_SPEED,
  ELEVENLABS_TTS_MIN_SPEED,
  clampElevenLabsTtsSpeed,
  isMimoPresetModel,
  isMimoVoiceCloneModel,
  isMimoVoiceDesignModel,
  normalizeRefAudioPath,
  parseRefAudioPick,
  supportsTtsProviderStreaming
} from '@baishou/shared'
import { FolderOpen } from 'lucide-react'

export function TTSProviderSettingsFormVoiceFields({ vm }: { vm: TTSProviderSettingsViewModel }) {
  const {
    t,
    providerType,
    currentConfig,
    updateCurrentConfig,
    langOptions,
    defaultMimoVoice,
    formatOptions,
    showSpeedControl,
    voiceComboboxRef,
    isVoiceDropdownOpen,
    setIsVoiceDropdownOpen,
    isLoadingVoices,
    getVoiceOptions,
    handleSelectVoice,
    handleFetchVoices,
    onFetchVoices,
    onPickRefAudio
  } = vm

  const mimoModelId = currentConfig.modelId || ''
  const isElevenLabs = providerType === 'elevenlabs-tts'
  const showMimoVoiceCloneRef = providerType === 'mimo-tts' && isMimoVoiceCloneModel(mimoModelId)
  const showMimoVoiceDesignPrompt =
    providerType === 'mimo-tts' && isMimoVoiceDesignModel(mimoModelId)
  const showMimoStylePrompt =
    providerType === 'mimo-tts' &&
    (isMimoPresetModel(mimoModelId) || isMimoVoiceCloneModel(mimoModelId) || !mimoModelId.trim())
  const showPresetVoice =
    providerType !== 'mimo-tts' || !mimoModelId.trim() || isMimoPresetModel(mimoModelId)
  const showStreamToggle =
    supportsTtsProviderStreaming(providerType) &&
    !(providerType === 'mimo-tts' && isMimoVoiceCloneModel(mimoModelId))

  const minSpeed = isElevenLabs ? ELEVENLABS_TTS_MIN_SPEED : 0.5
  const maxSpeed = isElevenLabs ? ELEVENLABS_TTS_MAX_SPEED : 2.0
  const displayedSpeed = isElevenLabs
    ? clampElevenLabsTtsSpeed(currentConfig.speed)
    : currentConfig.speed
  // 原生 range 的已填充部分由 background-size 控制；不设置会整条轨道都是底色
  const speedPercent = Math.min(
    100,
    Math.max(0, ((displayedSpeed - minSpeed) / (maxSpeed - minSpeed)) * 100)
  )

  const handlePickRefAudio = async () => {
    if (!onPickRefAudio) return
    const picked = await onPickRefAudio()
    const parsed = parseRefAudioPick(picked)
    if (!parsed || providerType === 'mimo-tts') return
    updateCurrentConfig({ refAudioPath: parsed.path })
  }

  const renderRefAudioField = (label: string, placeholder: string, hint?: string) => (
    <div className={styles.section}>
      <label className={styles.label}>{label}</label>
      <div className={styles.refAudioInputRow}>
        <div className={styles.refAudioInputWrap}>
          <Input
            placeholder={placeholder}
            value={currentConfig.refAudioPath || ''}
            onChange={(e) =>
              updateCurrentConfig({ refAudioPath: normalizeRefAudioPath(e.target.value) })
            }
          />
        </div>
        {onPickRefAudio ? (
          <button
            type="button"
            className={styles.refAudioPickBtn}
            onClick={() => void handlePickRefAudio()}
            title={t('tts.settings.pick_ref_audio_button', '选择文件')}
            aria-label={t('tts.settings.pick_ref_audio_button', '选择文件')}
          >
            <FolderOpen size={16} />
          </button>
        ) : null}
      </div>
      {hint ? <span className={styles.hint}>{hint}</span> : null}
    </div>
  )

  return (
    <>
      {showPresetVoice &&
        (isElevenLabs ? (
          <div className={styles.comboboxContainer} ref={voiceComboboxRef}>
            <label className={styles.comboboxLabel}>
              {t('tts.settings.voice_label', '发音人 (Voice ID)')}
            </label>
            <div className={styles.modelInputRow}>
              <div className={styles.comboboxWrapper}>
                <Input
                  type="text"
                  placeholder={ELEVENLABS_TTS_DEFAULT_VOICE}
                  value={currentConfig.voice}
                  onChange={(e) => {
                    updateCurrentConfig({ voice: e.target.value })
                    setIsVoiceDropdownOpen(true)
                  }}
                  onFocus={() => setIsVoiceDropdownOpen(true)}
                  inputClassName="baishou-form-field--with-trailing"
                />
                <div
                  className={`${styles.comboboxArrow} ${isVoiceDropdownOpen ? styles.rotated : ''}`}
                  onClick={() => setIsVoiceDropdownOpen(!isVoiceDropdownOpen)}
                >
                  <svg
                    width="10"
                    height="6"
                    viewBox="0 0 10 6"
                    fill="none"
                    xmlns="http://www.w3.org/2000/svg"
                  >
                    <path
                      d="M1 1L5 5L9 1"
                      stroke="currentColor"
                      strokeWidth="1.5"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    />
                  </svg>
                </div>
                {isVoiceDropdownOpen && (
                  <div className={styles.comboboxDropdown}>
                    <ul className={styles.comboboxOptionsList}>
                      {getVoiceOptions().map((voice) => {
                        const isSelected = voice.id === currentConfig.voice
                        const label = voice.category
                          ? `${voice.name} (${voice.category})`
                          : voice.name
                        return (
                          <li
                            key={voice.id}
                            className={`${styles.comboboxOptionItem} ${isSelected ? styles.selected : ''}`}
                            onClick={() => handleSelectVoice(voice.id)}
                            role="option"
                            aria-selected={isSelected}
                          >
                            <span className={styles.optionText}>{label}</span>
                            <span className={styles.optionMeta}>{voice.id}</span>
                            {isSelected && (
                              <span className={styles.checkIcon}>
                                <svg
                                  width="12"
                                  height="9"
                                  viewBox="0 0 12 9"
                                  fill="none"
                                  xmlns="http://www.w3.org/2000/svg"
                                >
                                  <path
                                    d="M1 4.5L4.33333 7.5L11 1.5"
                                    stroke="currentColor"
                                    strokeWidth="2"
                                    strokeLinecap="round"
                                    strokeLinejoin="round"
                                  />
                                </svg>
                              </span>
                            )}
                          </li>
                        )
                      })}
                    </ul>
                  </div>
                )}
              </div>
              {onFetchVoices && (
                <Button
                  variant="outlined"
                  onClick={handleFetchVoices}
                  isLoading={isLoadingVoices}
                  className={styles.fetchModelsBtn}
                >
                  {isLoadingVoices
                    ? t('tts.settings.fetching_voices', '获取中...')
                    : t('tts.settings.fetch_voices', '获取')}
                </Button>
              )}
            </div>
            <span className={styles.hint}>
              {t(
                'tts.settings.elevenlabs_voice_hint',
                '可点击「获取」拉取账号音色（含克隆音色），或手动输入 Voice ID（默认 Rachel：21m00Tcm4TlvDq8ikWAM）'
              )}
            </span>
          </div>
        ) : (
          <div className={styles.section}>
            <Input
              label={t('tts.settings.voice_label', '发音人 (Voice ID)')}
              placeholder={
                providerType === 'clone-tts' || providerType === 'gpt-sovits'
                  ? 'default'
                  : providerType === 'mimo-tts'
                    ? defaultMimoVoice
                    : providerType === 'minimax-tts'
                      ? 'male-qn-qingse'
                      : 'alloy'
              }
              value={currentConfig.voice}
              onChange={(e) => updateCurrentConfig({ voice: e.target.value })}
            />
            <span className={styles.hint}>
              {t('tts.settings.voice_hint', '请输入当前模型支持的具体发音人/音色 ID')}
            </span>
          </div>
        ))}

      {showMimoVoiceCloneRef &&
        renderRefAudioField(
          t('tts.settings.mimo_ref_audio_path_label', '参考音频绝对路径 (音色复刻)'),
          t(
            'tts.settings.mimo_ref_audio_path_placeholder',
            '必填，支持 wav/mp3，例如：D:\\audio\\prompt.wav'
          ),
          t(
            'tts.settings.mimo_ref_audio_hint',
            'MiMo 音色复刻将读取该音频样本并复刻音色，无需填写发音人 ID'
          )
        )}

      {showMimoVoiceDesignPrompt && (
        <div className={styles.section}>
          <Input
            label={t('tts.settings.mimo_voice_design_label', '音色描述 (Voice Design)')}
            placeholder={t(
              'tts.settings.mimo_voice_design_placeholder',
              '必填，例如：温柔知性的年轻女声，语速适中，略带磁性'
            )}
            value={currentConfig.promptText || ''}
            onChange={(e) => updateCurrentConfig({ promptText: e.target.value })}
          />
          <span className={styles.hint}>
            {t('tts.settings.mimo_voice_design_hint', '描述越具体，生成的定制音色越贴近预期')}
          </span>
        </div>
      )}

      {showMimoStylePrompt && (
        <div className={styles.section}>
          <Input
            label={t('tts.settings.mimo_style_prompt_label', '风格指令 (可选)')}
            placeholder={t(
              'tts.settings.mimo_style_prompt_placeholder',
              '例如：用轻快自然的语调，语速稍快'
            )}
            value={currentConfig.promptText || ''}
            onChange={(e) => updateCurrentConfig({ promptText: e.target.value })}
          />
          <span className={styles.hint}>
            {t(
              'tts.settings.mimo_style_prompt_hint',
              '通过自然语言控制语气、情绪与节奏；留空则使用默认风格'
            )}
          </span>
        </div>
      )}

      {providerType === 'gpt-sovits' && (
        <>
          {renderRefAudioField(
            t('tts.settings.ref_audio_path_label', '参考音频绝对路径 (refAudioPath)'),
            t('tts.settings.ref_audio_path_placeholder', '必填，例如：D:\\audio\\prompt.wav')
          )}
          <div className={styles.section}>
            <Input
              label={t('tts.settings.prompt_text_label', '参考音频文本 (promptText)')}
              placeholder={t(
                'tts.settings.prompt_text_placeholder',
                '必填，参考音频内说话的文字内容'
              )}
              value={currentConfig.promptText || ''}
              onChange={(e) => updateCurrentConfig({ promptText: e.target.value })}
            />
          </div>
          <div className={styles.section}>
            <label className={styles.label}>
              {t('tts.settings.prompt_lang_label', '参考音频语言 (promptLang)')}
            </label>
            <Select
              options={langOptions}
              value={currentConfig.promptLang || 'zh'}
              onChange={(e) => updateCurrentConfig({ promptLang: e.target.value })}
            />
          </div>
          <div className={styles.section}>
            <label className={styles.label}>
              {t('tts.settings.text_lang_label', '合成文本语言 (textLang)')}
            </label>
            <Select
              options={langOptions}
              value={currentConfig.textLang || 'zh'}
              onChange={(e) => updateCurrentConfig({ textLang: e.target.value })}
            />
          </div>
        </>
      )}

      {showSpeedControl && (
        <div className={styles.section}>
          <div className={styles.sliderHeader}>
            <label className={styles.label}>
              {t('tts.settings.speed_label', '语速比例 (Speed)')}
            </label>
            <span className={styles.sliderValue}>{displayedSpeed.toFixed(1)}x</span>
          </div>
          <div className={styles.sliderWrapper}>
            <input
              type="range"
              min={minSpeed}
              max={maxSpeed}
              step="0.1"
              value={displayedSpeed}
              onChange={(e) => updateCurrentConfig({ speed: parseFloat(e.target.value) })}
              className={styles.rangeInput}
              style={{ backgroundSize: `${speedPercent}% 100%` }}
            />
          </div>
          {isElevenLabs && (
            <span className={styles.hint}>
              {t(
                'tts.settings.elevenlabs_speed_hint',
                'ElevenLabs 语速范围为 0.7x – 1.2x，超出范围将自动钳制'
              )}
            </span>
          )}
        </div>
      )}

      {showStreamToggle && (
        <div className={styles.section}>
          <div className={styles.streamSwitchRow}>
            <label className={styles.label} style={{ marginBottom: 0 }}>
              {t('tts.settings.stream_label', '启用流式合成')}
            </label>
            <Switch
              checked={currentConfig.stream !== false}
              onChange={(e) => updateCurrentConfig({ stream: e.target.checked })}
            />
          </div>
          <span className={styles.hint}>
            {providerType === 'minimax-tts'
              ? t(
                  'tts.settings.stream_hint_minimax',
                  '推荐长文本（>3000 字）开启；朗读时将整段文本一次提交给流式接口'
                )
              : t(
                  'tts.settings.stream_hint_mimo',
                  '预置音色支持真流式；音色复刻/设计为官方兼容模式'
                )}
          </span>
        </div>
      )}

      <div className={styles.section}>
        <label className={styles.label}>{t('tts.settings.format_label', '音频格式')}</label>
        <Select
          options={formatOptions}
          value={currentConfig.responseFormat}
          onChange={(e) => updateCurrentConfig({ responseFormat: e.target.value })}
        />
      </div>
    </>
  )
}
