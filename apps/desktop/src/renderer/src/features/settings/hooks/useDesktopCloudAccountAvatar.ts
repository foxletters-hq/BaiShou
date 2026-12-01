import { useCallback, useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useToast } from '@baishou/ui'
import type {
  BaiShouCloudAccountOverviewDto,
  BaiShouCloudSessionStateDto,
  CloudAccountAvatarOption
} from '@baishou/shared'
import { BAISHOU_CLOUD_STATUS_CHANGED_EVENT } from '../../../lib/incremental-sync-config-events'
import { applyCloudAvatarToDesktopProfile } from '../official-cloud/cloud-avatar-sync.util'

interface DesktopCloudAvatarState {
  isLoggedIn: boolean
  userId: string | null
  avatarUrl: string | null
  accountName: string | null
}

const INITIAL_STATE: DesktopCloudAvatarState = {
  isLoggedIn: false,
  userId: null,
  avatarUrl: null,
  accountName: null
}

export function useDesktopCloudAccountAvatar(): CloudAccountAvatarOption | undefined {
  const { t } = useTranslation()
  const toast = useToast()
  const [state, setState] = useState<DesktopCloudAvatarState>(INITIAL_STATE)

  const refreshCloudState = useCallback(async () => {
    const cloudApi = (window as unknown as { api?: { baishouCloud?: Record<string, unknown> } })
      ?.api?.baishouCloud as
      | {
          getSessionState?: () => Promise<BaiShouCloudSessionStateDto>
          getAccountOverview?: () => Promise<BaiShouCloudAccountOverviewDto>
        }
      | undefined
    if (!cloudApi?.getSessionState) {
      setState(INITIAL_STATE)
      return
    }

    try {
      const session = await cloudApi.getSessionState()
      if (!session?.loggedIn) {
        setState(INITIAL_STATE)
        return
      }

      let avatarUrl = session.user?.avatarUrl?.trim() || null
      let accountName = session.user?.nickname?.trim() || session.user?.email?.trim() || null
      const userId = session.user?.id || null

      if (!avatarUrl && cloudApi.getAccountOverview) {
        try {
          const overview = await cloudApi.getAccountOverview()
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
    void refreshCloudState()

    const handleStatusChanged = () => {
      void refreshCloudState()
    }
    window.addEventListener(BAISHOU_CLOUD_STATUS_CHANGED_EVENT, handleStatusChanged)

    const onSessionUpdated = (
      window as unknown as {
        api?: {
          baishouCloud?: {
            onSessionUpdated?: (cb: (s: BaiShouCloudSessionStateDto) => void) => () => void
          }
        }
      }
    )?.api?.baishouCloud?.onSessionUpdated

    const unsubSession = onSessionUpdated?.((nextSession) => {
      if (!nextSession?.loggedIn) {
        setState(INITIAL_STATE)
        return
      }
      setState({
        isLoggedIn: true,
        userId: nextSession.user?.id || null,
        avatarUrl: nextSession.user?.avatarUrl?.trim() || null,
        accountName: nextSession.user?.nickname?.trim() || nextSession.user?.email?.trim() || null
      })
    })

    return () => {
      window.removeEventListener(BAISHOU_CLOUD_STATUS_CHANGED_EVENT, handleStatusChanged)
      if (typeof unsubSession === 'function') unsubSession()
    }
  }, [refreshCloudState])

  const handleUseCloudAvatar = useCallback(async () => {
    if (!state.avatarUrl) return
    try {
      await applyCloudAvatarToDesktopProfile({
        userId: state.userId,
        cloudAvatarUrl: state.avatarUrl
      })
      toast.showSuccess(t('settings.profile_cloud_avatar_applied', '已切换为云账号头像'))
    } catch {
      toast.showError(t('settings.profile_cloud_avatar_apply_failed', '应用云账号头像失败'))
    }
  }, [state.avatarUrl, state.userId, t, toast])

  return useMemo(() => {
    if (!state.isLoggedIn) return undefined
    return {
      isLoggedIn: true,
      avatarUrl: state.avatarUrl,
      accountName: state.accountName,
      onUseCloudAvatar: handleUseCloudAvatar
    }
  }, [handleUseCloudAvatar, state.accountName, state.avatarUrl, state.isLoggedIn])
}
