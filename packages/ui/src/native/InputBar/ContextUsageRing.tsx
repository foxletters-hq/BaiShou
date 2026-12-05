import React, { useCallback, useMemo, useState } from 'react'
import {
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View
} from 'react-native'
import Svg, { Circle } from 'react-native-svg'
import { RefreshCw, X } from 'lucide-react-native'
import { useTranslation } from 'react-i18next'
import {
  cacheHitPercent,
  clampRingPercent,
  formatContextTokenCount,
  lastRoundPromptTokens,
  lastRoundUsagePercent,
  type ContextOccupancySegment,
  type LastRoundTokenUsage
} from '@baishou/shared'
import { useNativeTheme } from '../theme'
import { contextUsageRingStyles as styles } from './context-usage-ring.styles'

const RING_SIZE = 20
const RING_STROKE = 2.4

export interface ContextUsageCumulative {
  inputTokens: number
  outputTokens: number
  cacheReadTokens: number
  cacheWriteTokens: number
  estimatedCost: string
  costUnavailable?: boolean
}

export interface ContextUsageRingProps {
  lastRound: LastRoundTokenUsage | null
  contextWindow: number
  occupancy?: ContextOccupancySegment[]
  cumulative: ContextUsageCumulative
  pricingLastUpdated?: Date | null
  onRefreshPricing?: () => Promise<{ success: boolean; error?: string }>
  hasChatBackground?: boolean
}

export interface ContextUsageDetailModalProps extends ContextUsageRingProps {
  visible: boolean
  onClose: () => void
}

export function ringTone(percent: number): 'idle' | 'warn' | 'alert' {
  if (percent >= 90) return 'alert'
  if (percent >= 75) return 'warn'
  return 'idle'
}

export function resolveContextUsageMetrics(params: {
  lastRound: LastRoundTokenUsage | null
  contextWindow: number
  occupancy?: ContextOccupancySegment[]
  colors: ReturnType<typeof useNativeTheme>['colors']
  isDark: boolean
}) {
  const { lastRound, contextWindow, occupancy = [], colors, isDark } = params
  const usedTokens = lastRound ? lastRoundPromptTokens(lastRound) : 0
  const hitPercent = lastRound ? cacheHitPercent(lastRound) : null
  const percent = lastRoundUsagePercent(usedTokens, contextWindow)
  const occupancySegments = occupancy.filter((segment) => segment.tokens > 0)
  const ringPercent = clampRingPercent(percent)
  const tone = ringTone(ringPercent)
  const strokeColor =
    tone === 'alert' ? colors.error : tone === 'warn' ? colors.warning : colors.primary
  const trackColor = isDark ? 'rgba(255, 255, 255, 0.16)' : 'rgba(15, 23, 42, 0.12)'
  const segmentColors: Record<ContextOccupancySegment['id'], string> = {
    conversation: colors.primary,
    tools: colors.warning,
    system: colors.textTertiary
  }
  return {
    usedTokens,
    hitPercent,
    percent,
    occupancySegments,
    ringPercent,
    strokeColor,
    trackColor,
    segmentColors
  }
}

function formatPricingUpdated(date: Date | null | undefined, unknownLabel: string): string {
  if (!date) return unknownLabel
  const pad = (n: number) => n.toString().padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`
}

function resolveOccupancySegmentLabel(
  id: ContextOccupancySegment['id'],
  t: (key: string, fallback: string) => string
): string {
  switch (id) {
    case 'conversation':
      return t('agent.context_usage_segment_conversation', '对话')
    case 'tools':
      return t('agent.context_usage_segment_tools', '工具结果')
    case 'system':
      return t('agent.context_usage_segment_system', '系统与其它')
  }
}

export const ContextUsageDetailModal: React.FC<ContextUsageDetailModalProps> = ({
  visible,
  onClose,
  lastRound,
  contextWindow,
  occupancy = [],
  cumulative,
  pricingLastUpdated,
  onRefreshPricing
}) => {
  const { t } = useTranslation()
  const { colors, isDark } = useNativeTheme()
  const [isRefreshing, setIsRefreshing] = useState(false)
  const [refreshError, setRefreshError] = useState<string | null>(null)

  const metrics = useMemo(
    () =>
      resolveContextUsageMetrics({
        lastRound,
        contextWindow,
        occupancy,
        colors,
        isDark
      }),
    [colors, contextWindow, isDark, lastRound, occupancy]
  )

  const handleRefresh = useCallback(async () => {
    if (!onRefreshPricing || isRefreshing) return
    setIsRefreshing(true)
    setRefreshError(null)
    try {
      const result = await onRefreshPricing()
      if (!result.success) {
        setRefreshError(result.error || t('agent.chat.pricing_refresh_failed', '请检查网络环境'))
      }
    } catch (err) {
      setRefreshError(
        err instanceof Error
          ? err.message
          : t('agent.chat.pricing_refresh_failed', '请检查网络环境')
      )
    } finally {
      setIsRefreshing(false)
    }
  }, [onRefreshPricing, isRefreshing, t])

  if (!visible) return null

  const {
    usedTokens,
    hitPercent,
    percent,
    occupancySegments,
    ringPercent,
    strokeColor,
    trackColor,
    segmentColors
  } = metrics

  return (
    <Modal
      visible
      transparent
      animationType="fade"
      statusBarTranslucent
      navigationBarTranslucent
      onRequestClose={onClose}
    >
      <View style={[styles.overlay, { backgroundColor: colors.bgOverlay }]}>
        <Pressable style={StyleSheet.absoluteFill} onPress={onClose} />
        <View
          style={[
            styles.sheet,
            { backgroundColor: colors.bgSurface, borderColor: colors.borderSubtle }
          ]}
        >
          <View style={styles.sheetHeader}>
            <View style={styles.headerTitleRow}>
              <Text style={[styles.sheetTitle, { color: colors.textPrimary }]}>
                {t('agent.context_usage_detail_title', '上下文占用')}
              </Text>
              <Text style={[styles.percentBadge, { color: strokeColor }]}>
                {percent == null ? t('agent.context_usage_no_window', '窗口未知') : `${percent}%`}
              </Text>
            </View>
            <TouchableOpacity onPress={onClose} hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}>
              <X size={18} color={colors.textSecondary} />
            </TouchableOpacity>
          </View>

          <ScrollView
            style={styles.scroll}
            contentContainerStyle={styles.scrollContent}
            showsVerticalScrollIndicator={false}
          >
            <Text style={[styles.summaryText, { color: colors.textSecondary }]}>
              {lastRound == null
                ? t('agent.context_usage_no_last_round', '还没有上一轮用量')
                : percent == null
                  ? t('agent.context_usage_no_window', '窗口未知')
                  : `${formatContextTokenCount(usedTokens)} / ${formatContextTokenCount(contextWindow)}`}
            </Text>

            <View style={[styles.barTrack, { backgroundColor: trackColor }]}>
              {occupancySegments.length > 0 && contextWindow > 0 ? (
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
              ) : (
                <View
                  style={{
                    height: '100%',
                    width: `${ringPercent}%`,
                    backgroundColor: strokeColor
                  }}
                />
              )}
            </View>

            {occupancySegments.map((seg) => (
              <View key={seg.id} style={styles.row}>
                <View style={styles.legendRow}>
                  <View style={[styles.legendDot, { backgroundColor: segmentColors[seg.id] }]} />
                  <Text style={[styles.rowLabel, { color: colors.textSecondary }]}>
                    {resolveOccupancySegmentLabel(seg.id, t)}
                  </Text>
                </View>
                <Text style={[styles.rowValue, { color: colors.textPrimary }]}>
                  {formatContextTokenCount(seg.tokens)}
                </Text>
              </View>
            ))}

            <View style={[styles.divider, { backgroundColor: colors.borderSubtle }]} />

            <Text style={[styles.sectionTitle, { color: colors.textPrimary }]}>
              {t('agent.context_usage_last_round', '上一轮用量')}
            </Text>
            {lastRound ? (
              <>
                <View style={styles.row}>
                  <Text style={[styles.rowLabel, { color: colors.textSecondary }]}>
                    {t('agent.chat.round_input', '输入')}
                  </Text>
                  <Text style={[styles.rowValue, { color: colors.textPrimary }]}>
                    {lastRound.inputTokens.toLocaleString()}
                  </Text>
                </View>
                <View style={styles.row}>
                  <Text style={[styles.rowLabel, { color: colors.textSecondary }]}>
                    {t('agent.chat.round_output', '输出')}
                  </Text>
                  <Text style={[styles.rowValue, { color: colors.textPrimary }]}>
                    {lastRound.outputTokens.toLocaleString()}
                  </Text>
                </View>
                {lastRound.cacheReadInputTokens > 0 ? (
                  <View style={styles.row}>
                    <Text style={[styles.rowLabel, { color: colors.textSecondary }]}>
                      {t('agent.chat.cost_cumulative_cache_read', '缓存读取')}
                    </Text>
                    <Text style={[styles.rowValue, { color: colors.textPrimary }]}>
                      {lastRound.cacheReadInputTokens.toLocaleString()}
                    </Text>
                  </View>
                ) : null}
                {hitPercent != null ? (
                  <View style={styles.row}>
                    <Text style={[styles.rowLabel, { color: colors.textSecondary }]}>
                      {t('agent.context_usage_cache_hit', '缓存命中')}
                    </Text>
                    <Text style={[styles.rowValue, { color: colors.textPrimary }]}>
                      {hitPercent}%
                    </Text>
                  </View>
                ) : null}
              </>
            ) : (
              <Text style={[styles.emptyHint, { color: colors.textTertiary }]}>
                {t('agent.context_usage_no_last_round', '还没有上一轮用量')}
              </Text>
            )}

            <View style={[styles.divider, { backgroundColor: colors.borderSubtle }]} />

            <Text style={[styles.sectionTitle, { color: colors.textPrimary }]}>
              {t('agent.chat.cost_cumulative_title', '累计 API 消耗')}
            </Text>
            <View style={styles.row}>
              <Text style={[styles.rowLabel, { color: colors.textSecondary }]}>
                {t('agent.chat.cost_cumulative_total', '累计费用')}
              </Text>
              <Text
                style={[
                  styles.rowValue,
                  { color: cumulative.costUnavailable ? colors.textTertiary : colors.textPrimary }
                ]}
              >
                {cumulative.costUnavailable
                  ? t('agent.chat.cost_unavailable', '无法统计')
                  : cumulative.estimatedCost}
              </Text>
            </View>
            <View style={styles.row}>
              <Text style={[styles.rowLabel, { color: colors.textSecondary }]}>
                {t('agent.chat.cost_cumulative_input', '累计输入')}
              </Text>
              <Text style={[styles.rowValue, { color: colors.textPrimary }]}>
                {cumulative.inputTokens.toLocaleString()} {t('agent.chat.tokens_unit', 'tokens')}
              </Text>
            </View>
            <View style={styles.row}>
              <Text style={[styles.rowLabel, { color: colors.textSecondary }]}>
                {t('agent.chat.cost_cumulative_output', '累计输出')}
              </Text>
              <Text style={[styles.rowValue, { color: colors.textPrimary }]}>
                {cumulative.outputTokens.toLocaleString()} {t('agent.chat.tokens_unit', 'tokens')}
              </Text>
            </View>

            {onRefreshPricing ? (
              <>
                <View style={[styles.divider, { backgroundColor: colors.borderSubtle }]} />
                <View style={styles.row}>
                  <Text style={[styles.rowLabel, { color: colors.textSecondary }]}>
                    {t('agent.chat.pricing_last_updated', '最后更新')}
                  </Text>
                  <View style={styles.refreshRow}>
                    <Text style={[styles.rowValue, { color: colors.textTertiary }]}>
                      {formatPricingUpdated(
                        pricingLastUpdated,
                        t('agent.chat.pricing_unknown', '未知')
                      )}
                    </Text>
                    <TouchableOpacity
                      onPress={() => void handleRefresh()}
                      disabled={isRefreshing}
                      hitSlop={{ top: 6, bottom: 6, left: 6, right: 6 }}
                    >
                      <RefreshCw size={13} color={colors.primary} />
                    </TouchableOpacity>
                  </View>
                </View>
                {refreshError ? (
                  <Text style={[styles.errorText, { color: colors.error }]}>{refreshError}</Text>
                ) : null}
              </>
            ) : null}
          </ScrollView>
        </View>
      </View>
    </Modal>
  )
}

export const ContextUsageRing: React.FC<ContextUsageRingProps> = (props) => {
  const { lastRound, contextWindow, occupancy = [], hasChatBackground = false } = props
  const { t } = useTranslation()
  const { colors, isDark } = useNativeTheme()
  const [open, setOpen] = useState(false)

  const { percent, ringPercent, strokeColor, trackColor } = resolveContextUsageMetrics({
    lastRound,
    contextWindow,
    occupancy,
    colors,
    isDark
  })
  const radius = (RING_SIZE - RING_STROKE) / 2
  const circumference = 2 * Math.PI * radius
  const dashOffset = circumference * (1 - ringPercent / 100)

  const usageLabel = useMemo(() => {
    if (percent == null) {
      return t('agent.context_usage_unknown', '上下文占用未知')
    }
    return t('agent.context_usage_percent', '上一轮上下文占用 {{percent}}%', { percent })
  }, [percent, t])

  const triggerSurface = hasChatBackground
    ? {
        backgroundColor: isDark ? 'rgba(32, 33, 37, 0.82)' : 'rgba(255, 255, 255, 0.85)',
        borderColor: isDark ? 'rgba(255, 255, 255, 0.15)' : 'rgba(0, 0, 0, 0.08)'
      }
    : {
        backgroundColor: isDark ? 'rgba(255, 255, 255, 0.05)' : 'rgba(15, 23, 42, 0.04)',
        borderColor: colors.borderSubtle
      }

  return (
    <>
      <TouchableOpacity
        onPress={() => setOpen(true)}
        activeOpacity={0.75}
        hitSlop={{ top: 8, bottom: 8, left: 6, right: 6 }}
        style={[styles.trigger, triggerSurface]}
        accessibilityRole="button"
        accessibilityLabel={usageLabel}
      >
        <Svg width={RING_SIZE} height={RING_SIZE} viewBox={`0 0 ${RING_SIZE} ${RING_SIZE}`}>
          <Circle
            cx={RING_SIZE / 2}
            cy={RING_SIZE / 2}
            r={radius}
            fill="none"
            stroke={trackColor}
            strokeWidth={RING_STROKE}
          />
          <Circle
            cx={RING_SIZE / 2}
            cy={RING_SIZE / 2}
            r={radius}
            fill="none"
            stroke={strokeColor}
            strokeWidth={RING_STROKE}
            strokeDasharray={`${circumference} ${circumference}`}
            strokeDashoffset={dashOffset}
            strokeLinecap="round"
            rotation={-90}
            originX={RING_SIZE / 2}
            originY={RING_SIZE / 2}
          />
        </Svg>
      </TouchableOpacity>

      <ContextUsageDetailModal visible={open} onClose={() => setOpen(false)} {...props} />
    </>
  )
}
