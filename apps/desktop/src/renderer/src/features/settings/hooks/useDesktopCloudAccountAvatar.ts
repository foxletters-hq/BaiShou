import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useToast } from '@baishou/ui'
import type {
  BaiShouCloudAccountOverviewDto,
  BaiShouCloudEquipTitleResultDto,
  BaiShouCloudSessionStateDto,
  BaiShouCloudUserTitleDto,
  CloudAccountAvatarOption
} from '@baishou/shared'
import { BAISHOU_CLOUD_STATUS_CHANGED_EVENT } from '../../../lib/incremental-sync-config-events'
import { applyCloudAvatarToDesktopProfile } from '../official-cloud/cloud-avatar-sync.util'
import { isBaiShouCloudStaleMainBridgeError } from '../official-cloud/official-cloud-ipc.util'

interface DesktopCloudAvatarState {
  isLoggedIn: boolean
  userId: string | null
  avatarUrl: string | null
  accountName: string | null
  equippedTitle: BaiShouCloudUserTitleDto | null
}

const INITIAL_STATE: DesktopCloudAvatarState = {
  isLoggedIn: false,
  userId: null,
  avatarUrl: null,
  accountName: null,
  equippedTitle: null
}

export function useDesktopCloudAccountAvatar(): CloudAccountAvatarOption | undefined {
  const { t } = useTranslation()
  const toast = useToast()
  const [state, setState] = useState<DesktopCloudAvatarState>(INITIAL_STATE)
  const requestSeqRef = useRef(0)

  const refreshCloudState = useCallback(async () => {
    const seq = ++requestSeqRef.current
    const cloudApi = (window as unknown as { api?: { baishouCloud?: Record<string, unknown> } })
      ?.api?.baishouCloud as
      | {
          getSessionState?: () => Promise<BaiShouCloudSessionStateDto>
          getEquippedTitle?: () => Promise<BaiShouCloudEquipTitleResultDto>
          getAccountOverview?: () => Promise<BaiShouCloudAccountOverviewDto>
        }
      | undefined
    if (!cloudApi?.getSessionState) {
      setState(INITIAL_STATE)
      return
    }

    try {
      const session = await cloudApi.getSessionState()
      if (seq !== requestSeqRef.current) return
      if (!session?.loggedIn) {
        setState(INITIAL_STATE)
        return
      }

      let avatarUrl = session.user?.avatarUrl?.trim() || null
      let accountName = session.user?.nickname?.trim() || session.user?.email?.trim() || null
      let equippedTitle = session.user?.equippedTitle ?? null
      const userId = session.user?.id || null

      // 第一步：0ms 立即落地本地持久化缓存中的头像与佩戴称号，保证个人资料卡零闪烁即时展示
      setState({
        isLoggedIn: true,
        userId,
        avatarUrl,
        accountName,
        equippedTitle
      })

      // 第二步：后台静默 SWR 刷新最新佩戴称号（缺头像时通过 getAccountOverview 一并补齐头像与昵称）
      const applyOverviewResult = async (): Promise<void> => {
        if (!cloudApi.getAccountOverview) return
        const overview = await cloudApi.getAccountOverview()
        if (seq !== requestSeqRef.current) return
        if (userId && overview?.user?.id && overview.user.id !== userId) return
        avatarUrl = overview?.user?.avatarUrl?.trim() || avatarUrl
        accountName =
          overview?.user?.nickname?.trim() || overview?.user?.email?.trim() || accountName
        equippedTitle =
          overview?.user?.equippedTitle !== undefined
            ? (overview.user.equippedTitle ?? null)
            : equippedTitle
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
      }

      try {
        if (!avatarUrl && cloudApi.getAccountOverview) {
          await applyOverviewResult()
        } else if (typeof cloudApi.getEquippedTitle === 'function') {
          try {
            const res = await cloudApi.getEquippedTitle()
            if (seq !== requestSeqRef.current) return
            equippedTitle = res?.equippedTitle ?? null
            setState((prev) => {
              if (!prev.isLoggedIn || (userId && prev.userId !== userId)) return prev
              return { ...prev, equippedTitle }
            })
          } catch (err) {
            if (isBaiShouCloudStaleMainBridgeError(err)) {
              await applyOverviewResult()
            }
          }
        } else if (cloudApi.getAccountOverview) {
          await applyOverviewResult()
        }
      } catch {
        // keep cached session state if offline
      }
    } catch {
      if (seq === requestSeqRef.current) {
        setState(INITIAL_STATE)
      }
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
        accountName: nextSession.user?.nickname?.trim() || nextSession.user?.email?.trim() || null,
        equippedTitle: nextSession.user?.equippedTitle ?? null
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
}
