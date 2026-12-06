import React from 'react'
import { View, StyleSheet } from 'react-native'
import {
  AppearanceSettingsCard,
  ChatBackgroundSettingsCard,
  IdentitySettingsCard,
  SettingsGroupDivider,
  WorkspaceSettingsCard
} from '@baishou/ui/native'
import { SettingsProfileHeader } from './SettingsProfileHeader'
import { useSettingsAccount } from './useSettingsAccount'

export interface QuickSettingsGroupProps {
  groupCardStyle: object
}

/** 个人资料分组卡片内容（用户 / 身份卡 / 工作区 / 外观 / 聊天背景） */
export const QuickSettingsGroup: React.FC<QuickSettingsGroupProps> = ({ groupCardStyle }) => {
  const account = useSettingsAccount()
  const hasWallpaperRowBelow = true

  return (
    <View style={[styles.groupCard, groupCardStyle]}>
      <SettingsProfileHeader
        profile={account.profile}
        onSave={account.handleSaveProfile}
        cloudAccountAvatar={account.cloudAccountAvatar}
        disabled={!account.accountReady}
        embedded
      />

      <IdentitySettingsCard
        embedded
        profile={account.identityProfile}
        onChange={account.handleIdentityChange}
        onManageIdentity={
          account.accountReady ? () => account.router.push('/settings/identity-cards') : undefined
        }
      />
      <SettingsGroupDivider />
      <WorkspaceSettingsCard
        embedded
        vaults={account.vaults}
        activeVault={account.activeVault}
        switching={account.vaultSwitching}
        onSwitch={account.handleSwitchVault}
        onDelete={account.handleDeleteVault}
        onCreate={account.handleCreateVault}
        onManageWorkspace={
          account.accountReady ? () => account.router.push('/settings/workspaces') : undefined
        }
      />
      <SettingsGroupDivider />
      <AppearanceSettingsCard
        embedded
        isLast={!hasWallpaperRowBelow}
        themeMode={account.themeMode}
        seedColor={account.seedColor}
        language={account.language as 'system' | 'zh' | 'zh-TW' | 'en' | 'ja'}
        fontSizeLevel={account.fontSizeLevel}
        onThemeModeChange={account.handleSaveTheme}
        onSeedColorChange={account.handleSeedColorChange}
        onLanguageChange={account.handleSaveLanguage}
        onFontSizeLevelChange={account.handleFontSizeLevelChange}
      />
      <SettingsGroupDivider />
      <ChatBackgroundSettingsCard
        embedded
        isLast
        activeVaultName={account.activeVault?.name ?? null}
        backgroundPath={account.chatBackgroundPath}
        resolvedBackgroundUri={account.resolvedBackgroundUri}
        blur={account.chatBackgroundBlur}
        overlayOpacity={account.chatBackgroundOverlayOpacity}
        onPickBackground={account.handlePickBackground}
        onClearBackground={account.handleClearBackground}
        onBlurChange={(nextRadius) => {
          void account.saveChatBackgroundStyle({ chatBackgroundBlur: nextRadius })
        }}
        onOverlayOpacityChange={(nextOpacity) => {
          void account.saveChatBackgroundStyle({ chatBackgroundOverlayOpacity: nextOpacity })
        }}
      />
    </View>
  )
}

/** @deprecated 使用 QuickSettingsGroup + SettingsScreen 统一布局 */
export const SettingsAccountPanel = QuickSettingsGroup

const styles = StyleSheet.create({
  groupCard: {
    overflow: 'hidden'
  }
})
