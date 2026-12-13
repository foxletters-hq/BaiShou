import React from 'react'
import { Pressable, ScrollView, Text, View } from 'react-native'
import { Cloud, HardDrive, Lock, ShieldCheck } from 'lucide-react-native'
import { useTranslation } from 'react-i18next'
import { Checkbox } from '../Checkbox/Checkbox'
import { scrollIndicatorStyle, useNativeTheme } from '../theme'
import { DEFAULT_STROKE_WIDTH } from '../../shared/icons/icon-sizes'
import {
  formatHistoryByteSize,
  formatHistoryTimestamp,
  isProtectedCloudHeadVersionItem,
  isProtectedHistoryVersionItem,
  resolveHistoryVersionSources,
  type DiaryHistoryPreviewResult,
  type DiaryHistoryVersionItem,
  type HistoryTimestampLabels
} from './diary-history.types'
import { diaryHistoryModalStyles as styles } from './diary-history-modal.styles'

export interface DiaryHistoryTimelinePaneProps {
  isWide: boolean
  versions: readonly DiaryHistoryVersionItem[]
  selectedId: string | null
  previewCache: Readonly<Record<string, DiaryHistoryPreviewResult>>
  timestampLabels: HistoryTimestampLabels
  onSelectVersion: (item: DiaryHistoryVersionItem) => void
  isBatchMode?: boolean
  selectedBatchIds?: ReadonlySet<string>
  onToggleBatchSelect?: (item: DiaryHistoryVersionItem, index: number) => void
}

export const DiaryHistoryTimelinePane: React.FC<DiaryHistoryTimelinePaneProps> = ({
  isWide,
  versions,
  selectedId,
  previewCache,
  timestampLabels,
  onSelectVersion,
  isBatchMode = false,
  selectedBatchIds,
  onToggleBatchSelect
}) => {
  const { t } = useTranslation()
  const { colors, isDark } = useNativeTheme()

  const renderVersionItem = (item: DiaryHistoryVersionItem, index: number) => {
    const isSelected = item.id === selectedId
    const resolvedChars = previewCache[item.id]?.charCount ?? item.charCount
    const sources = resolveHistoryVersionSources(item)
    const hasLocal = sources.includes('local')
    const hasCloud = sources.includes('cloud')
    const isLatest = index === 0 || Boolean(item.isLatest)
    const isCloudHead = isProtectedCloudHeadVersionItem(item)
    const isProtected = isProtectedHistoryVersionItem(item, index)
    const isBatchChecked = Boolean(isBatchMode && !isProtected && selectedBatchIds?.has(item.id))
    const isCardHighlighted = isBatchChecked || (!isBatchMode && isSelected)

    const handleCardPress = () => {
      if (isBatchMode && !isProtected && onToggleBatchSelect) {
        onToggleBatchSelect(item, index)
        return
      }
      onSelectVersion(item)
    }

    return (
      <Pressable
        key={item.id}
        onPress={handleCardPress}
        accessibilityRole={isBatchMode && !isProtected ? 'checkbox' : 'button'}
        accessibilityState={
          isBatchMode && !isProtected ? { checked: isBatchChecked } : { selected: isSelected }
        }
        style={[
          isWide ? styles.versionCardWide : styles.versionCardCompact,
          {
            backgroundColor: isCardHighlighted ? colors.primaryLight : colors.bgApp,
            borderColor: isCardHighlighted
              ? colors.primary
              : isSelected
                ? colors.primary
                : colors.borderMuted
          }
        ]}
      >
        <View style={styles.versionTopRow}>
          <View style={styles.versionTopLeft}>
            {isBatchMode ? (
              isProtected ? (
                <Lock size={12} color={colors.textTertiary} strokeWidth={DEFAULT_STROKE_WIDTH} />
              ) : (
                <Checkbox selected={isBatchChecked} />
              )
            ) : null}
            <Text
              style={[
                styles.versionTime,
                { color: isCardHighlighted || isSelected ? colors.primary : colors.textPrimary }
              ]}
              numberOfLines={1}
            >
              {formatHistoryTimestamp(item.createdAt, timestampLabels)}
            </Text>
          </View>
        </View>

        <View style={styles.versionBadgeRow}>
          {isLatest ? (
            <View style={[styles.sourceBadge, { backgroundColor: colors.primaryContainer }]}>
              <ShieldCheck size={11} color={colors.primary} strokeWidth={DEFAULT_STROKE_WIDTH} />
              <Text style={[styles.sourceBadgeText, { color: colors.primary }]}>
                {t('diary.history_latest_badge', '当前最新版')}
              </Text>
            </View>
          ) : isCloudHead ? (
            <View style={[styles.sourceBadge, { backgroundColor: colors.primaryContainer }]}>
              <ShieldCheck size={11} color={colors.primary} strokeWidth={DEFAULT_STROKE_WIDTH} />
              <Text style={[styles.sourceBadgeText, { color: colors.primary }]}>
                {t('diary.history_cloud_head_badge', '当前云端最新版')}
              </Text>
            </View>
          ) : null}

          {hasLocal ? (
            <View style={[styles.sourceBadge, { backgroundColor: colors.secondaryContainer }]}>
              <HardDrive
                size={11}
                color={colors.textSecondary}
                strokeWidth={DEFAULT_STROKE_WIDTH}
              />
              <Text style={[styles.sourceBadgeText, { color: colors.textSecondary }]}>
                {t('diary.history_source_local', '本机')}
              </Text>
            </View>
          ) : null}

          {hasCloud ? (
            <View style={[styles.sourceBadge, { backgroundColor: colors.primaryContainer }]}>
              <Cloud size={11} color={colors.primary} strokeWidth={DEFAULT_STROKE_WIDTH} />
              <Text style={[styles.sourceBadgeText, { color: colors.primary }]}>
                {t('diary.history_source_cloud', '白守云')}
              </Text>
            </View>
          ) : null}
        </View>

        <View style={styles.versionMetaRow}>
          {typeof resolvedChars === 'number' ? (
            <Text style={[styles.versionMetaText, { color: colors.textSecondary }]}>
              {t('diary.word_count', '{{total}} 字', { total: resolvedChars })}
            </Text>
          ) : null}
          <Text style={[styles.versionMetaText, { color: colors.textTertiary }]}>
            {formatHistoryByteSize(item.sizeBytes)}
          </Text>
          {item.summaryLabel ? (
            <Text
              style={[styles.versionMetaText, { color: colors.textTertiary }]}
              numberOfLines={1}
            >
              {item.summaryLabel}
            </Text>
          ) : null}
        </View>

        {isBatchMode && isProtected ? (
          <View style={styles.protectedBatchHintRow}>
            <Text
              style={[styles.protectedBatchHintText, { color: colors.textTertiary }]}
              numberOfLines={1}
            >
              {t('diary.history_current_protected_hint', '当前状态不可删除')}
            </Text>
          </View>
        ) : null}
      </Pressable>
    )
  }

  return (
    <View
      style={[
        isWide ? styles.timelineWide : styles.timelineCompact,
        {
          borderRightColor: colors.borderSubtle,
          borderBottomColor: colors.borderSubtle
        }
      ]}
    >
      <View style={styles.timelineHeader}>
        <Text style={[styles.timelineHeaderText, { color: colors.textSecondary }]}>
          {t('diary.history_timeline_label', '版本时间线')}
        </Text>
        <Text style={[styles.timelineCountText, { color: colors.textTertiary }]}>
          {t('diary.history_count', '共 {{count}} 个', { count: versions.length })}
        </Text>
      </View>
      {isWide ? (
        <ScrollView
          nestedScrollEnabled
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={styles.versionVerticalScroll}
          indicatorStyle={scrollIndicatorStyle(isDark)}
        >
          {versions.map(renderVersionItem)}
        </ScrollView>
      ) : (
        <ScrollView
          horizontal
          nestedScrollEnabled
          keyboardShouldPersistTaps="handled"
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.versionHorizontalScroll}
        >
          {versions.map(renderVersionItem)}
        </ScrollView>
      )}
    </View>
  )
}
