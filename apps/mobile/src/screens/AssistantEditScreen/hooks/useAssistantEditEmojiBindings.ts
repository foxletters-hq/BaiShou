import { useCallback, useState } from 'react'
import { normalizeEmojiToolConfig, type EmojiToolConfig } from '@baishou/shared'
import type { BaishouContextValue } from '../../../providers/baishou-provider/types'
import { useEmojiToolSettings } from '../../../hooks/useEmojiToolSettings'
import { useMobileStickerFileActions } from '../../../hooks/useMobileStickerFileActions'

interface UseAssistantEditEmojiBindingsOptions {
  isNew: boolean
  services: BaishouContextValue['services']
  persistMemoryConfig: (updates: {
    emojiEnabled?: boolean
    emojiGroupIds?: string[]
  }) => Promise<void>
}

/**
 * 管理伙伴编辑页的表情贴图启用开关、分组勾选以及底层贴纸文件回调。
 */
export function useAssistantEditEmojiBindings({
  isNew,
  services,
  persistMemoryConfig
}: UseAssistantEditEmojiBindingsOptions) {
  const [emojiEnabled, setEmojiEnabled] = useState(false)
  const [selectedEmojiGroupIds, setSelectedEmojiGroupIds] = useState<string[]>([])
  const { config: emojiConfig, persist: persistEmojiConfig } = useEmojiToolSettings()
  const {
    pickAndImportStickers: handlePickAndImportEmojis,
    resolveStickerUri: handleResolveEmojiPath,
    removeStickerFile: handleDeleteEmoji
  } = useMobileStickerFileActions(services)

  const handleToggleEmojiGroup = useCallback(
    (groupId: string) => {
      setSelectedEmojiGroupIds((prev) => {
        const next = prev.includes(groupId)
          ? prev.filter((item) => item !== groupId)
          : [...prev, groupId]
        if (!isNew) {
          void persistMemoryConfig({ emojiGroupIds: next })
        }
        return next
      })
    },
    [isNew, persistMemoryConfig]
  )

  const handleEmojiEnabledChange = useCallback(
    (enabled: boolean) => {
      setEmojiEnabled(enabled)
      if (!isNew) {
        void persistMemoryConfig({ emojiEnabled: enabled })
      }
    },
    [isNew, persistMemoryConfig]
  )

  const handleEmojiConfigChange = useCallback(
    (next: EmojiToolConfig) => {
      const normalized = normalizeEmojiToolConfig(next)
      void persistEmojiConfig(normalized)
      const validIds = new Set(normalized.groups.map((group) => group.id))
      setSelectedEmojiGroupIds((prev) => {
        const pruned = prev.filter((groupId) => validIds.has(groupId))
        if (pruned.length !== prev.length && !isNew) {
          void persistMemoryConfig({ emojiGroupIds: pruned })
        }
        return pruned
      })
    },
    [isNew, persistEmojiConfig, persistMemoryConfig]
  )

  return {
    emojiConfig,
    globalEmojiEnabled: emojiConfig.enabled === true,
    emojiEnabled,
    setEmojiEnabled,
    selectedEmojiGroupIds,
    setSelectedEmojiGroupIds,
    handleToggleEmojiGroup,
    handleEmojiEnabledChange,
    handleEmojiConfigChange,
    handlePickAndImportEmojis,
    handleResolveEmojiPath,
    handleDeleteEmoji
  }
}
