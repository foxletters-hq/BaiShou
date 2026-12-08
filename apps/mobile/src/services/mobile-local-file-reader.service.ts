import { registerLocalFileReader } from '@baishou/ai'
import type { IFileSystem } from '@baishou/core-mobile'

/** 向 @baishou/ai 注册移动端读盘（BaiShou_Root 外部存储 + 沙盒），发送模型时按需读 base64 / 原生 UTF-8 文本 */
export function setupMobileLocalFileReader(fileSystem: IFileSystem): void {
  registerLocalFileReader({
    readBase64: (path) => fileSystem.readFile(path, 'base64'),
    readText: async (path, maxBytes) => {
      if (maxBytes && maxBytes > 0 && typeof fileSystem.readFileHead === 'function') {
        return fileSystem.readFileHead(path, maxBytes)
      }
      const text = await fileSystem.readFile(path, 'utf8')
      return maxBytes && maxBytes > 0 && text.length > maxBytes ? text.slice(0, maxBytes) : text
    }
  })
}
