import { useCallback } from 'react'
import type { EmojiImportResult } from '@baishou/core-mobile'
import type { BaishouContextValue } from '../providers/baishou-provider/types'
import { MobileAttachmentManagerService } from '../services/mobile-attachment-manager.service'

/**
 * 移动端贴纸文件操作共享 Hook：统一封装选图导入、相对路径解析与贴纸物理文件删除。
 */
export function useMobileStickerFileActions(services: BaishouContextValue['services']) {
  const pickAndImportStickers = useCallback(async (): Promise<EmojiImportResult[]> => {
    if (!services) return []
    return MobileAttachmentManagerService.pickAndImportEmojis(services.attachmentManager)
  }, [services])

  const resolveStickerUri = useCallback(
    async (relativePath: string): Promise<string> => {
      if (!services) return ''
      try {
        return await services.attachmentManager.resolveEmojiPath(relativePath)
      } catch {
        return ''
      }
    },
    [services]
  )

  const removeStickerFile = useCallback(
    async (relativePath: string): Promise<boolean> => {
      if (!services) return false
      return services.attachmentManager.deleteEmoji(relativePath)
    },
    [services]
  )

  return {
    pickAndImportStickers,
    resolveStickerUri,
    removeStickerFile
  }
}
