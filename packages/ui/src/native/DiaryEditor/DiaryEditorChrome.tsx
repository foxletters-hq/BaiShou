import React from 'react'
import { View, TouchableOpacity, Text, TextInput, Pressable, ActivityIndicator } from 'react-native'
import { ArrowLeft, Heart, History, Sparkles, Volume2 } from 'lucide-react-native'
import { useTranslation } from 'react-i18next'
import { MAX_DIARY_TITLE_LENGTH } from '@baishou/shared'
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
    primaryDark: string
    primaryLight: string
    primaryRgb: string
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
  isDark?: boolean
  isSummaryMode: boolean
  selectedDate: Date
  onDateChange: (date: Date) => void
  savePhase: 'idle' | 'saving' | 'leaving'
  isDirty?: boolean
  lastSavedAt?: Date | null
  weather: string
  mood: string
  isFavorite: boolean
  title?: string
  onTitleChange?: (title: string) => void
  onGenerateTitle?: () => void
  isGeneratingTitle?: boolean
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

      {!props.isSummaryMode && props.onTitleChange ? (
        <View style={styles.titleBarWrap}>
          <View style={styles.titleRow}>
            <TextInput
              value={props.title ?? ''}
              onChangeText={props.onTitleChange}
              placeholder={t('diary.title_placeholder', '添加标题…')}
              placeholderTextColor={colors.textTertiary}
              selectionColor={colors.primary}
              maxLength={MAX_DIARY_TITLE_LENGTH}
              returnKeyType="done"
              style={[styles.titleInput, { color: colors.textPrimary }]}
              accessibilityLabel={t('diary.title_input_label', '日记标题')}
            />
            {props.onGenerateTitle ? (
              <Pressable
                style={({ pressed }) => [
                  styles.aiTitleBtn,
                  {
                    opacity:
                      props.isGeneratingTitle || !props.hasSpeakableContent
                        ? 0.4
                        : pressed
                          ? 0.7
                          : 1,
                    backgroundColor: `rgba(${colors.primaryRgb}, ${props.isDark ? 0.18 : 0.1})`
                  }
                ]}
                onPress={props.onGenerateTitle}
                disabled={props.isGeneratingTitle || !props.hasSpeakableContent}
                hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                accessibilityRole="button"
                accessibilityLabel={t('diary.ai_summarize_title', 'AI 总结标题')}
                accessibilityHint={t(
                  'diary.ai_summarize_title_tip',
                  '使用全局「默认命名与日记标题模型」总结标题'
                )}
              >
                {props.isGeneratingTitle ? (
                  <ActivityIndicator size="small" color={colors.primary} />
                ) : (
                  <Sparkles size={16} color={colors.primary} strokeWidth={DEFAULT_STROKE_WIDTH} />
                )}
              </Pressable>
            ) : null}
          </View>
          <View style={styles.titleSep}>
            <View style={[styles.titleSepLine, { backgroundColor: colors.borderMuted }]} />
            <View
              style={[styles.titleSepDot, { backgroundColor: `rgba(${colors.primaryRgb}, 0.6)` }]}
            />
            <View style={[styles.titleSepLine, { backgroundColor: colors.borderMuted }]} />
          </View>
        </View>
      ) : null}
    </>
  )
})
