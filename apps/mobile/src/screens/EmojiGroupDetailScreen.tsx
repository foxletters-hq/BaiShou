import React from 'react'
import { StyleSheet } from 'react-native'
import { useLocalSearchParams } from 'expo-router'
import { useTranslation } from 'react-i18next'
import {
  EmojiGroupDetailView,
  KeyboardAwareScrollView,
  scrollIndicatorStyle,
  useNativeTheme
} from '@baishou/ui/native'
import { findEmojiGroup, normalizeEmojiToolConfig } from '@baishou/shared'
import { sharedTokens } from '@baishou/ui/theme/tokens'
import { StackScreenLayout } from '../components/StackScreenLayout'
import { getStackScreenChrome } from '../components/stackScreenChrome'
import { useEmojiToolSettings } from '../hooks/useEmojiToolSettings'
import { useMobileStickerFileActions } from '../hooks/useMobileStickerFileActions'
import { useBaishou } from '../providers/BaishouProvider'

export const EmojiGroupDetailScreen: React.FC = () => {
  const { groupId: groupIdParam } = useLocalSearchParams<{ groupId: string | string[] }>()
  const groupId = Array.isArray(groupIdParam) ? groupIdParam[0] : groupIdParam
  const { t } = useTranslation()
  const { colors, isDark } = useNativeTheme()
  const chrome = getStackScreenChrome(colors)
  const { services } = useBaishou()
  const { config, persist } = useEmojiToolSettings()
  const { pickAndImportStickers, resolveStickerUri, removeStickerFile } =
    useMobileStickerFileActions(services)

  const normalized = normalizeEmojiToolConfig(config)
  const group = groupId ? findEmojiGroup(normalized, groupId) : undefined

  return (
    <StackScreenLayout
      title={group?.name || t('agent.tools.emoji_group_detail', '表情包组')}
      {...chrome}
      contentStyle={styles.layoutContent}
    >
      <KeyboardAwareScrollView
        style={styles.scroll}
        contentContainerStyle={styles.scrollContent}
        indicatorStyle={scrollIndicatorStyle(isDark)}
        keyboardShouldPersistTaps="handled"
      >
        {groupId ? (
          <EmojiGroupDetailView
            config={config}
            groupId={groupId}
            onChange={(next) => void persist(next)}
            onPickAndImport={pickAndImportStickers}
            onResolvePath={resolveStickerUri}
            onDelete={removeStickerFile}
          />
        ) : null}
      </KeyboardAwareScrollView>
    </StackScreenLayout>
  )
}

const styles = StyleSheet.create({
  layoutContent: { flex: 1 },
  scroll: { flex: 1 },
  scrollContent: {
    padding: sharedTokens.spacing.md,
    paddingBottom: sharedTokens.spacing.xl
  }
})
