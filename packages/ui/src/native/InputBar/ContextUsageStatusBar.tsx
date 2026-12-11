import React from 'react'
import { Pressable, StyleSheet, Text, View } from 'react-native'
import { ChevronRight } from 'lucide-react-native'
import { useTranslation } from 'react-i18next'
import { formatContextTokenCount } from '@baishou/shared'
import { useNativeTheme } from '../theme'
import { mobileTypography, sharedTokens } from '../../theme/tokens'
import { resolveContextUsageMetrics, type ContextUsageRingProps } from './ContextUsageRing'

export interface ContextUsageStatusBarProps extends ContextUsageRingProps {
  onPress?: () => void
  grouped?: boolean
}

export const ContextUsageStatusBar: React.FC<ContextUsageStatusBarProps> = ({
  lastRound,
  contextWindow,
  occupancy = [],
  onPress,
  grouped = false
}) => {
  const { t } = useTranslation()
  const { colors, isDark } = useNativeTheme()

  const {
    usedTokens,
    percent,
    occupancySegments,
    ringPercent,
    strokeColor,
    trackColor,
    segmentColors
  } = resolveContextUsageMetrics({
    lastRound,
    contextWindow,
    occupancy,
    colors,
    isDark
  })

  const statusText =
    contextWindow > 0
      ? `${formatContextTokenCount(usedTokens)} / ${formatContextTokenCount(contextWindow)} · ${percent ?? 0}%`
      : `${formatContextTokenCount(usedTokens)} ${t('agent.chat.tokens_unit', 'tokens')}`

  const cardSurface = colors.bgSurface
  const cardPressedSurface = isDark ? colors.bgSurfaceRaised : colors.bgSurfaceHigh
  const cardBorder = colors.borderSubtle

  return (
    <Pressable
      onPress={onPress}
      disabled={!onPress}
      accessibilityRole="button"
      accessibilityLabel={`${t('agent.chat.plus_panel_context_status', '模型上下文')} ${statusText}`}
      style={({ pressed }) => [
        styles.card,
        grouped ? styles.cardGrouped : null,
        {
          backgroundColor: pressed ? cardPressedSurface : grouped ? 'transparent' : cardSurface,
          borderColor: grouped ? 'transparent' : cardBorder
        }
      ]}
    >
      <View style={styles.topRow}>
        <Text style={[styles.label, { color: colors.textSecondary }]} numberOfLines={1}>
          {t('agent.chat.plus_panel_context_status', '模型上下文')}
        </Text>
        <View style={styles.valueWrap}>
          <Text style={[styles.valueText, { color: colors.textPrimary }]} numberOfLines={1}>
            {statusText}
          </Text>
          <ChevronRight size={13} color={colors.textTertiary} strokeWidth={2} />
        </View>
      </View>

      <View style={[styles.track, { backgroundColor: trackColor }]}>
        {occupancySegments.length > 0 && contextWindow > 0 && ringPercent > 0 ? (
          occupancySegments.map((seg) => (
            <View
              key={seg.id}
              style={{
                height: '100%',
                width: `${Math.max(1, (seg.tokens / Math.max(usedTokens, 1)) * ringPercent)}%`,
                backgroundColor: segmentColors[seg.id]
              }}
            />
          ))
        ) : ringPercent > 0 ? (
          <View
            style={{
              height: '100%',
              width: `${ringPercent}%`,
              backgroundColor: strokeColor
            }}
          />
        ) : null}
      </View>
    </Pressable>
  )
}

const styles = StyleSheet.create({
  card: {
    width: '100%',
    paddingHorizontal: sharedTokens.spacing.mdTight,
    paddingVertical: sharedTokens.spacing.sm,
    borderRadius: sharedTokens.radius.md,
    borderWidth: 1,
    gap: sharedTokens.spacing.xsPlus
  },
  cardGrouped: {
    borderRadius: 0,
    borderWidth: 0
  },
  topRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: sharedTokens.spacing.sm
  },
  label: {
    fontSize: mobileTypography.caption.fontSize,
    fontWeight: '500',
    flexShrink: 0
  },
  valueWrap: {
    flex: 1,
    minWidth: 0,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'flex-end',
    gap: sharedTokens.spacing.xxs
  },
  valueText: {
    fontSize: mobileTypography.caption.fontSize,
    fontWeight: '600',
    fontVariant: ['tabular-nums'],
    flexShrink: 1
  },
  track: {
    height: 6,
    borderRadius: sharedTokens.radius.full,
    flexDirection: 'row',
    overflow: 'hidden'
  }
})
