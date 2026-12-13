import { useTranslation } from 'react-i18next'
import React from 'react'
import { View, Text, Pressable, StyleSheet } from 'react-native'
import { Archive, BookOpen, ChevronRight, Sparkles } from 'lucide-react-native'
import { useNativeTheme } from '../../native/theme'
import { DEFAULT_STROKE_WIDTH } from '../../shared/icons/icon-sizes'
import { mobileTypography, sharedTokens } from '../../theme/tokens'

export interface DashboardHeroBannerProps {
  diaryCount?: number
  summaryCount?: number
  onOpenGallery?: () => void
}

/** 移动端回忆页页头卡片：与共同回忆、内容统计保持一致的纸面卡片层次，去除厚重左色条与品牌前缀 */
export const DashboardHeroBanner: React.FC<DashboardHeroBannerProps> = ({
  diaryCount,
  summaryCount,
  onOpenGallery
}) => {
  const { t } = useTranslation()
  const { colors } = useNativeTheme()
  const hasStats = typeof diaryCount === 'number' || typeof summaryCount === 'number'

  return (
    <View
      style={[
        styles.banner,
        {
          backgroundColor: colors.bgSurface,
          borderColor: colors.borderMuted
        }
      ]}
    >
      <View style={styles.headerRow}>
        <View style={[styles.iconBadge, { backgroundColor: colors.primaryLight }]}>
          <Sparkles size={18} color={colors.primary} strokeWidth={DEFAULT_STROKE_WIDTH} />
        </View>
        <View style={styles.headerContent}>
          <View style={styles.titleRow}>
            <Text style={[styles.title, { color: colors.textPrimary }]}>
              {t('summary.collective_memories_title', '回忆')}
            </Text>
            <View
              style={[
                styles.tag,
                {
                  backgroundColor: colors.bgApp,
                  borderColor: colors.borderMuted
                }
              ]}
            >
              <Text style={[styles.tagText, { color: colors.textSecondary }]}>
                {t('summary.shared_memory', '共同回忆')}
              </Text>
            </View>
          </View>
          <Text style={[styles.subtitle, { color: colors.textSecondary }]}>
            {t(
              'summary.algorithm_desc',
              '层层沉淀时光印记，凝练日常细节，构建我们共同的记忆脉络。'
            )}
          </Text>
        </View>
      </View>

      {hasStats ? (
        <View style={[styles.statsRow, { borderTopColor: colors.borderSubtle }]}>
          {typeof diaryCount === 'number' ? (
            <View
              style={[
                styles.statCapsule,
                {
                  backgroundColor: colors.bgApp,
                  borderColor: colors.borderMuted
                }
              ]}
            >
              <BookOpen size={13} color={colors.textSecondary} strokeWidth={DEFAULT_STROKE_WIDTH} />
              <Text style={[styles.statCapsuleText, { color: colors.textSecondary }]}>
                {t('summary.hero_diary_stat', '日记 {{count}}', { count: diaryCount })}
              </Text>
            </View>
          ) : null}
          {typeof summaryCount === 'number' ? (
            <Pressable
              onPress={onOpenGallery}
              disabled={!onOpenGallery}
              accessibilityRole={onOpenGallery ? 'button' : 'text'}
              style={({ pressed }) => [
                styles.statCapsule,
                {
                  backgroundColor: colors.bgApp,
                  borderColor: onOpenGallery ? colors.borderControl : colors.borderMuted,
                  opacity: pressed && onOpenGallery ? 0.75 : 1
                }
              ]}
            >
              <Archive
                size={13}
                color={onOpenGallery ? colors.primary : colors.textSecondary}
                strokeWidth={DEFAULT_STROKE_WIDTH}
              />
              <Text
                style={[
                  styles.statCapsuleText,
                  { color: onOpenGallery ? colors.primary : colors.textSecondary }
                ]}
              >
                {t('summary.hero_archive_stat', '归档 {{count}}', { count: summaryCount })}
              </Text>
              {onOpenGallery ? (
                <ChevronRight size={13} color={colors.primary} strokeWidth={DEFAULT_STROKE_WIDTH} />
              ) : null}
            </Pressable>
          ) : null}
        </View>
      ) : null}
    </View>
  )
}

const styles = StyleSheet.create({
  banner: {
    borderRadius: sharedTokens.radius.lg,
    borderWidth: 1,
    borderStyle: 'solid',
    padding: sharedTokens.spacing.mdPlus,
    gap: sharedTokens.spacing.smPlus
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: sharedTokens.spacing.smPlus
  },
  iconBadge: {
    width: 36,
    height: 36,
    borderRadius: sharedTokens.radius.control,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
    marginTop: sharedTokens.spacing.xxs
  },
  headerContent: {
    flex: 1,
    minWidth: 0
  },
  titleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: sharedTokens.spacing.sm
  },
  title: {
    fontSize: mobileTypography.title.fontSize,
    fontWeight: mobileTypography.title.fontWeight,
    letterSpacing: -0.3
  },
  tag: {
    paddingHorizontal: sharedTokens.spacing.sm,
    paddingVertical: sharedTokens.spacing.xxs,
    borderRadius: sharedTokens.radius.full,
    borderWidth: StyleSheet.hairlineWidth
  },
  tagText: {
    fontSize: mobileTypography.caption.fontSize,
    fontWeight: mobileTypography.caption.fontWeight
  },
  subtitle: {
    marginTop: sharedTokens.spacing.xs,
    fontSize: mobileTypography.secondary.fontSize,
    lineHeight: 19
  },
  statsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: sharedTokens.spacing.sm,
    paddingTop: sharedTokens.spacing.sm,
    borderTopWidth: StyleSheet.hairlineWidth
  },
  statCapsule: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: sharedTokens.spacing.xs,
    paddingHorizontal: sharedTokens.spacing.smPlus,
    paddingVertical: sharedTokens.spacing.xs,
    borderRadius: sharedTokens.radius.full,
    borderWidth: StyleSheet.hairlineWidth
  },
  statCapsuleText: {
    fontSize: mobileTypography.caption.fontSize,
    fontWeight: '600',
    fontVariant: ['tabular-nums']
  }
})
