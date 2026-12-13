import { globalCacheRegistry, registerDiaryListCacheStore } from '@baishou/shared/cache'
import { useSettingsStore, useUserProfileStore } from '@baishou/store'
import { clearChatAttachmentImageCaches } from '@baishou/ui/chat-attachment-thumbnail'
import { registerSummaryDashboardCacheStore } from '../lib/summary-dashboard-cache'
import { clearChatSessionMessageCache } from '../features/agent/utils/chat-session-message-cache'

let desktopRendererStoresRegistered = false

/**
 * 增量同步或主进程重扫盘完成后，无回环刷新桌面端设置缓存、UI 偏好与个人资料。
 * 仅做只读回灌，严禁反向写盘或发出 settings mutation。
 */
export async function refreshDesktopSettingsAndProfileAfterResync(): Promise<void> {
  await Promise.all([
    useSettingsStore.getState().refreshSettingsAfterSync(),
    useUserProfileStore.getState().loadProfile()
  ])
}

export function registerDesktopRendererCacheStores(): void {
  if (desktopRendererStoresRegistered) return
  desktopRendererStoresRegistered = true

  registerSummaryDashboardCacheStore()
  registerDiaryListCacheStore()
  globalCacheRegistry.register('settings.aiProviders', {
    invalidate: () => {},
    clear: () => useSettingsStore.getState().resetSettingsConfigCache()
  })

  globalCacheRegistry.register('chat.attachment', {
    invalidate: () => clearChatAttachmentImageCaches(),
    clear: () => clearChatAttachmentImageCaches()
  })

  globalCacheRegistry.register('attachment.thumb', {
    invalidate: () => clearChatAttachmentImageCaches(),
    clear: () => clearChatAttachmentImageCaches()
  })

  globalCacheRegistry.register('attachment.preview', {
    invalidate: () => clearChatAttachmentImageCaches(),
    clear: () => clearChatAttachmentImageCaches()
  })

  globalCacheRegistry.register('session.messages', {
    invalidate: () => clearChatSessionMessageCache(),
    clear: () => clearChatSessionMessageCache()
  })
}
