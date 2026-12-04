import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { TFunction } from 'i18next'
import type { BaiShouCloudUserTitleDto, CloudAccountAvatarOption } from '@baishou/shared'
import type { BaishouContextValue } from '../../../providers/baishou-provider/types'
import { applyCloudAvatarToMobileProfile } from '../../../lib/cloud-avatar-sync.util'
import { fetchMobileCloudEquippedTitle } from '../../../services/mobile-baishou-cloud-keepsakes.service'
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
  equippedTitle: BaiShouCloudUserTitleDto | null
}

const INITIAL_STATE: MobileCloudAvatarState = {
  isLoggedIn: false,
  userId: null,
  avatarUrl: null,
  accountName: null,
  equippedTitle: null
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
  const requestSeqRef = useRef(0)
  const activeUserIdRef = useRef<string | null>(null)

  const refreshCloudAvatarState = useCallback(async () => {
    const seq = ++requestSeqRef.current
    try {
      const session = await mobileBaiShouCloudSessionStore.getSessionState()
      if (seq !== requestSeqRef.current) return
      if (!session.loggedIn) {
        activeUserIdRef.current = null
        setState(INITIAL_STATE)
        return
      }

      let avatarUrl = session.user?.avatarUrl?.trim() || null
      let accountName = session.user?.nickname?.trim() || session.user?.email?.trim() || null
      let equippedTitle = session.user?.equippedTitle ?? null
      const userId = session.user?.id || null
      activeUserIdRef.current = userId

      // 第一步：0ms 立即消费本地会话缓存，确保设置页个人资料卡佩戴称号零闪烁即时渲染
      setState({
        isLoggedIn: true,
        userId,
        avatarUrl,
        accountName,
        equippedTitle
      })

      if (!session.apiBaseUrl) return

      // 第二步：后台静默 SWR 刷新最新佩戴称号（缺头像时调 getAccountOverview 一次性补齐）
      try {
        if (!avatarUrl) {
          const overview = await mobileBaiShouCloudSessionStore
            .createApiClient(session.apiBaseUrl)
            .getAccountOverview()
          if (seq !== requestSeqRef.current) return
          const latestSession = await mobileBaiShouCloudSessionStore.getSessionState()
          if (!latestSession.loggedIn || (userId && latestSession.user?.id !== userId)) {
            return
          }
          avatarUrl = overview?.user?.avatarUrl?.trim() || avatarUrl
          accountName =
            overview?.user?.nickname?.trim() || overview?.user?.email?.trim() || accountName
          equippedTitle =
            overview?.user?.equippedTitle !== undefined
              ? (overview.user.equippedTitle ?? null)
              : equippedTitle
          if (overview?.user) {
            const nextUserPatch = {
              ...overview.user,
              equippedTitle: overview.user.equippedTitle ?? null
            }
            if (JSON.stringify(latestSession.user) !== JSON.stringify(nextUserPatch)) {
              await mobileBaiShouCloudSessionStore.updateCachedUser(nextUserPatch)
            }
          }
          setState((prev) => {
            if (!prev.isLoggedIn || (userId && prev.userId !== userId)) return prev
            return {
              isLoggedIn: true,
              userId,
              avatarUrl,
              accountName,
              equippedTitle
            }
          })
        } else {
          const res = await fetchMobileCloudEquippedTitle(session.apiBaseUrl)
          if (seq !== requestSeqRef.current) return
          equippedTitle = res.equippedTitle ?? null
          setState((prev) => {
            if (!prev.isLoggedIn || (userId && prev.userId !== userId)) return prev
            return { ...prev, equippedTitle }
          })
        }
      } catch {
        // keep cached session state if offline
      }
    } catch {
      if (seq === requestSeqRef.current) {
        activeUserIdRef.current = null
        setState(INITIAL_STATE)
      }
    }
  }, [])

  useEffect(() => {
    void refreshCloudAvatarState()
    return subscribeMobileCloudSessionChange(() => {
      void mobileBaiShouCloudSessionStore.getSessionState().then((nextSession) => {
        if (!nextSession.loggedIn) {
          activeUserIdRef.current = null
          setState(INITIAL_STATE)
          return
        }
        const nextUserId = nextSession.user?.id || null
        const prevUserId = activeUserIdRef.current
        activeUserIdRef.current = nextUserId
        setState({
          isLoggedIn: true,
          userId: nextUserId,
          avatarUrl: nextSession.user?.avatarUrl?.trim() || null,
          accountName:
            nextSession.user?.nickname?.trim() || nextSession.user?.email?.trim() || null,
          equippedTitle: nextSession.user?.equippedTitle ?? null
        })
        if (nextUserId !== prevUserId) {
          void refreshCloudAvatarState()
        }
      })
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
      equippedTitle: state.equippedTitle,
      onUseCloudAvatar: handleUseCloudAvatar
    }
  }, [
    handleUseCloudAvatar,
    state.accountName,
    state.avatarUrl,
    state.equippedTitle,
    state.isLoggedIn
  ])

  return {
    cloudAccountAvatar,
    refreshCloudAvatarState
  }
}
