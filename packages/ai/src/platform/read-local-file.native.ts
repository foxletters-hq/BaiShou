/**
 * React Native：通过 registerLocalFileReader 注入 IFileSystem 读盘能力。
 * 发送模型时由 attachment-content.builder / normalizeImageForModel 按需读 base64。
 */
import { extractPromptDocumentText } from '@baishou/shared'
import { getLocalFileReader } from './local-file-reader.registry'

function decodeBase64ToBytes(base64: string): Uint8Array {
  const clean = base64.replace(/^data:[^;]+;base64,/, '').replace(/\s+/g, '')
  if (!clean) return new Uint8Array(0)
  if (typeof atob === 'function') {
    const binary = atob(clean)
    const out = new Uint8Array(binary.length)
    for (let i = 0; i < binary.length; i++) {
      out[i] = binary.charCodeAt(i)
    }
    return out
  }
  const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'
  const out: number[] = []
  let buffer = 0
  let bits = 0
  for (let i = 0; i < clean.length; i++) {
    const ch = clean[i]!
    if (ch === '=') break
    const val = chars.indexOf(ch)
    if (val < 0) continue
    buffer = (buffer << 6) | val
    bits += 6
    if (bits >= 8) {
      bits -= 8
      out.push((buffer >>> bits) & 0xff)
    }
  }
  return new Uint8Array(out)
}

export function canReadLocalPath(filePath: string): boolean {
  const trimmed = filePath?.trim() ?? ''
  if (!trimmed) return false
  if (trimmed.startsWith('http://') || trimmed.startsWith('https://')) return false
  return getLocalFileReader() != null
}

export function readLocalFileAsBase64(_filePath: string): string {
  return ''
}

export async function readLocalFileAsBase64Async(filePath: string): Promise<string> {
  const reader = getLocalFileReader()
  if (!reader || !filePath?.trim()) return ''
  try {
    return await reader.readBase64(filePath)
  } catch {
    return ''
  }
}

export async function readLocalFileBufferAsync(_filePath: string): Promise<Uint8Array | null> {
  return null
}

/**
 * 线性分块 UTF-8 解码器：避免 React Native / Hermes 上 Expo 纯 JS TextDecoder
 *（Array.slice + reverse + pop + 逐字符拼接）在大文本附件场景阻塞 JS 主线程。
 */
function decodeUtf8BytesFast(bytes: Uint8Array): string {
  const len = bytes.length
  if (len === 0) return ''
  const chunks: string[] = []
  const codeUnits: number[] = []
  const FLUSH_LIMIT = 4096

  const flush = () => {
    if (codeUnits.length === 0) return
    chunks.push(String.fromCharCode(...codeUnits))
    codeUnits.length = 0
  }

  let i = 0
  while (i < len) {
    const b0 = bytes[i++]!
    if (b0 < 0x80) {
      codeUnits.push(b0)
    } else if ((b0 & 0xe0) === 0xc0 && i < len) {
      const b1 = bytes[i++]!
      if ((b1 & 0xc0) === 0x80) {
        const cp = ((b0 & 0x1f) << 6) | (b1 & 0x3f)
        codeUnits.push(cp >= 0x80 ? cp : 0xfffd)
      } else {
        i -= 1
        codeUnits.push(0xfffd)
      }
    } else if ((b0 & 0xf0) === 0xe0 && i + 1 < len) {
      const b1 = bytes[i++]!
      const b2 = bytes[i++]!
      if ((b1 & 0xc0) === 0x80 && (b2 & 0xc0) === 0x80) {
        const cp = ((b0 & 0x0f) << 12) | ((b1 & 0x3f) << 6) | (b2 & 0x3f)
        codeUnits.push(cp >= 0x800 && (cp < 0xd800 || cp > 0xdfff) ? cp : 0xfffd)
      } else {
        i -= 2
        codeUnits.push(0xfffd)
      }
    } else if ((b0 & 0xf8) === 0xf0 && i + 2 < len) {
      const b1 = bytes[i++]!
      const b2 = bytes[i++]!
      const b3 = bytes[i++]!
      if ((b1 & 0xc0) === 0x80 && (b2 & 0xc0) === 0x80 && (b3 & 0xc0) === 0x80) {
        const cp = ((b0 & 0x07) << 18) | ((b1 & 0x3f) << 12) | ((b2 & 0x3f) << 6) | (b3 & 0x3f)
        if (cp >= 0x10000 && cp <= 0x10ffff) {
          const adj = cp - 0x10000
          codeUnits.push(0xd800 | (adj >> 10), 0xdc00 | (adj & 0x3ff))
        } else {
          codeUnits.push(0xfffd)
        }
      } else {
        i -= 3
        codeUnits.push(0xfffd)
      }
    } else {
      codeUnits.push(0xfffd)
    }
    if (codeUnits.length >= FLUSH_LIMIT) {
      flush()
    }
  }
  flush()
  return chunks.join('')
}

export async function readLocalTextFile(filePath: string, maxBytes?: number): Promise<string> {
  const reader = getLocalFileReader()
  if (reader?.readText && filePath?.trim()) {
    try {
      return await reader.readText(filePath, maxBytes)
    } catch {
      // 原生直读失败时安全回退到 base64 读取
    }
  }
  const b64 = await readLocalFileAsBase64Async(filePath)
  if (!b64) return ''
  const bytes = decodeBase64ToBytes(b64)
  const sliced = maxBytes && maxBytes > 0 ? bytes.subarray(0, maxBytes) : bytes
  return decodeUtf8BytesFast(sliced)
}

export async function readPdfTextFromPath(_filePath: string): Promise<string> {
  return ''
}

export async function readLocalDocumentText(
  filePath: string,
  fileName?: string,
  mimeType?: string
): Promise<string> {
  const b64 = await readLocalFileAsBase64Async(filePath)
  if (!b64) return ''
  const bytes = decodeBase64ToBytes(b64)
  return extractPromptDocumentText(fileName || filePath, bytes, mimeType)
}
