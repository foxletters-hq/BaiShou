import { useCallback, useEffect, useState } from 'react'
import type { TFunction } from 'i18next'
import {
  CHAT_BACKGROUND_BLUR_DEFAULT,
  CHAT_BACKGROUND_OVERLAY_DEFAULT,
  normalizeChatBackgroundBlur,
  normalizeChatBackgroundOverlayOpacity,
  type UserProfile
} from '@baishou/shared'
import type { BaishouContextValue } from '../../../providers/baishou-provider/types'
import {
  invalidateChatBackgroundDisplayCache,
  resolveChatBackgroundForMobileUi
} from '../../../lib/chat-background-display.util'
import { MobileAttachmentManagerService } from '../../../services/mobile-attachment-manager.service'
import { notifyAgentProfileRefresh } from './settings-account-profile.util'

export interface SettingsChatBackgroundParams {
  services: BaishouContextValue['services']
  dbReady: boolean
  vaultRevision?: number
  t: TFunction
  toast: {
    showSuccess: (msg: string) => void
    showError: (msg: string) => void
  }
}

export interface ChatBackgroundStylePatch {
  chatBackgroundBlur?: number
  chatBackgroundOverlayOpacity?: number
}

/**
 * 移动端设置页聊天背景管理 Hook：负责背景图选图导入、清空恢复默认以及模糊度/遮罩透明度持久化。
 */
export function useSettingsChatBackground({
  services,
  dbReady,
  vaultRevision,
  t,
  toast
}: SettingsChatBackgroundParams) {
  const [chatBackgroundPath, setChatBackgroundPath] = useState<string | null>(null)
  const [chatBackgroundBlur, setChatBackgroundBlur] = useState<number>(CHAT_BACKGROUND_BLUR_DEFAULT)
  const [chatBackgroundOverlayOpacity, setChatBackgroundOverlayOpacity] = useState<number>(
    CHAT_BACKGROUND_OVERLAY_DEFAULT
  )
  const [resolvedBackgroundUri, setResolvedBackgroundUri] = useState<string | null>(null)

  const syncChatBackgroundFromProfile = useCallback((profile: UserProfile) => {
    setChatBackgroundPath(profile.chatBackgroundPath ?? null)
    setChatBackgroundBlur(normalizeChatBackgroundBlur(profile.chatBackgroundBlur))
    setChatBackgroundOverlayOpacity(
      normalizeChatBackgroundOverlayOpacity(profile.chatBackgroundOverlayOpacity)
    )
  }, [])

  useEffect(() => {
    if (!services || !chatBackgroundPath) {
      setResolvedBackgroundUri(null)
      return
    }
    let disposed = false
    void (async () => {
      try {
        const displayUri =
          await services.attachmentManager.resolveBackgroundPath(chatBackgroundPath)
        if (!disposed) {
          setResolvedBackgroundUri(displayUri)
        }
      } catch {
        if (!disposed) {
          setResolvedBackgroundUri(null)
        }
      }
    })()
    return () => {
      disposed = true
    }
  }, [services, chatBackgroundPath, vaultRevision])

  const handlePickBackground = useCallback(async () => {
    if (!services || !dbReady) return
    try {
      const bgPath = await MobileAttachmentManagerService.pickAndImportBackground(
        services.attachmentManager
      )
      if (!bgPath) return

      await services.settingsManager.setVaultChatBackground({
        chatBackgroundPath: bgPath,
        chatBackgroundBlur,
        chatBackgroundOverlayOpacity
      })

      setChatBackgroundPath(bgPath)
      invalidateChatBackgroundDisplayCache()
      const displayUri = await resolveChatBackgroundForMobileUi(bgPath, services.attachmentManager)
      setResolvedBackgroundUri(displayUri)

      toast.showSuccess(t('common.save_success'))
      notifyAgentProfileRefresh({ chatBackgroundChanged: true })
    } catch (error) {
      console.error('[SettingsChatBackground] 选图导入聊天背景失败:', error)
      toast.showError(t('common.errors.save_failed'))
    }
  }, [services, dbReady, chatBackgroundBlur, chatBackgroundOverlayOpacity, t, toast])

  const handleClearBackground = useCallback(async () => {
    if (!services || !dbReady) return
    try {
      await services.settingsManager.setVaultChatBackground({
        chatBackgroundPath: null,
        chatBackgroundBlur: CHAT_BACKGROUND_BLUR_DEFAULT,
        chatBackgroundOverlayOpacity: CHAT_BACKGROUND_OVERLAY_DEFAULT
      })

      setChatBackgroundPath(null)
      setChatBackgroundBlur(CHAT_BACKGROUND_BLUR_DEFAULT)
      setChatBackgroundOverlayOpacity(CHAT_BACKGROUND_OVERLAY_DEFAULT)
      invalidateChatBackgroundDisplayCache()
      setResolvedBackgroundUri(null)

      toast.showSuccess(t('common.save_success'))
      notifyAgentProfileRefresh({ chatBackgroundChanged: true })
    } catch (error) {
      console.error('[SettingsChatBackground] 清空聊天背景失败:', error)
      toast.showError(t('common.errors.save_failed'))
    }
  }, [services, dbReady, t, toast])

  const saveChatBackgroundStyle = useCallback(
    async (patch: ChatBackgroundStylePatch) => {
      if (!services || !dbReady) return
      try {
        const normalizedPatch: ChatBackgroundStylePatch = {}
        if (patch.chatBackgroundBlur !== undefined) {
          normalizedPatch.chatBackgroundBlur = normalizeChatBackgroundBlur(patch.chatBackgroundBlur)
        }
        if (patch.chatBackgroundOverlayOpacity !== undefined) {
          normalizedPatch.chatBackgroundOverlayOpacity = normalizeChatBackgroundOverlayOpacity(
            patch.chatBackgroundOverlayOpacity
          )
        }

        await services.settingsManager.setVaultChatBackground({
          chatBackgroundPath,
          chatBackgroundBlur: normalizedPatch.chatBackgroundBlur ?? chatBackgroundBlur,
          chatBackgroundOverlayOpacity:
            normalizedPatch.chatBackgroundOverlayOpacity ?? chatBackgroundOverlayOpacity
        })

        if (normalizedPatch.chatBackgroundBlur !== undefined) {
          setChatBackgroundBlur(normalizedPatch.chatBackgroundBlur)
        }
        if (normalizedPatch.chatBackgroundOverlayOpacity !== undefined) {
          setChatBackgroundOverlayOpacity(normalizedPatch.chatBackgroundOverlayOpacity)
        }
        notifyAgentProfileRefresh()
      } catch (error) {
        console.error('[SettingsChatBackground] 保存聊天背景视觉参数失败:', error)
        toast.showError(t('common.errors.save_failed'))
      }
    },
    [
      services,
      dbReady,
      chatBackgroundPath,
      chatBackgroundBlur,
      chatBackgroundOverlayOpacity,
      t,
      toast
    ]
  )

  return {
    chatBackgroundPath,
    chatBackgroundBlur,
    chatBackgroundOverlayOpacity,
    resolvedBackgroundUri,
    syncChatBackgroundFromProfile,
    handlePickBackground,
    handleClearBackground,
    saveChatBackgroundStyle
  }
}
