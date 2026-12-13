import { ipcMain } from 'electron'
import { emojiService } from '../services/emoji.service'

/**
 * 注册伙伴表情贴纸主进程 IPC 路由（保持通道协议兼容）
 */
export function registerEmojiIPC(): void {
  ipcMain.handle('emoji:pick-and-import', () => emojiService.pickAndImportEmojis())
  ipcMain.handle('emoji:list', () => emojiService.listEmojis())
  ipcMain.handle('emoji:resolve-path', (_event, relativePath: string) =>
    emojiService.resolveEmojiPath(relativePath)
  )
  ipcMain.handle('emoji:resolve-paths', (_event, relativePaths: string[]) =>
    emojiService.resolveEmojiPaths(relativePaths)
  )
  ipcMain.handle('emoji:delete', (_event, relativePath: string) =>
    emojiService.deleteEmoji(relativePath)
  )
}
