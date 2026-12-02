import { useCallback, useEffect, useMemo, useState } from 'react'
import type { TFunction } from 'i18next'
import type { CloudAccountAvatarOption } from '@baishou/shared'
import type { BaishouContextValue } from '../../../providers/baishou-provider/types'
import { applyCloudAvatarToMobileProfile } from '../../../lib/cloud-avatar-sync.util'
import {
  mobileBaiShouCloudSessionStore,
  subscribeMobileCloudSessionChange
} from '../../../services/mobile-baishou-cloud-session.store'
import { notifyAgentProfileRefresh } from './settings-account-profile.util'

interface MobileCloudAvatarState {
  isLoggedIn: boolean
  userId: string | null
  avatarUrl: string | null
  accountName: string | null
}

const INITIAL_STATE: MobileCloudAvatarState = {
  isLoggedIn: false,
  userId: null,
  avatarUrl: null,
  accountName: null
}

export function useSettingsCloudAvatar(params: {
  services: BaishouContextValue['services']
  dbReady: boolean
  t: TFunction
  toast: { showSuccess: (msg: string) => void; showError: (msg: string) => void }
  onAvatarApplied: (importedAvatarPath: string) => void
}) {
  const { services, dbReady, t, toast, onAvatarApplied } = params
  const [state, setState] = useState<MobileCloudAvatarState>(INITIAL_STATE)

  const refreshCloudAvatarState = useCallback(async () => {
    try {
      const session = await mobileBaiShouCloudSessionStore.getSessionState()
      if (!session.loggedIn) {
        setState(INITIAL_STATE)
        return
      }

      let avatarUrl = session.user?.avatarUrl?.trim() || null
      let accountName = session.user?.nickname?.trim() || session.user?.email?.trim() || null
      const userId = session.user?.id || null

      if (!avatarUrl && session.apiBaseUrl) {
        try {
          const overview = await mobileBaiShouCloudSessionStore
            .createApiClient(session.apiBaseUrl)
            .getAccountOverview()
          avatarUrl = overview?.user?.avatarUrl?.trim() || avatarUrl
          accountName =
            overview?.user?.nickname?.trim() || overview?.user?.email?.trim() || accountName
        } catch {
          // keep cached session state if offline
        }
      }

      setState({
        isLoggedIn: true,
        userId,
        avatarUrl,
        accountName
      })
    } catch {
      setState(INITIAL_STATE)
    }
  }, [])

  useEffect(() => {
    void refreshCloudAvatarState()
    return subscribeMobileCloudSessionChange(() => {
      void refreshCloudAvatarState()
    })
  }, [refreshCloudAvatarState])

  const handleUseCloudAvatar = useCallback(async () => {
    if (!services || !dbReady || !state.avatarUrl) return
    try {
      const importedPath = await applyCloudAvatarToMobileProfile({
        userId: state.userId,
        cloudAvatarUrl: state.avatarUrl,
        services
      })
      onAvatarApplied(importedPath)
      notifyAgentProfileRefresh()
      toast.showSuccess(t('settings.profile_cloud_avatar_applied', '已切换为云账号头像'))
    } catch {
      toast.showError(t('settings.profile_cloud_avatar_apply_failed', '应用云账号头像失败'))
    }
  }, [dbReady, onAvatarApplied, services, state.avatarUrl, state.userId, t, toast])

  const cloudAccountAvatar: CloudAccountAvatarOption | undefined = useMemo(() => {
    if (!state.isLoggedIn) return undefined
    return {
      isLoggedIn: true,
      avatarUrl: state.avatarUrl,
      accountName: state.accountName,
      onUseCloudAvatar: handleUseCloudAvatar
    }
  }, [handleUseCloudAvatar, state.accountName, state.avatarUrl, state.isLoggedIn])

  return {
    cloudAccountAvatar,
    refreshCloudAvatarState
  }
}
