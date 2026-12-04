import React, { useCallback, useEffect, useMemo, useState } from 'react'
import { Pressable, StyleSheet, Text, View } from 'react-native'
import { useTranslation } from 'react-i18next'
import { resolveAgentToolActionLabel } from '@baishou/shared'
import { formatToolDurationMs, type AgentToolChainItemModel } from '../../shared/agent-tool-chain'
import {
  getToolDisplayName,
  getToolRowSubtitle,
  resolveCompanionAskPresentation,
  type ToolCopyTranslate,
  type ToolInvocationLike
} from '../../shared/tool-result.util'
import { ThinkChevron, ToolStatusIcon } from '../AgentThinkSection/ThinkStatusIcon'
import { CollapsibleHeight } from '../CollapsibleHeight'
import { useNativeTheme } from '../theme'
import {
  companionAskWaitingSubtitle,
  isCompanionAskAwaitingAnswer
} from '../../shared/companion-ask-list.util'
import { ToolResultContent } from './ToolResultContent'
import { mobileTypography, sharedTokens } from '../../theme/tokens'

const COLLAPSE_DURATION_MS = 250

function resolveSessionRecallFallbackSubtitle(
  invocation: ToolInvocationLike | undefined,
  isLoading: boolean,
  t: (key: string, options?: Record<string, unknown>) => string
): string {
  if (isLoading) {
    return String(t('agent.chat.session_recall_calling', { defaultValue: '正在翻阅早期对话…' }))
  }
  const args = invocation?.args
  const record =
    args != null && typeof args === 'object' && !Array.isArray(args)
      ? (args as Record<string, unknown>)
      : null
  if (record?.mode === 'image') {
    const rawName =
      typeof record.image_file_name === 'string'
        ? record.image_file_name.trim()
        : typeof record.image_name === 'string'
          ? record.image_name.trim()
          : typeof record.file_name === 'string'
            ? record.file_name.trim()
            : ''
    if (rawName) {
      return String(
        t('agent.chat.session_recall_viewing_image', {
          name: rawName,
          defaultValue: '正在重新查看历史图片：{{name}}'
        })
      )
    }
  }
  return String(
    t('agent.chat.session_recall_reading_messages', {
      defaultValue: '正在回溯未压缩原话'
    })
  )
}

export interface AgentToolThinkItemProps {
  model: AgentToolChainItemModel
  autoExpand?: boolean
}

export const AgentToolThinkItem = React.memo(function AgentToolThinkItem({
  model,
  autoExpand = false
}: AgentToolThinkItemProps) {
  const { t } = useTranslation()
  const { colors } = useNativeTheme()
  const [expanded, setExpanded] = useState(false)
  const [keepMounted, setKeepMounted] = useState(expanded)

  useEffect(() => {
    if (expanded) {
      setKeepMounted(true)
      return
    }
    const timer = setTimeout(() => setKeepMounted(false), COLLAPSE_DURATION_MS)
    return () => clearTimeout(timer)
  }, [expanded])

  const isLoading = model.status === 'loading'
  const invocation = model.invocation as ToolInvocationLike | undefined
  const askPresentation = useMemo(() => {
    if (!invocation || model.status === 'error') return null
    return resolveCompanionAskPresentation(invocation)
  }, [invocation, model.status])
  const hasAskResult =
    invocation?.result !== undefined && invocation.result !== null && invocation.result !== ''
  const awaitingAsk =
    model.toolName === 'companion_ask' &&
    isLoading &&
    (askPresentation == null ||
      isCompanionAskAwaitingAnswer(askPresentation, { hasResult: hasAskResult }))
  const canExpand = Boolean(model.hasContent && invocation && !isLoading && !awaitingAsk)

  useEffect(() => {
    if (autoExpand && canExpand) {
      setExpanded(true)
    }
  }, [autoExpand, canExpand])

  const displayTitle = useMemo(() => {
    if (awaitingAsk) {
      return String(t('agent.tools.companion_ask_asking', { defaultValue: '正在提问...' }))
    }
    if (invocation != null) {
      return getToolDisplayName(invocation, (key, fallback) =>
        String(t(key, { defaultValue: fallback ?? key }))
      )
    }
    return resolveAgentToolActionLabel(model.toolName, (key, fallback) =>
      String(t(key, { defaultValue: fallback ?? key }))
    )
  }, [awaitingAsk, invocation, model.toolName, t])

  const subtitle = useMemo(() => {
    if (awaitingAsk) {
      return companionAskWaitingSubtitle(askPresentation)
    }
    const baseSubtitle = getToolRowSubtitle(
      invocation,
      model.status,
      t as unknown as ToolCopyTranslate
    )
    if (baseSubtitle) {
      return baseSubtitle
    }
    if (model.toolName === 'session_recall') {
      return resolveSessionRecallFallbackSubtitle(invocation, isLoading, (key, options) =>
        String(t(key, options))
      )
    }
    return undefined
  }, [askPresentation, awaitingAsk, invocation, isLoading, model.status, model.toolName, t])

  const handleToggle = useCallback(() => {
    if (!canExpand) return
    setExpanded((prev) => !prev)
  }, [canExpand])

  const showContent = Boolean(canExpand && invocation && (expanded || keepMounted))

  return (
    <View style={styles.root}>
      <Pressable
        style={styles.statusRow}
        onPress={canExpand ? handleToggle : undefined}
        disabled={!canExpand}
        accessibilityRole="button"
        accessibilityState={{ expanded: canExpand ? expanded : undefined }}
      >
        <ToolStatusIcon
          toolName={model.toolName}
          loading={isLoading || awaitingAsk}
          status={model.status}
          color={colors.textSecondary}
          errorColor={colors.error}
        />
        <Text style={[styles.statusText, { color: colors.textSecondary }]} numberOfLines={1}>
          {displayTitle}
        </Text>
        {subtitle ? (
          <>
            <Text style={[styles.sep, { color: colors.textTertiary }]}>·</Text>
            <Text style={[styles.subtitle, { color: colors.textTertiary }]} numberOfLines={1}>
              {subtitle}
            </Text>
          </>
        ) : (
          <View style={styles.spacer} />
        )}
        {model.durationMs != null && model.durationMs > 0 ? (
          <Text style={[styles.duration, { color: colors.textTertiary }]}>
            {formatToolDurationMs(model.durationMs)}
          </Text>
        ) : null}
        {canExpand ? <ThinkChevron expanded={expanded} color={colors.textTertiary} /> : null}
      </Pressable>

      {canExpand && invocation ? (
        <CollapsibleHeight expanded={expanded} animation="ease" durationMs={COLLAPSE_DURATION_MS}>
          {showContent ? (
            <View
              style={[
                styles.content,
                {
                  borderLeftColor: colors.borderMuted,
                  paddingTop: sharedTokens.spacing.sm
                }
              ]}
            >
              <ToolResultContent invocation={invocation} />
            </View>
          ) : null}
        </CollapsibleHeight>
      ) : null}
    </View>
  )
})

const styles = StyleSheet.create({
  root: {
    width: '100%'
  },
  statusRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: sharedTokens.spacing.xsPlus,
    alignSelf: 'stretch',
    width: '100%',
    minHeight: 22
  },
  statusText: {
    flexShrink: 0,
    fontSize: mobileTypography.secondary.fontSize,
    lineHeight: 20,
    fontWeight: '400'
  },
  sep: {
    flexShrink: 0,
    fontSize: mobileTypography.caption.fontSize,
    lineHeight: 20
  },
  subtitle: {
    flex: 1,
    flexShrink: 1,
    minWidth: 0,
    fontSize: mobileTypography.secondary.fontSize,
    lineHeight: 20
  },
  spacer: {
    flex: 1
  },
  duration: {
    fontSize: mobileTypography.caption.fontSize,
    fontVariant: ['tabular-nums']
  },
  content: {
    width: '100%',
    paddingLeft: sharedTokens.spacing.mdTight,
    borderLeftWidth: 2
  }
})
