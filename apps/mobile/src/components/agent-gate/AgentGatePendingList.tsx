import React, { useMemo } from 'react'
import { View, Text, Pressable, StyleSheet, ScrollView } from 'react-native'
import { useTranslation } from 'react-i18next'
import { selectGroupedPending, useAgentGateInboxStore } from '@baishou/store'
import { resolveScopeLabel, useNativeTheme } from '@baishou/ui/native'
import { mobileTypography, sharedTokens } from '@baishou/ui/theme/tokens'
import { filterCrossSessionPendingRequests } from './agent-gate-pending-list.util'

export { filterCrossSessionPendingRequests }

export interface AgentGatePendingListProps {
  currentSessionId?: string | null
  sessions?: ReadonlyArray<{ id: string; title?: string }>
  onSelect: (sessionId: string, requestId: string) => void
}

/** Agent 页跨会话待确认提示条：仅在存在其他会话待确认项时悬浮在输入栏上方，点击切换并聚焦 */
export const AgentGatePendingList: React.FC<AgentGatePendingListProps> = React.memo(
  function AgentGatePendingList({ currentSessionId, sessions, onSelect }) {
    const { t } = useTranslation()
    const { colors } = useNativeTheme()
    const groups = useAgentGateInboxStore(selectGroupedPending)

    const crossSessionRequests = useMemo(
      () => filterCrossSessionPendingRequests(groups, currentSessionId),
      [groups, currentSessionId]
    )

    const sessionTitleMap = useMemo(() => {
      const map = new Map<string, string>()
      for (const item of sessions ?? []) {
        if (item.id && item.title?.trim()) {
          map.set(item.id, item.title.trim())
        }
      }
      return map
    }, [sessions])

    const count = crossSessionRequests.length
    if (count <= 0) return null

    return (
      <View
        style={[
          styles.wrap,
          { borderColor: colors.borderMuted, backgroundColor: colors.bgSurface }
        ]}
      >
        <Text style={[styles.title, { color: colors.textSecondary }]}>
          {t('agent_gate.pending_list_title', '待确认 · {{count}}', { count })}
        </Text>
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.row}
        >
          {crossSessionRequests.map((request) => {
            const scopeLabel = resolveScopeLabel(request)
            const sessionTitle =
              sessionTitleMap.get(request.sessionId) ||
              t('agent_gate.pending_other_session', '其他会话')
            const metaText = scopeLabel ? `${scopeLabel} · ${sessionTitle}` : sessionTitle

            return (
              <Pressable
                key={request.id}
                onPress={() => {
                  useAgentGateInboxStore.getState().setFocusedRequest(request.sessionId, request.id)
                  onSelect(request.sessionId, request.id)
                }}
                style={[
                  styles.chip,
                  {
                    borderColor: colors.borderSubtle,
                    backgroundColor: colors.bgSurfaceHigh
                  }
                ]}
              >
                <Text style={[styles.chipTitle, { color: colors.textPrimary }]} numberOfLines={1}>
                  {request.title}
                </Text>
                <Text style={[styles.chipMeta, { color: colors.textTertiary }]} numberOfLines={1}>
                  {metaText}
                </Text>
              </Pressable>
            )
          })}
        </ScrollView>
      </View>
    )
  }
)

const styles = StyleSheet.create({
  wrap: {
    marginHorizontal: sharedTokens.spacing.smPlus,
    marginBottom: sharedTokens.spacing.sm,
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: sharedTokens.radius.md,
    paddingHorizontal: sharedTokens.spacing.mdTight,
    paddingVertical: sharedTokens.spacing.sm,
    gap: sharedTokens.spacing.xsPlus
  },
  title: {
    fontSize: mobileTypography.caption.fontSize,
    fontWeight: '600'
  },
  row: {
    gap: sharedTokens.spacing.sm,
    paddingRight: sharedTokens.spacing.xs
  },
  chip: {
    maxWidth: 220,
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: sharedTokens.radius.control,
    paddingHorizontal: sharedTokens.spacing.smPlus,
    paddingVertical: sharedTokens.spacing.xsPlus,
    gap: sharedTokens.spacing.xxs
  },
  chipTitle: {
    fontSize: mobileTypography.caption.fontSize,
    fontWeight: '600'
  },
  chipMeta: {
    fontSize: mobileTypography.caption.fontSize
  }
})
