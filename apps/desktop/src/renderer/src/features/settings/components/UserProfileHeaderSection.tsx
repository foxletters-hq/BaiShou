import React, { useCallback } from 'react'
import { useTranslation } from 'react-i18next'
import { useUserProfileStore } from '@baishou/store'
import { ProfileSettingsCard, useToast, type ProfileData } from '@baishou/ui'
import { useDesktopCloudAccountAvatar } from '../hooks/useDesktopCloudAccountAvatar'

export const UserProfileHeaderSection: React.FC = () => {
  const { t } = useTranslation()
  const toast = useToast()
  const profile = useUserProfileStore((s) => s.profile)
  const loadProfile = useUserProfileStore((s) => s.loadProfile)
  const cloudAccountAvatar = useDesktopCloudAccountAvatar()

  const handleSaveProfile = useCallback(
    async (nextProfile: ProfileData) => {
      try {
        if (typeof window !== 'undefined' && window.electron?.ipcRenderer) {
          await window.electron.ipcRenderer.invoke('profile:save', nextProfile)
          if (loadProfile) await loadProfile()
          toast.showSuccess(t('common.save_success'))
        } else if (typeof window !== 'undefined' && (window as any).api?.profile?.saveProfile) {
          await (window as any).api.profile.saveProfile(nextProfile)
          if (loadProfile) await loadProfile()
          toast.showSuccess(t('common.save_success'))
        }
      } catch {
        toast.showError(t('common.errors.save_failed'))
        throw new Error('PROFILE_SAVE_FAILED')
      }
    },
    [loadProfile, t, toast]
  )

  return (
    <ProfileSettingsCard
      profile={profile || { nickname: '', avatarPath: '' }}
      cloudAccountAvatar={cloudAccountAvatar}
      onSave={handleSaveProfile}
    />
  )
}
