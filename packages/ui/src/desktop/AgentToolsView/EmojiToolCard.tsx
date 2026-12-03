import React, { useCallback, useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ImagePlus, Settings2, Sticker, Trash2, Upload } from 'lucide-react'
import {
  DEFAULT_EMOJI_GROUP_ID,
  normalizeEmojiToolConfig,
  stripStickerFileExtension,
  type EmojiItem
} from '@baishou/shared'
import { HelpTooltip } from '../HelpTooltip'
import { Input } from '../Input/Input'
import { Modal } from '../Modal/Modal'
import { Switch } from '../Switch/Switch'
import { toast } from '../Toast/useToast'
import type { EmojiToolConfig, ToolManagementConfig } from './agent-tools.types'
import styles from './StickerToolCard.module.css'

interface DesktopEmojiBridge {
  pickAndImport?: () => Promise<
    Array<{ relativePath: string; originalName: string; error: string | null }>
  >
  resolvePaths?: (relativePaths: string[]) => Promise<string[]>
  delete?: (relativePath: string) => Promise<boolean>
}

export interface EmojiToolCardProps {
  config: ToolManagementConfig
  onChange: (config: ToolManagementConfig) => void
}

function getDesktopEmojiBridge(): DesktopEmojiBridge | undefined {
  if (typeof window === 'undefined') return undefined
  const host = window as unknown as { api?: { emoji?: DesktopEmojiBridge } }
  return host.api?.emoji
}

function collectPrimaryStickers(rawConfig?: EmojiToolConfig): EmojiItem[] {
  const normalized = normalizeEmojiToolConfig(rawConfig)
  if (normalized.groups.length > 0) {
    return normalized.groups[0]?.emojis ?? []
  }
  return Array.isArray(rawConfig?.emojis) ? rawConfig.emojis : []
}

function applyPrimaryStickersUpdate(
  rawConfig: EmojiToolConfig | undefined,
  nextStickers: EmojiItem[],
  fallbackGroupLabel: string
): EmojiToolConfig {
  const normalized = normalizeEmojiToolConfig(rawConfig)
  const restGroups = normalized.groups.slice(1)
  const primaryGroup = normalized.groups[0]
    ? { ...normalized.groups[0], emojis: nextStickers }
    : { id: DEFAULT_EMOJI_GROUP_ID, name: fallbackGroupLabel, emojis: nextStickers }

  return {
    ...normalized,
    groups: [primaryGroup, ...restGroups],
    emojis: nextStickers
  }
}

/**
 * 白守原生伙伴贴纸工具卡片（桌面端独立卡片视图）
 */
export const EmojiToolCard: React.FC<EmojiToolCardProps> = ({ config, onChange }) => {
  const { t } = useTranslation()
  const rawEmojiCfg = config.emojiConfig
  const isEnabled = rawEmojiCfg?.enabled === true
  const stickers = useMemo(() => collectPrimaryStickers(rawEmojiCfg), [rawEmojiCfg])

  const [dialogOpen, setDialogOpen] = useState(false)
  const [previewMap, setPreviewMap] = useState<Record<string, string>>({})
  const [importing, setImporting] = useState(false)

  const refreshPreviews = useCallback(async () => {
    if (stickers.length === 0) {
      setPreviewMap({})
      return
    }
    const bridge = getDesktopEmojiBridge()
    if (!bridge?.resolvePaths) return

    try {
      const resolvedUrls = await bridge.resolvePaths(stickers.map((item) => item.relativePath))
      const nextMap: Record<string, string> = {}
      stickers.forEach((item, index) => {
        const uri = resolvedUrls[index]
        if (uri) nextMap[item.id] = uri
      })
      setPreviewMap(nextMap)
    } catch {
      // 预览解析异常时不阻塞主面板交互
    }
  }, [stickers])

  useEffect(() => {
    void refreshPreviews()
  }, [refreshPreviews])

  useEffect(() => {
    if (dialogOpen) {
      void refreshPreviews()
    }
  }, [dialogOpen, refreshPreviews])

  const commitStickers = (nextList: EmojiItem[]) => {
    const defaultGroupName = t('agent.tools.emoji_default_group_name', '默认贴纸组')
    onChange({
      ...config,
      emojiConfig: applyPrimaryStickersUpdate(rawEmojiCfg, nextList, defaultGroupName)
    })
  }

  const handleToggleEnabled = () => {
    const normalized = normalizeEmojiToolConfig(rawEmojiCfg)
    onChange({
      ...config,
      emojiConfig: { ...normalized, enabled: !isEnabled }
    })
  }

  const handleImportFiles = async () => {
    const bridge = getDesktopEmojiBridge()
    if (!bridge?.pickAndImport || importing) return

    setImporting(true)
    try {
      const batch = await bridge.pickAndImport()
      if (!batch || batch.length === 0) return

      const appended: EmojiItem[] = []
      const failures: string[] = []

      for (const entry of batch) {
        if (entry.error) {
          failures.push(entry.error)
          continue
        }
        if (!entry.relativePath) continue

        const fileKey =
          entry.relativePath.replace(/\\/g, '/').split('/').pop() || entry.relativePath
        const baseLabel = (entry.originalName || stripStickerFileExtension(fileKey)).replace(
          /^emoji_/,
          ''
        )
        appended.push({
          id: fileKey,
          name: baseLabel || stripStickerFileExtension(fileKey),
          relativePath: entry.relativePath
        })
      }

      if (failures.length > 0) {
        const summary =
          failures.length === 1
            ? failures[0]!
            : `${t('agent.tools.emoji_import_partial_error', '{{count}} 张贴纸未能导入', {
                count: failures.length
              })}：${failures.join('；')}`
        toast.showError(summary)
      }

      if (appended.length > 0) {
        commitStickers([...stickers, ...appended])
        toast.showSuccess(
          t('agent.tools.emoji_import_success', '已添加 {{count}} 张贴纸', {
            count: appended.length
          })
        )
      }
    } catch {
      toast.showError(t('agent.tools.emoji_import_error', '贴纸导入未完成，请稍后重试'))
    } finally {
      setImporting(false)
    }
  }

  const handleRemoveSticker = (stickerId: string) => {
    const target = stickers.find((item) => item.id === stickerId)
    if (!target) return
    commitStickers(stickers.filter((item) => item.id !== stickerId))
    void getDesktopEmojiBridge()
      ?.delete?.(target.relativePath)
      .catch(() => undefined)
  }

  const handleUpdateLabel = (stickerId: string, nextName: string) => {
    commitStickers(
      stickers.map((item) => (item.id === stickerId ? { ...item, name: nextName } : item))
    )
  }

  const rowClassName = isEnabled
    ? styles.stickerRow
    : `${styles.stickerRow} ${styles.stickerRowMuted}`

  return (
    <div className={rowClassName}>
      <div className={styles.rowBody}>
        <div className={styles.badgeIcon}>
          <Sticker size={18} />
        </div>
        <div className={styles.metaColumn}>
          <div className={styles.titleLine}>
            <span className={styles.rowLabel}>{t('agent.tools.emoji_send', '表情贴纸')}</span>
            {stickers.length > 0 ? (
              <span className={styles.countPill}>{stickers.length}</span>
            ) : null}
            <HelpTooltip
              content={t(
                'agent.tools.emoji_send_desc',
                '允许伙伴结合对话氛围挑选贴纸回应，让日常交流更有温度'
              )}
            />
          </div>
        </div>
        <button
          type="button"
          className={styles.configTrigger}
          onClick={() => setDialogOpen(true)}
          title={t('agent.tools.emoji_settings', '管理贴纸')}
          aria-label={t('agent.tools.emoji_settings', '管理贴纸')}
        >
          <Settings2 size={15} />
        </button>
        <Switch checked={isEnabled} onChange={handleToggleEnabled} />
      </div>

      <Modal
        isOpen={dialogOpen}
        onClose={() => setDialogOpen(false)}
        closeOnOverlayClick
        className={styles.dialogShell}
        title={
          <span className={styles.dialogHeaderTitle}>
            <Sticker size={18} />
            <span>{t('agent.tools.emoji_settings_title', '表情贴纸管理')}</span>
          </span>
        }
      >
        <div className={styles.dialogWorkspace}>
          <div className={styles.toolbarStrip}>
            <span className={styles.toolbarSummary}>
              {t('agent.tools.emoji_manage_label', '贴纸图库')}
            </span>
          </div>

          {stickers.length === 0 ? (
            <div className={styles.stickerMatrixEmpty}>
              <button
                type="button"
                className={styles.emptyDropzoneBtn}
                disabled={importing}
                onClick={() => void handleImportFiles()}
              >
                <ImagePlus size={28} />
                <p className={styles.emptyDropzoneCaption}>
                  {importing
                    ? t('agent.tools.emoji_importing', '正在导入贴纸…')
                    : t('agent.tools.emoji_empty_hint', '暂未添加贴纸，点击从本地选择图片')}
                </p>
              </button>
            </div>
          ) : (
            <div className={styles.stickerMatrix}>
              {stickers.map((item) => (
                <div key={item.id} className={styles.tileCard}>
                  <div className={styles.tileThumbBox}>
                    {previewMap[item.id] ? (
                      <img
                        src={previewMap[item.id]}
                        alt={item.name}
                        className={styles.tileThumbImg}
                      />
                    ) : (
                      <ImagePlus size={22} className={styles.tileFallbackIcon} />
                    )}
                  </div>
                  <div className={styles.tileCaptionBar}>
                    <Input
                      fieldSize="small"
                      className={styles.tileInputHost}
                      inputClassName={`baishou-form-field--embed ${styles.tileInputField}`}
                      value={item.name}
                      onChange={(event) => handleUpdateLabel(item.id, event.target.value)}
                      placeholder={t('agent.tools.emoji_name_placeholder', '贴纸含义')}
                    />
                    <button
                      type="button"
                      className={styles.tileRemoveBtn}
                      onClick={() => handleRemoveSticker(item.id)}
                      title={t('agent.tools.emoji_delete', '移除贴纸')}
                      aria-label={t('agent.tools.emoji_delete', '移除贴纸')}
                    >
                      <Trash2 size={13} />
                    </button>
                  </div>
                </div>
              ))}
              <button
                type="button"
                className={styles.uploadTileBtn}
                disabled={importing}
                onClick={() => void handleImportFiles()}
              >
                <Upload size={20} />
                <span>
                  {importing
                    ? t('agent.tools.emoji_importing', '正在导入贴纸…')
                    : t('agent.tools.emoji_add', '添加贴纸')}
                </span>
              </button>
            </div>
          )}
        </div>
      </Modal>
    </div>
  )
}
