import React, { useCallback, useRef, useState } from 'react'
import { Image, ScrollView, StyleSheet, Text, View } from 'react-native'
import type { TFunction } from 'i18next'
import { useTranslation } from 'react-i18next'
import {
  getUserProfileFromSettings,
  shouldPromptPostLoginCloudAvatarChoice,
  type BaiShouCloudUserDto
} from '@baishou/shared'
import {
  Button,
  Modal,
  modalActionsStyle,
  resolveNativeUserAvatarSource,
  scrollIndicatorStyle,
  useNativeTheme
} from '@baishou/ui/native'
import { mobileTypography, sharedTokens } from '@baishou/ui/theme/tokens'
import { useResolvedUserAvatar } from '../../hooks/useResolvedUserAvatar'
import {
  applyCloudAvatarToMobileProfile,
  readMobileLastSyncedCloudAvatarSig
} from '../../lib/cloud-avatar-sync.util'
import type { BaishouContextValue } from '../../providers/baishou-provider/types'
import { useOfficialCloudModalMaxHeight } from './official-cloud-modal-layout.util'

type ThemeColors = ReturnType<typeof useNativeTheme>['colors']

export interface MobileCloudAvatarChoicePrompt {
  userId: string | null
  cloudAvatarUrl: string
  cloudAccountName: string | null
  localAvatarPath: string | null
  localNickname: string | null
}

export function useOfficialCloudMobileAvatarChoice(params: {
  services: BaishouContextValue['services']
  dbReady: boolean
  t: TFunction
  toast: { showSuccess: (msg: string) => void; showError: (msg: string) => void }
}) {
  const { services, dbReady, t, toast } = params
  const [prompt, setPrompt] = useState<MobileCloudAvatarChoicePrompt | null>(null)
  const pendingCheckRef = useRef(false)

  const evaluateCandidate = useCallback(
    async (user: BaiShouCloudUserDto | null | undefined, finalizeIfEmpty: boolean) => {
      if (!pendingCheckRef.current) return
      const cloudAvatarUrl = user?.avatarUrl?.trim() || ''
      if (!cloudAvatarUrl) {
        if (finalizeIfEmpty) pendingCheckRef.current = false
        return
      }
      if (!services || !dbReady) {
        if (finalizeIfEmpty) pendingCheckRef.current = false
        return
      }

      pendingCheckRef.current = false
      const [localProfile, lastSig] = await Promise.all([
        getUserProfileFromSettings(services.settingsManager),
        readMobileLastSyncedCloudAvatarSig()
      ])

      if (
        shouldPromptPostLoginCloudAvatarChoice({
          userId: user?.id,
          cloudAvatarUrl,
          localAvatarPath: localProfile.avatarPath,
          lastSyncedSignature: lastSig
        })
      ) {
        setPrompt({
          userId: user?.id ?? null,
          cloudAvatarUrl,
          cloudAccountName: user?.nickname?.trim() || user?.email?.trim() || null,
          localAvatarPath: localProfile.avatarPath ?? null,
          localNickname: localProfile.nickname?.trim() || null
        })
      }
    },
    [dbReady, services]
  )

  const notifyAuthenticated = useCallback(
    (user: BaiShouCloudUserDto | null | undefined) => {
      pendingCheckRef.current = true
      void evaluateCandidate(user, false)
    },
    [evaluateCandidate]
  )

  const checkAfterOverview = useCallback(
    (user: BaiShouCloudUserDto | null | undefined) => {
      void evaluateCandidate(user, true)
    },
    [evaluateCandidate]
  )

  const resetOnLogout = useCallback(() => {
    pendingCheckRef.current = false
    setPrompt(null)
  }, [])

  const handleUseCloudAvatar = useCallback(async () => {
    if (!prompt || !services || !dbReady) return
    try {
      await applyCloudAvatarToMobileProfile({
        userId: prompt.userId,
        cloudAvatarUrl: prompt.cloudAvatarUrl,
        services
      })
      setPrompt(null)
      toast.showSuccess(
        t('official_cloud.avatar_choice_applied_toast', '已使用云账号头像更新本地头像')
      )
    } catch {
      toast.showError(t('settings.profile_cloud_avatar_apply_failed', '应用云账号头像失败'))
    }
  }, [dbReady, prompt, services, t, toast])

  const handleKeepLocalAvatar = useCallback(() => {
    setPrompt(null)
  }, [])

  return {
    prompt,
    notifyAuthenticated,
    checkAfterOverview,
    resetOnLogout,
    handleUseCloudAvatar,
    handleKeepLocalAvatar
  }
}

export interface OfficialCloudMobileAvatarChoiceModalProps {
  prompt: MobileCloudAvatarChoicePrompt | null
  colors: ThemeColors
  onUseCloudAvatar: () => Promise<void>
  onKeepLocalAvatar: () => void
}

export const OfficialCloudMobileAvatarChoiceModal: React.FC<
  OfficialCloudMobileAvatarChoiceModalProps
> = ({ prompt, colors, onUseCloudAvatar, onKeepLocalAvatar }) => {
  const { t } = useTranslation()
  const { isDark } = useNativeTheme()
  const modalMaxHeight = useOfficialCloudModalMaxHeight()
  const [applying, setApplying] = useState(false)
  const { uri: resolvedLocalUri } = useResolvedUserAvatar(prompt?.localAvatarPath)

  const handleConfirm = async () => {
    if (!prompt || applying) return
    setApplying(true)
    try {
      await onUseCloudAvatar()
    } finally {
      setApplying(false)
    }
  }

  const localSource = resolveNativeUserAvatarSource(prompt?.localAvatarPath, resolvedLocalUri)

  return (
    <Modal
      visible={prompt !== null}
      title={t('official_cloud.avatar_choice_modal_title', '选择要使用的个人头像')}
      contentMaxHeight={modalMaxHeight}
      avoidKeyboard={false}
      onClose={() => {
        if (!applying) onKeepLocalAvatar()
      }}
    >
      {prompt ? (
        <View style={styles.stack}>
          <ScrollView
            style={styles.modalScroll}
            contentContainerStyle={styles.modalScrollContent}
            showsVerticalScrollIndicator
            indicatorStyle={scrollIndicatorStyle(isDark)}
            keyboardShouldPersistTaps="handled"
            nestedScrollEnabled
          >
            <Text style={[styles.desc, { color: colors.textSecondary }]}>
              {t(
                'official_cloud.avatar_choice_modal_desc',
                '检测到你的官方云账号已设置专属头像，是否将其应用为当前设备的本地头像？'
              )}
            </Text>

            <View style={styles.compareRow}>
              <View
                style={[
                  styles.avatarCard,
                  {
                    backgroundColor: colors.bgSurface,
                    borderColor: colors.primary
                  }
                ]}
              >
                <View
                  style={[
                    styles.avatarFrame,
                    {
                      borderColor: colors.borderControl,
                      backgroundColor: colors.primaryContainer
                    }
                  ]}
                >
                  <Image
                    source={{ uri: prompt.cloudAvatarUrl }}
                    style={styles.avatarImage}
                    resizeMode="cover"
                  />
                </View>
                <Text style={[styles.cardLabel, { color: colors.textPrimary }]} numberOfLines={1}>
                  {t('official_cloud.avatar_choice_cloud_label', '云账号头像')}
                </Text>
                {prompt.cloudAccountName ? (
                  <Text style={[styles.cardSub, { color: colors.textSecondary }]} numberOfLines={1}>
                    {prompt.cloudAccountName}
                  </Text>
                ) : null}
              </View>

              <View
                style={[
                  styles.avatarCard,
                  {
                    backgroundColor: colors.bgSurface,
                    borderColor: colors.borderControl
                  }
                ]}
              >
                <View
                  style={[
                    styles.avatarFrame,
                    {
                      borderColor: colors.borderControl,
                      backgroundColor: colors.primaryContainer
                    }
                  ]}
                >
                  <Image source={localSource} style={styles.avatarImage} resizeMode="cover" />
                </View>
                <Text style={[styles.cardLabel, { color: colors.textPrimary }]} numberOfLines={1}>
                  {t('official_cloud.avatar_choice_local_label', '当前本地头像')}
                </Text>
                <Text style={[styles.cardSub, { color: colors.textSecondary }]} numberOfLines={1}>
                  {prompt.localNickname || t('profile.default_nickname', '用户')}
                </Text>
              </View>
            </View>
          </ScrollView>

          <View style={modalActionsStyle}>
            <Button variant="outline" disabled={applying} onPress={onKeepLocalAvatar}>
              {t('official_cloud.avatar_choice_keep_local_btn', '保留本地头像')}
            </Button>
            <Button
              variant="primary"
              isLoading={applying}
              disabled={applying}
              onPress={() => void handleConfirm()}
            >
              {t('official_cloud.avatar_choice_use_cloud_btn', '使用云账号头像')}
            </Button>
          </View>
        </View>
      ) : null}
    </Modal>
  )
}

const styles = StyleSheet.create({
  stack: {
    flexGrow: 0,
    flexShrink: 1,
    minHeight: 0
  },
  modalScroll: {
    flexGrow: 0,
    flexShrink: 1,
    minHeight: 0
  },
  modalScrollContent: {
    gap: sharedTokens.spacing.md,
    paddingRight: sharedTokens.spacing.mdTight,
    paddingBottom: sharedTokens.spacing.xs
  },
  desc: {
    fontSize: mobileTypography.secondary.fontSize,
    lineHeight: 20
  },
  compareRow: {
    flexDirection: 'row',
    gap: sharedTokens.spacing.smPlus
  },
  avatarCard: {
    flex: 1,
    alignItems: 'center',
    gap: sharedTokens.spacing.xs,
    paddingVertical: sharedTokens.spacing.md,
    paddingHorizontal: sharedTokens.spacing.sm,
    borderRadius: sharedTokens.radius.md,
    borderWidth: 1
  },
  avatarFrame: {
    width: 68,
    height: 68,
    borderRadius: 34,
    overflow: 'hidden',
    borderWidth: 1,
    marginBottom: 2
  },
  avatarImage: {
    width: '100%',
    height: '100%'
  },
  cardLabel: {
    fontSize: mobileTypography.body.fontSize,
    fontWeight: '600'
  },
  cardSub: {
    fontSize: mobileTypography.caption.fontSize,
    lineHeight: 16
  }
})
