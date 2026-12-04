import React, { useEffect, useRef, useState } from 'react'
import { Pressable, StyleSheet, Text, View } from 'react-native'
import { Sparkles } from 'lucide-react-native'
import {
  AssistantAvatar,
  CompressionActivityBar,
  CompressionDivider,
  ShimmerLoadingText,
  getChatOverBackgroundMetaTextStyle,
  useNativeTheme
} from '@baishou/ui/native'
import { mobileTypography, sharedTokens } from '@baishou/ui/theme/tokens'
import type { MobileCompactionAnchor } from '../../../hooks/useAgentSession.helpers'
import { EMPTY_CHAT_AVATAR_SIZE } from '../agent-screen.constants'
import { agentScreenStyles as screenStyles } from '../agent-screen.styles'

export const AGENT_STARTER_DISPLAY_COUNT = 4

export function buildAgentStarterPrompts(t: (key: string, fallback?: string) => string): string[] {
  return [
    t('agent.chat.starter_today_weather', '今天天气怎么样？'),
    t('agent.chat.starter_weekly_diary', '回顾我这周的日记'),
    t('agent.chat.starter_mood_review', '聊聊最近的心情变化'),
    t('agent.chat.starter_focus_summary', '梳理近期的关注重点'),
    t('agent.chat.starter_daily_chat', '聊聊今天发生的事'),
    t('agent.chat.starter_diary_inspiration', '今天日记写点什么？'),
    t('agent.chat.starter_meal_idea', '今天吃点什么好呢？'),
    t('agent.chat.starter_past_today', '翻翻以前写过的日常'),
    t('agent.chat.starter_relax_topic', '陪我随便聊聊天吧'),
    t('agent.chat.starter_plan_tomorrow', '帮我理理明天的安排')
  ]
}

export function pickStarterPromptIndices(
  poolSize: number,
  count = AGENT_STARTER_DISPLAY_COUNT,
  randomFn: () => number = Math.random
): number[] {
  if (poolSize <= 0 || count <= 0) return []
  const targetCount = Math.min(count, poolSize)
  const indices = Array.from({ length: poolSize }, (_, i) => i)
  for (let i = 0; i < targetCount; i++) {
    const raw = Math.floor(randomFn() * (poolSize - i))
    const offset = Math.max(0, Math.min(poolSize - 1 - i, raw))
    const swapIdx = i + offset
    const current = indices[i]!
    indices[i] = indices[swapIdx]!
    indices[swapIdx] = current
  }
  return indices.slice(0, targetCount)
}

export function chunkStarterRows<T>(items: readonly T[], perRow = 2): T[][] {
  if (perRow <= 0 || items.length === 0) return []
  const rows: T[][] = []
  for (let i = 0; i < items.length; i += perRow) {
    rows.push(items.slice(i, i + perRow))
  }
  return rows
}

export interface AgentEmptyStateViewProps {
  emptyOffsetTop: number
  chatAiProfile: {
    name: string
    emoji?: string
    avatarPath?: string | null
    resolvedAvatarUri?: string | null
  }
  greetingLines: string[]
  showIdleGreeting: boolean
  hasChatBackground: boolean
  metaTone?: 'light' | 'dark' | boolean
  t: (key: string, fallback?: string) => string
  currentSessionId?: string | null
  isIndexing?: boolean
  onStarterPress?: (prompt: string) => void
}

export const AgentEmptyStateView: React.FC<AgentEmptyStateViewProps> = ({
  emptyOffsetTop,
  chatAiProfile,
  greetingLines,
  showIdleGreeting,
  hasChatBackground,
  metaTone,
  t,
  currentSessionId,
  isIndexing = false,
  onStarterPress
}) => {
  const { colors, isDark } = useNativeTheme()
  const resolvedMetaTone = metaTone ?? hasChatBackground
  const emptyMetaStyle = getChatOverBackgroundMetaTextStyle(resolvedMetaTone)

  const cardBg = hasChatBackground
    ? isDark
      ? 'rgba(28, 30, 36, 0.78)'
      : 'rgba(255, 255, 255, 0.84)'
    : colors.bgSurface
  const cardPressedBg = hasChatBackground
    ? isDark
      ? 'rgba(40, 44, 54, 0.88)'
      : 'rgba(241, 245, 249, 0.94)'
    : colors.bgSurfaceHigh
  const cardBorder = hasChatBackground
    ? isDark
      ? 'rgba(255, 255, 255, 0.14)'
      : 'rgba(15, 23, 42, 0.08)'
    : colors.borderCard

  const starterPool = buildAgentStarterPrompts(t)
  const [starterIndices, setStarterIndices] = useState(() =>
    pickStarterPromptIndices(starterPool.length, AGENT_STARTER_DISPLAY_COUNT)
  )
  const prevResetRef = useRef({
    showIdleGreeting,
    currentSessionId: currentSessionId ?? null
  })

  useEffect(() => {
    const prev = prevResetRef.current
    const normalizedSessionId = currentSessionId ?? null
    const enteredIdle = showIdleGreeting && !prev.showIdleGreeting
    const switchedSession = normalizedSessionId !== prev.currentSessionId
    if (enteredIdle || switchedSession) {
      setStarterIndices(pickStarterPromptIndices(starterPool.length, AGENT_STARTER_DISPLAY_COUNT))
    }
    prevResetRef.current = {
      showIdleGreeting,
      currentSessionId: normalizedSessionId
    }
  }, [showIdleGreeting, currentSessionId, starterPool.length])

  const visibleStarters = starterIndices
    .map((index) => starterPool[index])
    .filter((prompt): prompt is string => Boolean(prompt))
  const starterRows = chunkStarterRows(visibleStarters, 2)

  if (isIndexing && !currentSessionId) {
    return (
      <View style={[screenStyles.empty, styles.indexingWrap, { marginTop: emptyOffsetTop }]}>
        <ShimmerLoadingText
          visible
          mode="inline"
          label={t('storage.indexing_title', '正在恢复日记索引')}
          hasChatBackground={hasChatBackground}
          metaTone={typeof metaTone === 'string' ? metaTone : undefined}
          fadeInMs={0}
          style={styles.indexingShimmer}
        />
        <Text style={[styles.indexingDesc, { color: colors.textSecondary }, emptyMetaStyle]}>
          {t(
            'storage.indexing_desc',
            '数据没有丢失。白守已经连接到本地存储，正在扫描日记、会话和总结；数据较多时可能需要约一分钟。'
          )}
        </Text>
      </View>
    )
  }

  return (
    <View style={[screenStyles.empty, { marginTop: emptyOffsetTop }]}>
      <View style={screenStyles.emptyAvatar}>
        <AssistantAvatar
          avatarPath={chatAiProfile.avatarPath}
          resolvedAvatarUri={chatAiProfile.resolvedAvatarUri}
          emoji={chatAiProfile.emoji}
          size={EMPTY_CHAT_AVATAR_SIZE}
        />
      </View>
      <View style={screenStyles.emptyGreeting}>
        {greetingLines.map((line, lineIndex) => (
          <Text
            key={`${lineIndex}:${line}`}
            style={[screenStyles.emptyText, { color: colors.textPrimary }, emptyMetaStyle]}
          >
            {line}
          </Text>
        ))}
      </View>

      {onStarterPress && starterRows.length > 0 ? (
        <View style={styles.startersGrid}>
          {starterRows.map((row, rowIndex) => (
            <View key={`starter-row-${rowIndex}`} style={styles.starterRow}>
              {row.map((prompt) => (
                <Pressable
                  key={prompt}
                  onPress={() => onStarterPress(prompt)}
                  style={({ pressed }) => [
                    styles.starterCard,
                    {
                      backgroundColor: pressed ? cardPressedBg : cardBg,
                      borderColor: cardBorder
                    }
                  ]}
                >
                  <Sparkles size={13} color={colors.primary} />
                  <Text
                    style={[styles.starterText, { color: colors.textPrimary }]}
                    numberOfLines={1}
                  >
                    {prompt}
                  </Text>
                </Pressable>
              ))}
            </View>
          ))}
        </View>
      ) : null}
    </View>
  )
}

export const AgentStickyCompactionHeader: React.FC<{
  anchor: MobileCompactionAnchor | null | undefined
  visibleMessageIds: ReadonlySet<string>
}> = ({ anchor, visibleMessageIds }) => {
  if (!anchor || anchor.record.status === 'failed') return null
  if (visibleMessageIds.has(anchor.messageId)) return null
  const summary = anchor.record.streamTranscript ?? ''
  const reasoning = anchor.record.streamReasoning ?? ''
  if (!summary.trim() && !reasoning.trim()) return null

  return (
    <View style={styles.stickyCompaction}>
      <CompressionActivityBar
        phase={anchor.record.phase ?? 'auto'}
        summary={summary}
        reasoning={reasoning}
        isActive={false}
        thoughtDurationMs={anchor.record.thoughtDurationMs}
        summaryDurationMs={anchor.record.summaryDurationMs}
      />
      <CompressionDivider />
    </View>
  )
}

const styles = StyleSheet.create({
  indexingWrap: {
    paddingHorizontal: sharedTokens.spacing.xl,
    gap: sharedTokens.spacing.smPlus
  },
  indexingShimmer: {
    flex: 0,
    paddingHorizontal: 0
  },
  indexingDesc: {
    fontSize: mobileTypography.secondary.fontSize,
    lineHeight: 22,
    textAlign: 'center'
  },
  startersGrid: {
    marginTop: sharedTokens.spacing.md,
    width: '100%',
    maxWidth: 360,
    gap: sharedTokens.spacing.sm
  },
  starterRow: {
    flexDirection: 'row',
    gap: sharedTokens.spacing.sm
  },
  starterCard: {
    flex: 1,
    minWidth: 0,
    flexDirection: 'row',
    alignItems: 'center',
    gap: sharedTokens.spacing.xsPlus,
    paddingHorizontal: sharedTokens.spacing.smPlus,
    paddingVertical: sharedTokens.spacing.smPlus,
    borderRadius: sharedTokens.radius.md,
    borderWidth: 1
  },
  starterText: {
    flex: 1,
    minWidth: 0,
    fontSize: mobileTypography.secondary.fontSize,
    fontWeight: '400',
    lineHeight: 20,
    includeFontPadding: false
  },
  stickyCompaction: {
    width: '100%',
    marginBottom: sharedTokens.spacing.xs
  }
})
