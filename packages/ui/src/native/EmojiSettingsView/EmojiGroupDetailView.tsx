import React, { useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { View, Text, StyleSheet, TextInput } from 'react-native'
import type { EmojiGroup, EmojiToolConfig } from '@baishou/shared'
import { findEmojiGroup, normalizeEmojiToolConfig, upsertEmojiGroup } from '@baishou/shared'
import { useNativeTheme } from '../theme'
import { EmojiGroupStickerGrid } from './EmojiGroupStickerGrid'
import { mobileTypography, sharedTokens } from '../../theme/tokens'

export interface EmojiGroupDetailViewProps {
  config: EmojiToolConfig
  groupId: string
  onChange: (config: EmojiToolConfig) => void
  onPickAndImport: () => Promise<
    {
      relativePath: string
      originalName: string
      error: string | null
    }[]
  >
  onResolvePath: (relativePath: string) => Promise<string>
  onDelete: (relativePath: string) => Promise<boolean>
}

export const EmojiGroupDetailView: React.FC<EmojiGroupDetailViewProps> = ({
  config,
  groupId,
  onChange,
  onPickAndImport,
  onResolvePath,
  onDelete
}) => {
  const { t } = useTranslation()
  const { colors, tokens } = useNativeTheme()
  const normalized = useMemo(() => normalizeEmojiToolConfig(config), [config])
  const group = findEmojiGroup(normalized, groupId)

  if (!group) {
    return (
      <View style={styles.empty}>
        <Text style={{ color: colors.textSecondary }}>
          {t('agent.tools.emoji_group_not_found', '表情包组不存在')}
        </Text>
      </View>
    )
  }

  const updateGroup = (nextGroup: EmojiGroup) => {
    onChange(upsertEmojiGroup(normalized, nextGroup))
  }

  const stickerCount = group.emojis?.length ?? 0

  return (
    <View style={styles.container}>
      <View
        style={[
          styles.nameCard,
          {
            backgroundColor: colors.bgSurface,
            borderColor: colors.borderSubtle,
            borderRadius: tokens.radius.lg
          }
        ]}
      >
        <Text style={[styles.label, { color: colors.textSecondary }]}>
          {t('agent.tools.emoji_group_name', '组名称')}
        </Text>
        <TextInput
          style={[
            styles.nameInput,
            {
              color: colors.textPrimary,
              borderColor: colors.borderMuted,
              backgroundColor: colors.bgSurfaceNormal
            }
          ]}
          value={group.name}
          onChangeText={(text) => updateGroup({ ...group, name: text })}
          placeholder={t('agent.tools.emoji_group_name_placeholder', '例如：日常、工作')}
          placeholderTextColor={colors.textTertiary}
          maxLength={24}
        />
      </View>

      <View style={styles.stickersSection}>
        <View style={styles.stickersHeader}>
          <Text style={[styles.sectionTitle, { color: colors.textPrimary }]}>
            {t('agent.tools.emoji_stickers_title', '分组内贴纸')}
          </Text>
          <Text style={[styles.sectionCount, { color: colors.textSecondary }]}>
            {t('agent.tools.emoji_group_count', '{{count}} 张贴纸', { count: stickerCount })}
          </Text>
        </View>

        <EmojiGroupStickerGrid
          group={group}
          onChange={updateGroup}
          onPickAndImport={onPickAndImport}
          onResolvePath={onResolvePath}
          onDelete={onDelete}
        />
      </View>
    </View>
  )
}

const styles = StyleSheet.create({
  container: { width: '100%' },
  empty: { padding: sharedTokens.spacing.lg, alignItems: 'center' },
  nameCard: {
    borderWidth: StyleSheet.hairlineWidth,
    padding: sharedTokens.spacing.md,
    gap: sharedTokens.spacing.sm
  },
  label: { fontSize: mobileTypography.secondary.fontSize, fontWeight: '600' },
  nameInput: {
    borderWidth: 1,
    borderRadius: sharedTokens.radius.control,
    fontSize: mobileTypography.primary.fontSize,
    paddingHorizontal: sharedTokens.spacing.mdTight,
    paddingVertical: sharedTokens.spacing.smPlus
  },
  stickersSection: {
    width: '100%',
    marginTop: sharedTokens.spacing.lg,
    gap: sharedTokens.spacing.mdTight
  },
  stickersHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: sharedTokens.spacing.xxs
  },
  sectionTitle: { fontSize: mobileTypography.body.fontSize, fontWeight: '600' },
  sectionCount: { fontSize: mobileTypography.caption.fontSize }
})
