import i18n from 'i18next'
import React, { useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { ChevronLeft, Heart, History, Loader2, Volume2 } from 'lucide-react'
import {
  WEATHER_IDS,
  weatherI18nKey,
  MOOD_IDS,
  getMoodLabelFallback,
  moodI18nKey,
  type WeatherId
} from '@baishou/shared'
import { MOOD_FLUENT_ICON_SRC } from '../../shared/mood-fluent-assets'
import { WEATHER_FLUENT_ICON_SRC } from '../../shared/weather-fluent-assets'
import { DiaryEditorAppBarTitle } from '../DiaryEditorAppBarTitle/DiaryEditorAppBarTitle'
import { WeatherPicker } from './WeatherPicker'
import { formatShortcutChordText } from './diary-editor-shortcuts'

export interface DiaryEditorHeaderProps {
  selectedDate: Date
  isSummaryMode: boolean
  normalizedWeather: string
  normalizedMood: string
  isFavorite: boolean
  isTtsPlaying: boolean
  hasNonEmptyContent: boolean
  bodyCharCount: number
  selectedCharCount: number
  isDirty: boolean
  isSaving: boolean
  savePhase: 'idle' | 'saving' | 'leaving'
  lastSavedAt: Date | null
  saveShortcutChord: string
  onDateChange: (date: Date) => void
  onWeatherChange?: (weather: string) => void
  onMoodChange?: (mood: string) => void
  onFavoriteChange?: (isFavorite: boolean) => void
  onReadAloud?: () => void
  onOpenHistory?: () => void
  onBackClick: () => void
  onSaveClick: () => void
}

function formatTimeHHMM(date: Date): string {
  const hh = String(date.getHours()).padStart(2, '0')
  const mm = String(date.getMinutes()).padStart(2, '0')
  return `${hh}:${mm}`
}

export const DiaryEditorHeader: React.FC<DiaryEditorHeaderProps> = React.memo(
  function DiaryEditorHeader({
    selectedDate,
    isSummaryMode,
    normalizedWeather,
    normalizedMood,
    isFavorite,
    isTtsPlaying,
    hasNonEmptyContent,
    bodyCharCount,
    selectedCharCount,
    isDirty,
    isSaving,
    savePhase,
    lastSavedAt,
    saveShortcutChord,
    onDateChange,
    onWeatherChange,
    onMoodChange,
    onFavoriteChange,
    onReadAloud,
    onOpenHistory,
    onBackClick,
    onSaveClick
  }) {
    const { t } = useTranslation()

    const weatherOptions = useMemo(() => {
      const weatherLabelFallback: Record<WeatherId, string> = {
        sunny: i18n.t('auto.packages.ui.src.desktop.DiaryEditor.DiaryEditor.L179', '晴'),
        cloudy: i18n.t('auto.packages.ui.src.desktop.DiaryEditor.DiaryEditor.L180', '多云'),
        overcast: i18n.t('auto.packages.ui.src.desktop.DiaryEditor.DiaryEditor.L181', '阴'),
        light_rain: i18n.t('auto.packages.ui.src.desktop.DiaryEditor.DiaryEditor.L182', '小雨'),
        heavy_rain: i18n.t('auto.packages.ui.src.desktop.DiaryEditor.DiaryEditor.L183', '大雨'),
        snow: i18n.t('auto.packages.ui.src.desktop.DiaryEditor.DiaryEditor.L184', '雪'),
        fog: i18n.t('auto.packages.ui.src.desktop.DiaryEditor.DiaryEditor.L185', '雾'),
        windy: i18n.t('auto.packages.ui.src.desktop.DiaryEditor.DiaryEditor.L186', '风')
      }
      return [
        { value: '', label: t('diary.weather.none', '不填') },
        ...WEATHER_IDS.map((id) => ({
          value: id,
          iconSrc: WEATHER_FLUENT_ICON_SRC[id],
          label: t(`diary.weather.${weatherI18nKey(id)}`, weatherLabelFallback[id])
        }))
      ]
    }, [t])

    const moodOptions = useMemo(
      () => [
        { value: '', label: t('diary.mood.none', '不填') },
        ...MOOD_IDS.map((id) => ({
          value: id,
          iconSrc: MOOD_FLUENT_ICON_SRC[id],
          label: t(`diary.mood.${moodI18nKey(id)}`, getMoodLabelFallback(id))
        }))
      ],
      [t]
    )

    const hasMetaControls =
      !isSummaryMode && Boolean(onWeatherChange || onMoodChange || onFavoriteChange || onReadAloud)
    const formattedTotalCount = bodyCharCount.toLocaleString()
    const formattedSelectedCount = selectedCharCount.toLocaleString()

    return (
      <header className="de-header">
        <div className="de-header-left">
          <button
            type="button"
            className="de-back-btn"
            onClick={onBackClick}
            title={t('common.back', '返回')}
            aria-label={t('common.back', '返回')}
          >
            <ChevronLeft size={18} />
            <span className="de-back-label">{t('common.back', '返回')}</span>
          </button>
          <DiaryEditorAppBarTitle
            isSummaryMode={isSummaryMode}
            selectedDate={selectedDate}
            onDateChanged={onDateChange}
          />
        </div>

        {hasMetaControls ? (
          <>
            <span className="de-header-divider" aria-hidden="true" />
            <div className="de-header-meta">
              {onWeatherChange && (
                <WeatherPicker
                  value={normalizedWeather}
                  options={weatherOptions}
                  onChange={onWeatherChange}
                  placeholder={t('diary.weather.default', '天气')}
                />
              )}
              {onMoodChange && (
                <WeatherPicker
                  value={normalizedMood}
                  options={moodOptions}
                  onChange={onMoodChange}
                  placeholder={t('diary.mood.default', '心情')}
                />
              )}
              {onFavoriteChange && (
                <button
                  type="button"
                  className={`de-meta-icon-btn de-meta-fav-btn${isFavorite ? ' active' : ''}`}
                  onClick={() => onFavoriteChange(!isFavorite)}
                  title={
                    isFavorite ? t('diary.unfavorite', '取消收藏') : t('diary.favorite', '收藏')
                  }
                  aria-label={
                    isFavorite ? t('diary.unfavorite', '取消收藏') : t('diary.favorite', '收藏')
                  }
                  aria-pressed={isFavorite}
                >
                  <Heart size={16} fill={isFavorite ? 'currentColor' : 'none'} />
                </button>
              )}
              {onReadAloud && (
                <button
                  type="button"
                  className={`de-meta-icon-btn de-meta-tts-btn${isTtsPlaying ? ' active' : ''}`}
                  onClick={onReadAloud}
                  disabled={!hasNonEmptyContent && !isTtsPlaying}
                  title={t('agent.chat.readAloud', '语音朗读')}
                  aria-label={t('agent.chat.readAloud', '语音朗读')}
                  aria-busy={isTtsPlaying}
                >
                  {isTtsPlaying ? (
                    <Loader2 className="de-meta-tts-icon de-meta-tts-spinner" />
                  ) : (
                    <Volume2 className="de-meta-tts-icon" />
                  )}
                </button>
              )}
            </div>
          </>
        ) : null}

        <div className="de-header-right">
          <div className="de-header-status-group">
            <span
              className={`de-meta-word-count${selectedCharCount > 0 ? ' has-selection' : ''}`}
              title={
                selectedCharCount > 0
                  ? t('diary.word_count_selected_label', '已选中字数 / 正文总字数')
                  : t('diary.word_count_label', '正文字数')
              }
            >
              {selectedCharCount > 0
                ? t('diary.word_count_selected', '已选 {{selected}} / {{total}} 字', {
                    selected: formattedSelectedCount,
                    total: formattedTotalCount
                  })
                : t('diary.word_count', '{{total}} 字', { total: formattedTotalCount })}
            </span>

            {isDirty ? (
              <span
                className="de-save-status is-dirty"
                role="status"
                title={t('diary.unsaved_changes', '未保存更改')}
              >
                <span className="de-save-dirty-dot" aria-hidden="true" />
                <span className="de-save-status-label">
                  {t('diary.unsaved_changes', '未保存更改')}
                </span>
              </span>
            ) : lastSavedAt ? (
              <span
                className="de-save-status"
                role="status"
                title={t('diary.saved_at', '已保存 {{time}}', {
                  time: formatTimeHHMM(lastSavedAt)
                })}
              >
                <span className="de-save-status-label">
                  {t('diary.saved_at', '已保存 {{time}}', { time: formatTimeHHMM(lastSavedAt) })}
                </span>
              </span>
            ) : null}
          </div>

          <div className="de-header-actions">
            {!isSummaryMode && onOpenHistory ? (
              <button
                type="button"
                className="de-history-btn"
                onClick={onOpenHistory}
                disabled={isSaving || savePhase !== 'idle'}
                title={t('diary.history_versions', '历史版本')}
                aria-label={t('diary.history_versions', '历史版本')}
              >
                <History size={15} aria-hidden />
                <span className="de-history-btn-label">
                  {t('diary.history_versions', '历史版本')}
                </span>
              </button>
            ) : null}

            <button
              type="button"
              className={`de-save-btn${isDirty ? ' is-dirty' : ''}`}
              onClick={onSaveClick}
              disabled={isSaving || savePhase !== 'idle'}
              title={t('diary.save_in_place_hint', '原地保存 ({{shortcut}})', {
                shortcut: formatShortcutChordText(saveShortcutChord)
              })}
            >
              {savePhase === 'saving' || savePhase === 'leaving' ? (
                <span className="de-save-loading">
                  <Loader2 className="de-save-spinner" size={14} aria-hidden />
                  {t('common.saving', '保存中...')}
                </span>
              ) : (
                <span className="de-save-label">{t('common.save', '保存')}</span>
              )}
            </button>
          </div>
        </div>
      </header>
    )
  }
)
