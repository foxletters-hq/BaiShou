/**
 * 仅用于应用沙盒 / cache / content:// 等 Expo 可写路径。
 * 业务数据（BaiShou_Root）不得直接 import 本模块。
 */
import { Directory, File, Paths } from 'expo-file-system'

export const documentDirectory = Paths.document.uri
export const cacheDirectory = Paths.cache.uri

/** 与 legacy EncodingType 兼容，供 MobileFileSystem 使用 */
export const EncodingType = {
  UTF8: 'utf8',
  Base64: 'base64'
} as const

export interface SandboxFileInfo {
  exists: boolean
  isDirectory: boolean
  size?: number
  modificationTime?: number
}

function toDirectory(uri: string): Directory {
  return new Directory(uri)
}

function toFile(uri: string): File {
  return new File(uri)
}

export async function getInfoAsync(uri: string): Promise<SandboxFileInfo> {
  const directory = toDirectory(uri)
  if (directory.exists) {
    const info = directory.info()
    return {
      exists: true,
      isDirectory: true,
      size: info.size ?? undefined,
      modificationTime: info.modificationTime ?? undefined
    }
  }

  const file = toFile(uri)
  if (file.exists) {
    const info = file.info()
    return {
      exists: true,
      isDirectory: false,
      size: info.size ?? undefined,
      modificationTime: info.modificationTime ?? undefined
    }
  }

  return { exists: false, isDirectory: false }
}

export async function readAsStringAsync(
  uri: string,
  options?: { encoding?: (typeof EncodingType)['Base64'] | 'base64' }
): Promise<string> {
  const directory = toDirectory(uri)
  if (directory.exists) {
    throw new Error(`Path is a directory: ${uri}`)
  }
  const file = toFile(uri)
  if (options?.encoding === EncodingType.Base64 || options?.encoding === 'base64') {
    return file.base64()
  }
  return file.text()
}

export async function writeAsStringAsync(
  uri: string,
  contents: string,
  options?: { encoding?: (typeof EncodingType)['Base64'] | 'base64' }
): Promise<void> {
  const file = toFile(uri)
  file.write(contents, {
    encoding:
      options?.encoding === EncodingType.Base64 || options?.encoding === 'base64'
        ? 'base64'
        : 'utf8'
  })
}

/** 同步写盘封装：仅用于致命崩溃等进程即将退出、无法等待微任务队列的落盘路径 */
export function writeStringSync(uri: string, contents: string): void {
  toFile(uri).write(contents, { encoding: 'utf8' })
}

export async function makeDirectoryAsync(
  uri: string,
  options?: { intermediates?: boolean }
): Promise<void> {
  toDirectory(uri).create({
    intermediates: options?.intermediates ?? false,
    idempotent: true
  })
}

export async function readDirectoryAsync(uri: string): Promise<string[]> {
  return toDirectory(uri)
    .list()
    .map((entry) => entry.name)
}

export async function copyAsync(options: { from: string; to: string }): Promise<void> {
  const fromDirectory = toDirectory(options.from)
  if (fromDirectory.exists) {
    fromDirectory.copy(toDirectory(options.to))
    return
  }
  toFile(options.from).copy(toFile(options.to))
}

export async function moveAsync(options: { from: string; to: string }): Promise<void> {
  const fromDirectory = toDirectory(options.from)
  if (fromDirectory.exists) {
    fromDirectory.move(toDirectory(options.to))
    return
  }
  toFile(options.from).move(toFile(options.to))
}

export async function deleteAsync(uri: string, options?: { idempotent?: boolean }): Promise<void> {
  const directory = toDirectory(uri)
  if (directory.exists) {
    try {
      directory.delete()
    } catch (error) {
      if (!options?.idempotent) throw error
    }
    return
  }

  const file = toFile(uri)
  if (file.exists) {
    try {
      file.delete()
    } catch (error) {
      if (!options?.idempotent) throw error
    }
    return
  }

  if (!options?.idempotent) {
    throw new Error(`Path not found: ${uri}`)
  }
}

/**
 * 读取 URI 前若干字节用于图片魔数探测（PNG / WebP / GIF），避免全文件解码到 JS 堆。
 * 对不支持随机读取的 content:// 回退至 legacy 区间读取或 fetch，失败时静默返回 null。
 */
export async function readHeaderBytesSafe(
  uri: string,
  byteLength = 16
): Promise<Uint8Array | null> {
  if (!uri) return null
  try {
    const file = toFile(uri)
    const openFn = (
      file as unknown as {
        open?: () => { readBytes: (len: number) => Uint8Array; close: () => void }
      }
    ).open
    if (typeof openFn === 'function') {
      const handle = openFn.call(file)
      try {
        const bytes = handle.readBytes(byteLength)
        if (bytes && bytes.length > 0) return bytes
      } finally {
        handle.close()
      }
    }
  } catch {
    // fallback below
  }

  try {
    const legacy = await import('expo-file-system/legacy')
    const b64 = await legacy.readAsStringAsync(uri, {
      encoding: legacy.EncodingType.Base64,
      position: 0,
      length: byteLength
    })
    if (b64) {
      const binary = globalThis.atob ? globalThis.atob(b64) : ''
      if (binary.length > 0) {
        const out = new Uint8Array(binary.length)
        for (let i = 0; i < binary.length; i += 1) {
          out[i] = binary.charCodeAt(i)
        }
        return out
      }
    }
  } catch {
    // ignore
  }

  return null
}
