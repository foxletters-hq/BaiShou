import React, { useMemo } from 'react'
import { View, Text, Pressable } from 'react-native'
import { Check } from 'lucide-react-native'
import { useTranslation } from 'react-i18next'
import { cleanSessionSnippet } from '../../shared/clean-session-snippet.util'
import { useNativeTheme } from '../theme'
import type { AgentSession } from './agent-session-list.types'
import { formatSessionTime } from './agent-session-list.utils'
import { agentSessionListStyles as styles } from './agent-session-list.styles'

interface AgentSessionListItemProps {
  item: AgentSession
  isSelected?: boolean
  selectionMode?: boolean
  isChecked?: boolean
  onToggleSelect?: (id: string) => void
  onSelect: (id: string) => void
  onShowActions: (item: AgentSession) => void
}

export const AgentSessionListItem: React.FC<AgentSessionListItemProps> = React.memo(
  ({
    item,
    isSelected = false,
    selectionMode = false,
    isChecked = false,
    onToggleSelect,
    onSelect,
    onShowActions
  }) => {
    const { t } = useTranslation()
    const { colors } = useNativeTheme()
    const cleanedSnippet = useMemo(() => cleanSessionSnippet(item.snippet), [item.snippet])
    const highlighted = selectionMode ? isChecked : isSelected
    const activeBg = colors.primaryContainer ?? `${colors.primary}18`

    return (
      <Pressable
        style={({ pressed }) => [
          styles.item,
          {
            backgroundColor: pressed
              ? colors.bgSurfaceHigh
              : highlighted
                ? activeBg
                : colors.bgSurfacePaper,
            borderColor: highlighted ? colors.primary : colors.borderMuted
          }
        ]}
        onPress={() => {
          if (selectionMode) {
            onToggleSelect?.(item.id)
          } else {
            onSelect(item.id)
          }
        }}
        onLongPress={() => {
          if (selectionMode) {
            onToggleSelect?.(item.id)
          } else {
            onShowActions(item)
          }
        }}
        delayLongPress={400}
        accessibilityState={{ selected: highlighted }}
      >
        {!selectionMode && isSelected ? (
          <View style={[styles.activeAccent, { backgroundColor: colors.primary }]} />
        ) : null}
        {selectionMode ? (
          <View
            style={[
              styles.checkbox,
              {
                borderColor: isChecked ? colors.primary : colors.borderControl,
                backgroundColor: isChecked ? colors.primary : 'transparent'
              }
            ]}
          >
            {isChecked ? <Check size={12} color={colors.textOnPrimary} strokeWidth={2.5} /> : null}
          </View>
        ) : null}
        <View style={styles.itemContent}>
          <View style={styles.itemHeader}>
            <View style={styles.itemTitleWrap}>
              {item.isPinned && <Text style={styles.pinIcon}>📌</Text>}
              <Text
                style={[
                  styles.itemTitle,
                  { color: isSelected && !selectionMode ? colors.primary : colors.textPrimary },
                  isSelected && !selectionMode ? { fontWeight: '600' as const } : null
                ]}
                numberOfLines={1}
              >
                {item.title || t('agent.sessions.default_title', '新对话')}
              </Text>
            </View>
            <Text style={[styles.itemTime, { color: colors.textTertiary }]}>
              {formatSessionTime(item.lastMessageAt)}
            </Text>
          </View>
          {item.snippet && cleanedSnippet ? (
            <Text style={[styles.itemSnippet, { color: colors.textSecondary }]} numberOfLines={2}>
              {cleanedSnippet}
            </Text>
          ) : null}
        </View>
      </Pressable>
    )
  }
)
