import { useTranslation } from 'react-i18next'
import React, { memo, useCallback, useEffect, useMemo, useState } from 'react'
import { View, Text, StyleSheet, type LayoutChangeEvent } from 'react-native'
import { TouchableOpacity } from 'react-native-gesture-handler'
import { Heart, Image as ImageIcon, Paperclip } from 'lucide-react-native'
import Svg, { Defs, LinearGradient, Rect, Stop } from 'react-native-svg'
import { useNativeTheme } from '../../native/theme'
import { DEFAULT_STROKE_WIDTH } from '../../shared/icons/icon-sizes'
import { areDiaryCardPropsEqual, getCachedDiaryCardDerived } from './diary-card-cache.util'
import {
  diaryCardStyles as styles,
  FADE_HEIGHT,
  MEDIA_TRUNCATE_HEIGHT_THRESHOLD,
  TRUNCATE_CHAR_THRESHOLD,
  TRUNCATE_HEIGHT_THRESHOLD
} from './diary-card.styles'
import {
  limitDiaryPreviewTags,
  resolveWeatherId,
  resolveMoodId,
  type DiaryTagColorRegistry
} from '@baishou/shared'
import { WeatherEmoji } from '../WeatherIcon'
import { MoodEmoji } from '../MoodIcon/MoodEmoji'
import { MarkdownRenderer } from '../MarkdownRenderer'
import type { DiaryHeadingColorsMap } from '../../shared/diary-heading-colors.util'

interface DiaryCardProps {
  id: number
  title?: string
  contentSnippet: string
  fullContent?: string
  tags: string[]
  createdAt: Date
  weather?: string
  mood?: string
  isFavorite?: boolean
  hasMedia?: boolean
  mediaPaths?: readonly string[]
  /** 仅在跨月搜索或全部日记视图下展示年月胶囊，月度浏览下可隐藏；默认 true 保持向后兼容 */
  showYearMonth?: boolean
  /** 语义搜索相似度 0–1 */
  matchSimilarity?: number
  tagColorRegistry?: DiaryTagColorRegistry
  headingColors?: DiaryHeadingColorsMap
  resolveImageUri?: (src: string) => string | null | undefined
  loadImageUri?: (src: string) => Promise<string | null>
  onShareImage?: (uri: string) => Promise<void> | void
  onClick?: () => void
  onEdit?: () => void
  onDelete?: () => void
}

export const DiaryCard: React.FC<DiaryCardProps> = memo(function DiaryCard({
  id: _id,
  title,
  contentSnippet,
  fullContent,
  tags,
  createdAt,
  weather,
  mood,
  isFavorite,
  hasMedia,
  mediaPaths,
  showYearMonth = true,
  matchSimilarity,
  headingColors,
  resolveImageUri,
  loadImageUri,
  onShareImage,
  onClick,
  onEdit,
  onDelete
}: DiaryCardProps) {
  const { t } = useTranslation()
  const { colors, isDark } = useNativeTheme()
  const day = createdAt.getDate().toString().padStart(2, '0')
  const month = createdAt.getMonth() + 1
  const year = createdAt.getFullYear()
  const weekdayKeys = [
    'diary.weekday_sun',
    'diary.weekday_mon',
    'diary.weekday_tue',
    'diary.weekday_wed',
    'diary.weekday_thu',
    'diary.weekday_fri',
    'diary.weekday_sat'
  ] as const
  const weekday = t(weekdayKeys[createdAt.getDay()])

  const gradientId = useMemo(() => `diary-card-fade-${_id ?? '0'}`, [_id])

  const { previewMarkdown, meta, isLikelyTruncated } = useMemo(
    () =>
      getCachedDiaryCardDerived({
        id: _id,
        contentSnippet,
        fullContent,
        hasMedia,
        mediaPaths
      }),
    [_id, contentSnippet, fullContent, hasMedia, mediaPaths]
  )

  const hasVisualMedia = Boolean(hasMedia || meta.imageCount > 0 || (mediaPaths?.length ?? 0) > 0)

  const [isTruncated, setIsTruncated] = useState(isLikelyTruncated)

  useEffect(() => {
    setIsTruncated(isLikelyTruncated)
  }, [isLikelyTruncated])

  const handleContentLayout = useCallback(
    (e: LayoutChangeEvent) => {
      const height = e.nativeEvent.layout.height
      const heightThreshold = hasVisualMedia
        ? MEDIA_TRUNCATE_HEIGHT_THRESHOLD
        : TRUNCATE_HEIGHT_THRESHOLD
      const truncated =
        height >= heightThreshold ||
        (contentSnippet?.length ?? 0) > TRUNCATE_CHAR_THRESHOLD ||
        isLikelyTruncated
      setIsTruncated((prev) => (prev !== truncated ? truncated : prev))
    },
    [contentSnippet, hasVisualMedia, isLikelyTruncated]
  )

  const { visibleTags: previewTags, overflowCount: tagOverflowCount } = useMemo(
    () => limitDiaryPreviewTags(tags),
    [tags]
  )

  return (
    <TouchableOpacity
      style={[styles.card, { backgroundColor: colors.bgSurface, borderColor: colors.borderMuted }]}
      onPress={onClick}
      activeOpacity={0.9}
      disallowInterruption
    >
      <View style={styles.header}>
        <View style={styles.dateGroup}>
          <Text style={[styles.day, { color: colors.textPrimary }]} selectable={false}>
            {day}
          </Text>
          <View style={styles.dateMeta}>
            <Text style={[styles.weekday, { color: colors.textSecondary }]} selectable={false}>
              {weekday}
            </Text>
            <View style={styles.badgeRow}>
              {showYearMonth ? (
                <View
                  testID="diary-card-yearmonth-badge"
                  style={[
                    styles.badge,
                    {
                      backgroundColor: 'transparent',
                      borderColor: colors.primary
                    }
                  ]}
                >
                  <Text style={[styles.badgeText, { color: colors.primary }]} selectable={false}>
                    {year} · {month}
                    {t('diary.month_suffix')}
                  </Text>
                </View>
              ) : null}
              {weather && resolveWeatherId(weather) ? (
                <View
                  style={[
                    styles.iconOutlineBadge,
                    { borderColor: colors.primary, backgroundColor: 'transparent' }
                  ]}
                >
                  <WeatherEmoji weather={weather} size={14} />
                </View>
              ) : null}
              {resolveMoodId(mood) ? (
                <View
                  style={[
                    styles.iconOutlineBadge,
                    { borderColor: colors.primary, backgroundColor: 'transparent' }
                  ]}
                >
                  <MoodEmoji mood={mood ?? ''} size={14} />
                </View>
              ) : null}
              {matchSimilarity != null && (
                <View style={[styles.similarityBadge, { backgroundColor: colors.primaryLight }]}>
                  <Text
                    style={[styles.similarityText, { color: colors.primary }]}
                    selectable={false}
                  >
                    {(matchSimilarity * 100).toFixed(0)}%
                  </Text>
                </View>
              )}
            </View>
          </View>
        </View>
        {isFavorite ? (
          <Heart
            size={22}
            color={colors.favorite}
            strokeWidth={DEFAULT_STROKE_WIDTH}
            fill={colors.favorite}
          />
        ) : (
          <View style={styles.headerSpacer} />
        )}
      </View>

      {title?.trim() ? (
        <View style={styles.titleBox}>
          <Text
            testID="diary-card-title"
            style={[styles.titleText, { color: colors.textPrimary }]}
            numberOfLines={2}
            selectable={false}
          >
            {title.trim()}
          </Text>
          <View style={styles.titleSep}>
            <View style={[styles.titleSepLine, { backgroundColor: colors.borderMuted }]} />
            <View
              style={[
                styles.titleSepDot,
                { backgroundColor: `rgba(${colors.primaryRgb}, ${isDark ? 0.75 : 0.6})` }
              ]}
            />
            <View style={[styles.titleSepLine, { backgroundColor: colors.borderMuted }]} />
          </View>
        </View>
      ) : null}

      <View
        style={[styles.contentContainer, hasVisualMedia ? styles.contentContainerWithMedia : null]}
        pointerEvents="box-none"
      >
        <View onLayout={handleContentLayout} pointerEvents="box-none">
          {previewMarkdown ? (
            <MarkdownRenderer
              content={previewMarkdown}
              variant="preview"
              enableImagePreview={false}
              headingColors={headingColors}
              resolveImageUri={resolveImageUri}
              loadImageUri={loadImageUri}
              onShareImage={onShareImage}
            />
          ) : (
            <Text
              style={[styles.snippet, { color: colors.textSecondary }]}
              numberOfLines={3}
              selectable={false}
            >
              —
            </Text>
          )}
        </View>
        {isTruncated ? (
          <View testID="diary-card-fade-gradient" style={styles.gradientFade} pointerEvents="none">
            <Svg width="100%" height={FADE_HEIGHT} style={StyleSheet.absoluteFill}>
              <Defs>
                <LinearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
                  <Stop offset="0%" stopColor={colors.bgSurface} stopOpacity="0" />
                  <Stop offset="40%" stopColor={colors.bgSurface} stopOpacity="0.05" />
                  <Stop offset="70%" stopColor={colors.bgSurface} stopOpacity="0.45" />
                  <Stop offset="100%" stopColor={colors.bgSurface} stopOpacity="1" />
                </LinearGradient>
              </Defs>
              <Rect x="0" y="0" width="100%" height="100%" fill={`url(#${gradientId})`} />
            </Svg>
          </View>
        ) : null}
      </View>

      {previewTags.length > 0 && (
        <View style={styles.tagsContainer}>
          {previewTags.map((tag) => (
            <View
              key={tag}
              style={[
                styles.tag,
                { backgroundColor: colors.bgSurfaceHigh, borderColor: colors.borderMuted }
              ]}
            >
              <Text style={[styles.tagText, { color: colors.textSecondary }]} selectable={false}>
                #{tag}
              </Text>
            </View>
          ))}
          {tagOverflowCount > 0 ? (
            <View
              style={[
                styles.tag,
                { backgroundColor: 'transparent', borderColor: colors.borderMuted }
              ]}
            >
              <Text style={[styles.tagText, { color: colors.textTertiary }]} selectable={false}>
                +{tagOverflowCount}
              </Text>
            </View>
          ) : null}
        </View>
      )}

      {/* On Mobile we always show the action buttons according to the original code "Builder isMobile" logic */}
      <View style={[styles.actionsDivider, { backgroundColor: colors.borderMuted }]} />
      <View style={styles.footerRow}>
        <View style={styles.metaStatsRow}>
          {meta.imageCount > 0 ? (
            <View
              testID="diary-card-image-count"
              style={[styles.metaStatPill, { backgroundColor: colors.bgSurfaceHighest }]}
            >
              <ImageIcon size={12} color={colors.textTertiary} strokeWidth={DEFAULT_STROKE_WIDTH} />
              <Text
                style={[styles.metaStatText, { color: colors.textTertiary }]}
                selectable={false}
              >
                {meta.imageCount}
              </Text>
            </View>
          ) : null}
          {meta.attachmentCount > 0 ? (
            <View
              testID="diary-card-attachment-count"
              style={[styles.metaStatPill, { backgroundColor: colors.bgSurfaceHighest }]}
            >
              <Paperclip size={12} color={colors.textTertiary} strokeWidth={DEFAULT_STROKE_WIDTH} />
              <Text
                style={[styles.metaStatText, { color: colors.textTertiary }]}
                selectable={false}
              >
                {meta.attachmentCount}
              </Text>
            </View>
          ) : null}
          <Text
            testID="diary-card-word-count"
            style={[styles.wordCountText, { color: colors.textTertiary }]}
            selectable={false}
          >
            {t('diary.word_count', '{{total}} 字', { total: meta.wordCount })}
          </Text>
        </View>

        <View style={styles.actionsBox}>
          <TouchableOpacity
            onPress={onEdit}
            style={styles.actionBtn}
            activeOpacity={0.7}
            disallowInterruption
          >
            <Text style={[styles.editText, { color: colors.textSecondary }]} selectable={false}>
              {t('common.edit')}
            </Text>
          </TouchableOpacity>
          <TouchableOpacity
            onPress={onDelete}
            style={styles.actionBtn}
            activeOpacity={0.7}
            disallowInterruption
          >
            <Text style={[styles.deleteText, { color: colors.error }]} selectable={false}>
              {t('common.delete')}
            </Text>
          </TouchableOpacity>
        </View>
      </View>
    </TouchableOpacity>
  )
}, areDiaryCardPropsEqual)
