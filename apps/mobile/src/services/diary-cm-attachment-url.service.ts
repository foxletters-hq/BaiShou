import type { IFileSystem, IStoragePathService } from '@baishou/core-mobile'
import { resolveDisplayFallbackUri } from '../utils/mobile-attachment-display-path.util'
import { resolveAttachmentImageDataUri } from '../utils/mobile-attachment-image-resolver'
import {
  isDiaryAttachmentSrc,
  resolveDiaryAttachmentAbsPath
} from '../utils/mobile-diary-attachment-resolver'

export type DiaryCmAttachmentUrlLoader = (absPath: string) => Promise<string | null>

/**
 * WebView 附件 URI 解析（I-11）：统一走受控尺寸的 editor 缩放缓存，禁止 12MB 同步读盘回退。
 */
export async function resolveDiaryAttachmentUrlForWebView(
  pathService: IStoragePathService,
  fileSystem: IFileSystem,
  date: Date,
  attachmentSrc: string,
  loadCached?: DiaryCmAttachmentUrlLoader
): Promise<string | null> {
  if (!isDiaryAttachmentSrc(attachmentSrc)) return attachmentSrc

  const absPath = await resolveDiaryAttachmentAbsPath(pathService, fileSystem, date, attachmentSrc)
  if (!absPath) return null

  if (loadCached) {
    const cached = await loadCached(absPath)
    if (cached) return cached
  }

  const viaEditor = await resolveAttachmentImageDataUri(fileSystem, absPath, 'editor')
  if (viaEditor) return viaEditor

  return resolveDisplayFallbackUri(absPath)
}
