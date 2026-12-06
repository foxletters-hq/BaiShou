import React from 'react'
import { View, TouchableOpacity, Text, Pressable, ActivityIndicator } from 'react-native'
import { ArrowLeft, Heart, History, Volume2 } from 'lucide-react-native'
import { useTranslation } from 'react-i18next'
import { DiaryEditorAppBarTitle } from '../DiaryEditorAppBarTitle/DiaryEditorAppBarTitle'
import { WeatherPicker } from '../WeatherPicker/WeatherPicker'
import { MoodPicker } from '../MoodPicker/MoodPicker'
import { DEFAULT_STROKE_WIDTH } from '../../shared/icons/icon-sizes'
import { diaryEditorStyles as styles } from './diary-editor.styles'

function formatSavedTimeHHMM(date: Date): string {
  const hh = String(date.getHours()).padStart(2, '0')
  const mm = String(date.getMinutes()).padStart(2, '0')
  return `${hh}:${mm}`
}

export const DiaryEditorChrome = React.memo(function DiaryEditorChrome(props: {
  colors: {
    textPrimary: string
    textOnPrimary: string
    textSecondary: string
    textTertiary: string
    primary: string
    primaryLight: string
    warning: string
    favorite: string
    favoriteContainer: string
    favoriteBorder: string
    bgApp: string
    bgSurface: string
    borderMuted: string
    borderSubtle: string
    borderControl: string
  }
  isSummaryMode: boolean
  selectedDate: Date
  onDateChange: (date: Date) => void
  savePhase: 'idle' | 'saving' | 'leaving'
  isDirty?: boolean
  lastSavedAt?: Date | null
  weather: string
  mood: string
  isFavorite: boolean
  totalCharCount: number
  selectedCharCount: number
  hasSpeakableContent: boolean
  isTtsPlaying: boolean
  onCancel?: () => void
  onSave?: () => void
  onWeatherChange?: (weather: string) => void
  onMoodChange?: (mood: string) => void
  onFavoriteChange?: (isFavorite: boolean) => void
  onReadAloud?: () => void
  onOpenHistory?: () => void
  snapKeyboardChromeAway: () => void
}) {
  const { t } = useTranslation()
  const { colors } = props

  return (
    <>
      <View style={[styles.appBar, { borderBottomColor: colors.borderSubtle }]}>
        <TouchableOpacity
          style={styles.iconBtn}
          onPress={() => {
            props.snapKeyboardChromeAway()
            props.onCancel?.()
          }}
        >
          <ArrowLeft size={24} color={colors.textPrimary} strokeWidth={DEFAULT_STROKE_WIDTH} />
        </TouchableOpacity>

        <View style={styles.appBarCenter}>
          <DiaryEditorAppBarTitle
            isSummaryMode={props.isSummaryMode}
            selectedDate={props.selectedDate}
            onDateChanged={props.onDateChange}
          />
          {props.isDirty ? (
            <View testID="diary-editor-unsaved-status" style={styles.saveStatusRow}>
              <View style={[styles.saveStatusDot, { backgroundColor: colors.warning }]} />
              <Text style={[styles.saveStatusText, { color: colors.warning }]} numberOfLines={1}>
                {t('diary.unsaved_changes', '未保存更改')}
              </Text>
            </View>
          ) : props.lastSavedAt ? (
            <View testID="diary-editor-saved-status" style={styles.saveStatusRow}>
              <Text
                style={[styles.saveStatusText, { color: colors.textTertiary }]}
                numberOfLines={1}
              >
                {t('diary.saved_at', '已保存 {{time}}', {
                  time: formatSavedTimeHHMM(props.lastSavedAt)
                })}
              </Text>
            </View>
          ) : null}
        </View>

        <TouchableOpacity
          style={[
            styles.saveBtn,
            {
              backgroundColor: colors.primary,
              opacity: props.savePhase === 'idle' ? 1 : 0.85
            }
          ]}
          disabled={props.savePhase !== 'idle'}
          onPress={() => {
            props.snapKeyboardChromeAway()
            props.onSave?.()
          }}
        >
          {props.savePhase === 'saving' || props.savePhase === 'leaving' ? (
            <ActivityIndicator size="small" color={colors.textOnPrimary} />
          ) : (
            <Text style={[styles.saveBtnText, { color: colors.textOnPrimary }]}>
              {t('common.save')}
            </Text>
          )}
        </TouchableOpacity>
      </View>

      {!props.isSummaryMode &&
      (props.onWeatherChange ||
        props.onMoodChange ||
        props.onReadAloud ||
        props.onOpenHistory ||
        props.onFavoriteChange) ? (
        <View style={[styles.metaBar, { borderBottomColor: colors.borderSubtle }]}>
          <View style={styles.metaPickers}>
            {props.onWeatherChange ? (
              <WeatherPicker value={props.weather} onChange={props.onWeatherChange} compact />
            ) : null}
            {props.onMoodChange ? (
              <MoodPicker value={props.mood} onChange={props.onMoodChange} compact />
            ) : null}
            {props.onReadAloud ? (
              <Pressable
                style={({ pressed }) => [
                  styles.ttsBtn,
                  {
                    opacity: pressed ? 0.85 : 1,
                    backgroundColor: props.isTtsPlaying ? colors.primaryLight : colors.bgSurface,
                    borderColor: props.isTtsPlaying ? colors.primary : colors.borderControl
                  }
                ]}
                onPress={props.onReadAloud}
                disabled={!props.hasSpeakableContent && !props.isTtsPlaying}
                accessibilityLabel={t('agent.chat.readAloud', '语音朗读')}
              >
                {props.isTtsPlaying ? (
                  <ActivityIndicator size="small" color={colors.primary} />
                ) : (
                  <Volume2
                    size={18}
                    color={props.hasSpeakableContent ? colors.textSecondary : colors.textTertiary}
                    strokeWidth={DEFAULT_STROKE_WIDTH}
                  />
                )}
              </Pressable>
            ) : null}
            <View
              style={[
                styles.wordCountPill,
                { backgroundColor: colors.bgApp, borderColor: colors.borderMuted }
              ]}
            >
              <Text
                style={[styles.wordCountText, { color: colors.textSecondary }]}
                numberOfLines={1}
              >
                {props.selectedCharCount > 0
                  ? t('diary.word_count_selected', '已选 {{selected}} / {{total}} 字', {
                      selected: props.selectedCharCount,
                      total: props.totalCharCount
                    })
                  : t('diary.word_count', '{{total}} 字', { total: props.totalCharCount })}
              </Text>
            </View>
          </View>
          <View style={styles.metaTrailing}>
            {props.onOpenHistory ? (
              <Pressable
                style={({ pressed }) => [
                  styles.historyBtn,
                  {
                    opacity: pressed ? 0.85 : 1,
                    backgroundColor: colors.bgSurface,
                    borderColor: colors.borderControl
                  }
                ]}
                onPress={() => {
                  props.snapKeyboardChromeAway()
                  props.onOpenHistory?.()
                }}
                accessibilityRole="button"
                accessibilityLabel={t('diary.history_versions', '历史版本')}
              >
                <History
                  size={18}
                  color={colors.textSecondary}
                  strokeWidth={DEFAULT_STROKE_WIDTH}
                />
              </Pressable>
            ) : null}
            <Pressable
              style={({ pressed }) => [
                styles.favBtn,
                {
                  opacity: pressed ? 0.85 : 1,
                  backgroundColor: props.isFavorite ? colors.favoriteContainer : colors.bgSurface,
                  borderColor: props.isFavorite ? colors.favoriteBorder : colors.borderControl
                }
              ]}
              onPress={() => props.onFavoriteChange?.(!props.isFavorite)}
              accessibilityLabel={props.isFavorite ? t('diary.unfavorite') : t('diary.favorite')}
            >
              <Heart
                size={18}
                color={props.isFavorite ? colors.favorite : colors.textSecondary}
                strokeWidth={DEFAULT_STROKE_WIDTH}
                fill={props.isFavorite ? colors.favorite : 'transparent'}
              />
            </Pressable>
          </View>
        </View>
      ) : null}
    </>
  )
})
