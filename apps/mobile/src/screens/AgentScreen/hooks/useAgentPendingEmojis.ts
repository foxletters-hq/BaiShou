import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  normalizeEmojiToolConfig,
  publishPlayfulProcessStatus,
  resolveAssistantEmojiConfig,
  type EmojiItem,
  type ToolManagementConfig
} from '@baishou/shared'
import { resolvePendingEmoji } from '../utils/resolve-pending-emoji.util'
import type { useBaishou } from '../../../providers/BaishouProvider'
import type { useAgentStream } from '../../../hooks/useAgentStream'

type MobileServices = ReturnType<typeof useBaishou>['services']
type QueuedStickerSlice = ReturnType<typeof useAgentStream>['pendingEmojis']
type AssistantStickerScope = { emojiEnabled?: boolean; emojiGroupIds?: string[] } | null | undefined

export interface PendingStickerAttachmentView {
  id: string
  fileName: string
  filePath: string
  isImage: true
  isPdf: false
}

/**
 * 将流式期间排入的贴纸引用与当前伙伴可用贴纸池匹配，并并发解析为本地可渲染附件列表。
 */
export function useAgentPendingEmojis(
  services: MobileServices,
  currentAssistant: AssistantStickerScope,
  pendingEmojis: QueuedStickerSlice
) {
  const [stickerToolConfig, setStickerToolConfig] = useState(() =>
    normalizeEmojiToolConfig({ enabled: false, groups: [] })
  )
  const [resolvedUriByKey, setResolvedUriByKey] = useState<Record<string, string>>({})

  useEffect(() => {
    if (!services) return
    let disposed = false
    void (async () => {
      try {
        const storedConfig =
          await services.settingsManager.get<ToolManagementConfig>('tool_management_config')
        if (disposed) return
        publishPlayfulProcessStatus(storedConfig?.playfulProcessStatus !== false)
        if (storedConfig?.emojiConfig) {
          setStickerToolConfig(normalizeEmojiToolConfig(storedConfig.emojiConfig))
        }
      } catch {
        // 读取工具设置异常时保持默认禁用配置，不阻塞会话主流程
      }
    })()
    return () => {
      disposed = true
    }
  }, [services])

  const effectivePool = useMemo(
    () =>
      resolveAssistantEmojiConfig(stickerToolConfig, {
        emojiEnabled: currentAssistant?.emojiEnabled,
        emojiGroupIds: currentAssistant?.emojiGroupIds
      }).emojis,
    [stickerToolConfig, currentAssistant?.emojiEnabled, currentAssistant?.emojiGroupIds]
  )

  const matchSticker = useCallback(
    (queryKey: string): EmojiItem | undefined => resolvePendingEmoji(queryKey, effectivePool),
    [effectivePool]
  )

  useEffect(() => {
    if (!services || pendingEmojis.length === 0) {
      setResolvedUriByKey({})
      return
    }
    let disposed = false
    const uniqueKeys = Array.from(new Set(pendingEmojis.map((entry) => entry.emojiId)))

    void (async () => {
      const pairs = await Promise.all(
        uniqueKeys.map(async (queryKey): Promise<[string, string] | null> => {
          const matched = matchSticker(queryKey)
          if (!matched) return null
          try {
            const localUri = await services.attachmentManager.resolveEmojiPath(matched.relativePath)
            return localUri ? [queryKey, localUri] : null
          } catch (err) {
            console.warn('[AgentScreen] 流式贴纸路径解析失败:', matched.relativePath, err)
            return null
          }
        })
      )
      if (disposed) return
      const uriMap: Record<string, string> = {}
      for (const pair of pairs) {
        if (pair) {
          uriMap[pair[0]] = pair[1]
        }
      }
      setResolvedUriByKey(uriMap)
    })()

    return () => {
      disposed = true
    }
  }, [services, pendingEmojis, matchSticker])

  const pendingEmojiAttachments = useMemo<PendingStickerAttachmentView[]>(() => {
    if (pendingEmojis.length === 0 || effectivePool.length === 0) return []
    const attachments: PendingStickerAttachmentView[] = []
    for (const entry of pendingEmojis) {
      const matched = matchSticker(entry.emojiId)
      const localUri = resolvedUriByKey[entry.emojiId]
      if (!matched || !localUri) continue
      attachments.push({
        id: matched.id,
        fileName: matched.name || matched.id,
        filePath: localUri,
        isImage: true,
        isPdf: false
      })
    }
    return attachments
  }, [pendingEmojis, effectivePool, matchSticker, resolvedUriByKey])

  return { pendingEmojiAttachments }
}
