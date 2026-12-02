import i18n from 'i18next'
import { dialog } from 'electron'
import type { EmojiImportResult } from '@baishou/core-desktop'
import { DesktopAttachmentManagerService } from './desktop-attachment-manager.service'
import { DesktopStoragePathService } from './path.service'

const STICKER_DIALOG_EXTENSIONS = ['jpg', 'png', 'jpeg', 'webp', 'gif']

/**
 * 桌面端主进程贴纸资源协调服务：衔接系统文件选择器与小窝附件目录
 */
export class EmojiService {
  private readonly attachments: DesktopAttachmentManagerService

  constructor() {
    const storagePaths = new DesktopStoragePathService()
    this.attachments = new DesktopAttachmentManagerService(storagePaths)
  }

  async pickAndImportEmojis(): Promise<EmojiImportResult[]> {
    const selection = await dialog.showOpenDialog({
      title: i18n.t('auto.apps.desktop.src.main.services.emoji.service.L23', '选择表情贴纸'),
      buttonLabel: i18n.t('auto.apps.desktop.src.main.services.emoji.service.L24', '导入'),
      properties: ['openFile', 'multiSelections'],
      filters: [{ name: 'Sticker Images', extensions: STICKER_DIALOG_EXTENSIONS }]
    })

    if (selection.canceled || selection.filePaths.length === 0) {
      return []
    }

    const outcomes: EmojiImportResult[] = []
    for (const candidatePath of selection.filePaths) {
      try {
        outcomes.push(await this.attachments.importEmoji(candidatePath))
      } catch (err: unknown) {
        const message = err instanceof Error ? err.message : String(err)
        outcomes.push({
          relativePath: '',
          originalName: '',
          error: `贴纸导入失败: ${message}`
        })
      }
    }
    return outcomes
  }

  async listEmojis(): Promise<string[]> {
    return this.attachments.listEmojis()
  }

  async resolveEmojiPath(relativePath: string): Promise<string> {
    return this.attachments.resolveEmojiPath(relativePath)
  }

  async resolveEmojiPaths(relativePaths: string[]): Promise<string[]> {
    const resolvedUris: string[] = []
    for (const key of relativePaths) {
      try {
        resolvedUris.push(await this.attachments.resolveEmojiPath(key))
      } catch {
        // 缺失的贴纸文件在批量预览时静默跳过，避免中断整组解析
      }
    }
    return resolvedUris
  }

  async deleteEmoji(relativePath: string): Promise<boolean> {
    return this.attachments.deleteEmoji(relativePath)
  }
}

export const emojiService = new EmojiService()
