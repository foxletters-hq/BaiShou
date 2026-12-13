import React, { useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ImagePlus, Trash2 } from 'lucide-react'
import {
  findEmojiGroup,
  logger,
  normalizeEmojiToolConfig,
  upsertEmojiGroup,
  type EmojiGroup,
  type EmojiItem,
  type EmojiToolConfig
} from '@baishou/shared'
import { Input } from '../Input/Input'
import { Button } from '../Button/Button'
import { toast } from '../Toast/useToast'
import styles from '../AgentToolsView/AgentToolsStickerShared.module.css'

interface DesktopStickerIpcBridge {
  resolvePaths?: (relativePaths: string[]) => Promise<Array<string | null | undefined>>
  pickAndImport?: () => Promise<
    Array<{
      relativePath: string
      originalName: string
      error: string | null
    }>
  >
  delete?: (relativePath: string) => Promise<unknown>
}

function getDesktopStickerBridge(): DesktopStickerIpcBridge | undefined {
  if (typeof window === 'undefined') return undefined
  return (window as unknown as { api?: { emoji?: DesktopStickerIpcBridge } }).api?.emoji
}

function deriveStickerStemName(relativePath: string, originalName: string): string {
  const rawCandidate =
    originalName.trim() ||
    relativePath
      .split('/')
      .pop()
      ?.replace(/\.[^./\\]+$/, '') ||
    ''
  return rawCandidate.replace(/^emoji_/, '').trim()
}

function toImportedStickerEntries(
  batch: ReadonlyArray<{ relativePath: string; originalName: string; error: string | null }>
): { appended: EmojiItem[]; failureMessages: string[] } {
  const appended: EmojiItem[] = []
  const failureMessages: string[] = []

  for (const record of batch) {
    if (record.error) {
      failureMessages.push(record.error)
      continue
    }
    const cleanRelPath = record.relativePath.trim()
    if (!cleanRelPath) continue
    const leafFileName = cleanRelPath.split('/').pop() || cleanRelPath
    appended.push({
      id: leafFileName,
      name: deriveStickerStemName(cleanRelPath, record.originalName),
      relativePath: cleanRelPath
    })
  }

  return { appended, failureMessages }
}

/**
 * 订阅贴纸列表并通过主进程 IPC 批量解析预览地址，卸载或依赖变更时自动丢弃过期结果。
 */
function useStickerPreviewUrlMap(
  stickers: readonly EmojiItem[] | undefined
): Record<string, string> {
  const [previewUrlById, setPreviewUrlById] = useState<Record<string, string>>({})

  useEffect(() => {
    let cancelled = false
    const items = stickers ?? []
    if (items.length === 0) {
      setPreviewUrlById({})
      return () => {
        cancelled = true
      }
    }

    const bridge = getDesktopStickerBridge()
    if (!bridge?.resolvePaths) {
      return () => {
        cancelled = true
      }
    }

    const relativeList = items.map((entry) => entry.relativePath)
    void bridge
      .resolvePaths(relativeList)
      .then((resolvedUrls) => {
        if (cancelled || !Array.isArray(resolvedUrls)) return
        const nextMap: Record<string, string> = {}
        for (let idx = 0; idx < items.length; idx++) {
          const uri = resolvedUrls[idx]
          if (typeof uri === 'string' && uri.length > 0) {
            nextMap[items[idx].id] = uri
          }
        }
        setPreviewUrlById(nextMap)
      })
      .catch((err) => {
        logger.warn('[EmojiGroupDetailView] 解析贴纸预览地址失败:', err)
      })

    return () => {
      cancelled = true
    }
  }, [stickers])

  return previewUrlById
}

export interface EmojiGroupDetailViewProps {
  config: EmojiToolConfig
  groupId: string
  onChange: (config: EmojiToolConfig) => void
  layout?: 'page' | 'dialog'
}

export const EmojiGroupDetailView: React.FC<EmojiGroupDetailViewProps> = ({
  config,
  groupId,
  onChange,
  layout = 'page'
}) => {
  const { t } = useTranslation()
  const normalizedConfig = useMemo(() => normalizeEmojiToolConfig(config), [config])
  const currentGroup = useMemo(
    () => findEmojiGroup(normalizedConfig, groupId),
    [normalizedConfig, groupId]
  )
  const [importing, setImporting] = useState(false)
  const previewUrlById = useStickerPreviewUrlMap(currentGroup?.emojis)

  if (!currentGroup) {
    return (
      <div className={styles.emojiSettingsEmpty}>
        {t('agent.tools.emoji_group_not_found', '表情包组不存在')}
      </div>
    )
  }

  const commitGroupPatch = (patch: Partial<EmojiGroup>) => {
    onChange(upsertEmojiGroup(normalizedConfig, { ...currentGroup, ...patch }))
  }

  const onImportStickersClick = async () => {
    const bridge = getDesktopStickerBridge()
    if (!bridge?.pickAndImport || importing) return

    setImporting(true)
    try {
      const batch = await bridge.pickAndImport()
      if (!Array.isArray(batch) || batch.length === 0) return

      const { appended, failureMessages } = toImportedStickerEntries(batch)
      if (appended.length > 0) {
        commitGroupPatch({
          emojis: [...(currentGroup.emojis ?? []), ...appended]
        })
      }
      if (failureMessages.length > 0) {
        toast.showError(failureMessages.join('\n'))
      }
    } catch (err) {
      logger.error('[EmojiGroupDetailView] 批量导入贴纸异常:', {
        error: err instanceof Error ? err.message : String(err)
      })
    } finally {
      setImporting(false)
    }
  }

  const onRemoveStickerItem = async (targetId: string) => {
    const targetItem = currentGroup.emojis?.find((entry) => entry.id === targetId)
    if (!targetItem) return

    const bridge = getDesktopStickerBridge()
    if (bridge?.delete) {
      await bridge.delete(targetItem.relativePath).catch((): boolean => false)
    }

    commitGroupPatch({
      emojis: (currentGroup.emojis ?? []).filter((entry) => entry.id !== targetId)
    })
  }

  const onChangeStickerCaption = (targetId: string, caption: string) => {
    commitGroupPatch({
      emojis: (currentGroup.emojis ?? []).map((entry) =>
        entry.id === targetId ? { ...entry, name: caption } : entry
      )
    })
  }

  const stickerItems = currentGroup.emojis ?? []
  const rootClassName = layout === 'dialog' ? styles.emojiDialogBody : styles.emojiSettingsPage

  return (
    <div className={rootClassName}>
      <div className={styles.emojiDialogField}>
        <span className={styles.emojiFieldLabel}>
          {t('agent.tools.emoji_group_name', '组名称')}
        </span>
        <Input
          value={currentGroup.name}
          onChange={(ev) => commitGroupPatch({ name: ev.target.value })}
          placeholder={t('agent.tools.emoji_group_name_placeholder', '例如：日常、工作')}
          maxLength={24}
        />
      </div>

      <div className={styles.emojiDialogToolbar}>
        <span className={styles.emojiFieldLabel}>
          {t('agent.tools.emoji_stickers_title', '表情贴图')}
        </span>
        <Button
          type="button"
          variant="outlined"
          size="small"
          onClick={() => void onImportStickersClick()}
          disabled={importing}
        >
          {t('agent.tools.emoji_upload', '上传表情')}
        </Button>
      </div>

      {stickerItems.length > 0 ? (
        <div className={styles.stickerTileGrid}>
          {stickerItems.map((sticker) => {
            const previewSrc = previewUrlById[sticker.id]
            return (
              <div key={sticker.id} className={styles.stickerTile}>
                <div className={styles.stickerTilePreview}>
                  {previewSrc ? (
                    <img
                      src={previewSrc}
                      alt={sticker.name}
                      className={styles.stickerTilePicture}
                    />
                  ) : (
                    <div className={styles.stickerTileFallback}>
                      <ImagePlus size={24} />
                    </div>
                  )}
                </div>

                <div className={styles.stickerTileMetaBar}>
                  <Input
                    fieldSize="small"
                    className={styles.stickerTileInputWrap}
                    inputClassName={`baishou-form-field--embed ${styles.stickerTileInput}`}
                    value={sticker.name}
                    onChange={(ev) => onChangeStickerCaption(sticker.id, ev.target.value)}
                    placeholder={t('agent.tools.emoji_name_placeholder', '名称')}
                  />
                  <button
                    type="button"
                    className={styles.stickerTileRemoveAction}
                    onClick={() => void onRemoveStickerItem(sticker.id)}
                    title={t('common.delete')}
                  >
                    <Trash2 size={14} />
                  </button>
                </div>
              </div>
            )
          })}
        </div>
      ) : (
        <div className={styles.emojiStickerAreaEmpty}>
          {importing
            ? t('agent.tools.emoji_importing', '导入中...')
            : t('agent.tools.emoji_stickers_empty', '暂无表情贴图')}
        </div>
      )}
    </div>
  )
}
