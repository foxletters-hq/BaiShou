import React from 'react'
import { Text, TouchableOpacity, View } from 'react-native'
import { ChevronsUpDown, Plus } from 'lucide-react-native'
import { useTranslation } from 'react-i18next'
import { AssistantAvatar, AssistantKindBadge, useNativeTheme } from '@baishou/ui/native'
import type { AssistantKind } from '@baishou/shared'
import { agentDrawerStyles as styles } from './agent-drawer.styles'

export interface AssistantSummary {
  id: string
  name: string
  description?: string
  emoji?: string
  avatarPath?: string
  displayAvatarUri?: string
  assistantKind?: AssistantKind
}

function DrawerAssistantAvatar({ assistant, size }: { assistant: AssistantSummary; size: number }) {
  return (
    <AssistantAvatar
      emoji={assistant.emoji}
      avatarPath={assistant.avatarPath}
      resolvedAvatarUri={assistant.displayAvatarUri}
      size={size}
    />
  )
}

export const AgentDrawerHeader: React.FC<{
  currentAssistant: AssistantSummary | null
  pinnedAssistants: AssistantSummary[]
  onShowAssistantPicker: () => void
  onSelectAssistant: (assistant: AssistantSummary) => void
  onCreate: () => void
  onClose: () => void
}> = ({
  currentAssistant,
  pinnedAssistants,
  onShowAssistantPicker,
  onSelectAssistant,
  onCreate,
  onClose
}) => {
  const { t } = useTranslation()
  const { colors } = useNativeTheme()
  const showPinnedRow =
    pinnedAssistants.length > 1 ||
    (pinnedAssistants.length === 1 && pinnedAssistants[0]?.id !== currentAssistant?.id)

  return (
    <>
      <TouchableOpacity
        style={[
          styles.currentCard,
          {
            backgroundColor: colors.bgSurfacePaper,
            borderColor: colors.borderMuted
          }
        ]}
        onPress={() => {
          onShowAssistantPicker()
          onClose()
        }}
        activeOpacity={0.75}
      >
        {currentAssistant ? (
          <>
            <DrawerAssistantAvatar assistant={currentAssistant} size={38} />
            <View style={styles.currentMeta}>
              <View style={styles.currentNameRow}>
                <Text style={[styles.currentName, { color: colors.textPrimary }]} numberOfLines={1}>
                  {currentAssistant.name}
                </Text>
                <AssistantKindBadge kind={currentAssistant.assistantKind} compact />
              </View>
              {currentAssistant.description ? (
                <Text
                  style={[styles.currentDesc, { color: colors.textSecondary }]}
                  numberOfLines={1}
                >
                  {currentAssistant.description}
                </Text>
              ) : null}
            </View>
            <ChevronsUpDown size={16} color={colors.textTertiary} strokeWidth={2} />
          </>
        ) : (
          <>
            <View style={[styles.avatarSkeleton, { backgroundColor: colors.bgSurfaceNormal }]} />
            <View style={styles.currentMeta}>
              <View style={[styles.lineSkeleton, { backgroundColor: colors.bgSurfaceNormal }]} />
              <View
                style={[
                  styles.lineSkeleton,
                  styles.lineSkeletonShort,
                  { backgroundColor: colors.bgSurfaceNormal }
                ]}
              />
            </View>
          </>
        )}
      </TouchableOpacity>

      {showPinnedRow ? (
        <View style={styles.pinnedRow}>
          {pinnedAssistants.map((assistant) => {
            const isSelected = currentAssistant?.id === assistant.id
            return (
              <TouchableOpacity
                key={assistant.id}
                style={[
                  styles.pinnedAvatar,
                  isSelected && {
                    borderColor: colors.primary,
                    backgroundColor: colors.primaryLight
                  }
                ]}
                onPress={() => {
                  if (!isSelected) {
                    onSelectAssistant(assistant)
                    onClose()
                  }
                }}
                accessibilityLabel={assistant.name}
              >
                <DrawerAssistantAvatar assistant={assistant} size={34} />
              </TouchableOpacity>
            )
          })}
        </View>
      ) : null}

      <TouchableOpacity
        style={[
          styles.newChatBtn,
          {
            backgroundColor: colors.bgSurfacePaper,
            borderColor: colors.borderControl
          }
        ]}
        onPress={onCreate}
        activeOpacity={0.75}
      >
        <Plus size={17} color={colors.primary} strokeWidth={2.2} />
        <Text style={[styles.newChatText, { color: colors.textPrimary }]}>
          {t('agent.sessions.new_chat', '新对话')}
        </Text>
      </TouchableOpacity>
    </>
  )
}
