import {
  classifyPromptAttachmentKind,
  DEFAULT_COMPRESS_IMAGES_ON_INSERT,
  extensionOfFileName,
  extractPromptDocumentText,
  isConvertiblePromptDocument,
  logger,
  PROMPT_CONVERTIBLE_DOCUMENT_MAX_BYTES,
  supportsNativePdf
} from '@baishou/shared'
import type { IFileSystem, IStoragePathService } from '@baishou/core-mobile'
import { getMobileCompressImagesOnInsert, type MobileSettingsManagerLike } from '../stores'
import { prepareDiaryAttachmentImageForInsert } from '../utils/mobile-attachment-image-resolver'
import {
  estimateBase64ByteLength,
  inspectDiaryImageHeader
} from '../utils/mobile-diary-image-header.util'
import {
  decodeBase64HeaderBytes,
  type DetectedImageFormat
} from '../utils/mobile-image-format.util'
import { extractPdfText } from '../utils/mobile-pdf.util'
import { normalizeExternalStoragePath } from './android-external-fs'
import { cacheDirectory, deleteAsync, EncodingType, writeAsStringAsync } from './mobile-sandbox-fs'
import { importUriToPath } from './mobile-uri-import'

const SUPPORTED_AGENT_IMAGE_EXTS = new Set([
  '.png',
  '.jpg',
  '.jpeg',
  '.gif',
  '.webp',
  '.bmp',
  '.avif',
  '.heic',
  '.heif',
  '.svg'
])

let agentCompressStageSeq = 0

function base64ToUint8Array(base64: string): Uint8Array {
  const clean = base64.replace(/^data:[^;]+;base64,/, '').replace(/\s+/g, '')
  if (!clean) return new Uint8Array(0)
  if (typeof atob === 'function') {
    const binary = atob(clean)
    const bytes = new Uint8Array(binary.length)
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i)
    }
    return bytes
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

function mimeTypeFromImageExt(ext: string): string {
  switch (ext.toLowerCase()) {
    case '.png':
      return 'image/png'
    case '.gif':
      return 'image/gif'
    case '.webp':
      return 'image/webp'
    case '.bmp':
      return 'image/bmp'
    case '.svg':
      return 'image/svg+xml'
    case '.avif':
      return 'image/avif'
    case '.heic':
      return 'image/heic'
    case '.heif':
      return 'image/heif'
    default:
      return 'image/jpeg'
  }
}

function extFromDetectedImageFormat(format: DetectedImageFormat): string | null {
  switch (format) {
    case 'png':
      return '.png'
    case 'jpeg':
      return '.jpg'
    case 'gif':
      return '.gif'
    case 'webp':
      return '.webp'
    case 'bmp':
      return '.bmp'
    case 'svg':
      return '.svg'
    default:
      return null
  }
}

function inferPastedImageExt(att: AttachmentInput, cleanBase64: string): string {
  const headerInfo = inspectDiaryImageHeader(decodeBase64HeaderBytes(cleanBase64, 64))
  const fromHeader = extFromDetectedImageFormat(headerInfo?.format ?? null)
  if (fromHeader) return fromHeader

  const fromName = extensionOfFileName(att.fileName || att.name || '').toLowerCase()
  if (fromName && SUPPORTED_AGENT_IMAGE_EXTS.has(fromName)) {
    return fromName
  }

  const dataHeader = String(att.data || '').match(/^data:([^;]+);base64,/i)
  const mime = (att.mimeType || dataHeader?.[1] || '').trim().toLowerCase()
  if (mime.includes('png')) return '.png'
  if (mime.includes('jpeg') || mime.includes('jpg')) return '.jpg'
  if (mime.includes('gif')) return '.gif'
  if (mime.includes('webp')) return '.webp'
  if (mime.includes('bmp')) return '.bmp'
  if (mime.includes('svg')) return '.svg'
  if (mime.includes('avif')) return '.avif'
  if (mime.includes('heic')) return '.heic'
  if (mime.includes('heif')) return '.heif'
  return '.png'
}

function alignCompressedFileName(
  currentName: string | undefined,
  fallbackBase: string,
  finalExt: string,
  fallbackFull: string
): string {
  if (!currentName) return fallbackFull
  if (extensionOfFileName(currentName).toLowerCase() === finalExt.toLowerCase()) {
    return currentName
  }
  return `${currentName.replace(/\.[^.]+$/, '') || fallbackBase}${finalExt}`
}

export type AttachmentInput = {
  type?: string
  filePath?: string
  fileName?: string
  name?: string
  url?: string
  data?: string
  mimeType?: string
  width?: number
  height?: number
  fileSize?: number
  isText?: boolean
  isImage?: boolean
  isPdf?: boolean
  textContent?: string
}

export interface ProcessAgentAttachmentsOptions {
  settingsManager?: MobileSettingsManagerLike | null
  compressImagesOnInsert?: boolean
}

export { stripAttachmentBinaryForStorage } from '@baishou/shared'

/**
 * 将聊天附件复制到 vault 会话目录（对齐桌面 agent-attachment.ipc）。
 * 当设置中开启 compressImagesOnInsert（默认 true）时，图片附件复用共享压缩策略（2560px / 长图短边 1440px / Q88 / 512KB 直通）。
 */
export async function processAgentAttachments(
  pathService: IStoragePathService,
  fileSystem: IFileSystem,
  sessionId: string,
  attachments: AttachmentInput[] | undefined,
  modelId: string,
  providerType: string,
  options?: ProcessAgentAttachmentsOptions
): Promise<AttachmentInput[] | undefined> {
  if (!attachments?.length) return attachments

  const base = await pathService.getAttachmentsBaseDirectory()
  const safeSessionId = sessionId.replace(/[\\/]/g, '')
  const sessionDir = `${base}/${safeSessionId}`
  await fileSystem.mkdir(sessionDir, { recursive: true })

  let cachedShouldCompress: Promise<boolean> | null =
    typeof options?.compressImagesOnInsert === 'boolean'
      ? Promise.resolve(options.compressImagesOnInsert)
      : null
  const getShouldCompress = (): Promise<boolean> => {
    if (!cachedShouldCompress) {
      cachedShouldCompress = getMobileCompressImagesOnInsert(options?.settingsManager)
        .then((val) => val ?? DEFAULT_COMPRESS_IMAGES_ON_INSERT)
        .catch(() => DEFAULT_COMPRESS_IMAGES_ON_INSERT)
    }
    return cachedShouldCompress
  }

  const stageSourceToSandbox = async (sourceUri: string, ext: string): Promise<string | null> => {
    if (!cacheDirectory) return null
    const safeExt = SUPPORTED_AGENT_IMAGE_EXTS.has(ext.toLowerCase()) ? ext.toLowerCase() : '.jpg'
    const stageName = `agent_compress_stage_${Date.now()}_${++agentCompressStageSeq}${safeExt}`
    const stageUri = `${cacheDirectory.replace(/\/$/, '')}/${stageName}`
    const stagePath = normalizeExternalStoragePath(stageUri)
    await importUriToPath(sourceUri, stagePath, fileSystem)
    return stageUri
  }

  return Promise.all(
    attachments.map(async (att, index) => {
      const out = { ...att }
      const fileName = att.fileName || att.name
      const source = att.filePath || att.url?.replace(/^file:\/\//, '')
      const uniqueSuffix = attachments.length > 1 ? `${Date.now()}_${index}` : `${Date.now()}`

      if (source && fileName) {
        const origExt = extensionOfFileName(fileName) || extensionOfFileName(source)
        const baseName = fileName.replace(/\.[^.]+$/, '') || 'attachment'
        const classifyInputName = fileName || `${baseName}${origExt}`
        const preFlags = classifyPromptAttachmentKind(classifyInputName, out.mimeType)
        const normalizedSourceUri =
          source.startsWith('file://') ||
          source.startsWith('content://') ||
          source.startsWith('ph://')
            ? source
            : `file://${source}`

        let importSourceUri = normalizedSourceUri
        let finalExt = origExt
        let compressed = false
        let cleanupTempUri: string | undefined

        try {
          if (preFlags.isImage && (await getShouldCompress())) {
            try {
              const prepared = await prepareDiaryAttachmentImageForInsert({
                uri: normalizedSourceUri,
                ext: origExt || '.jpg',
                mimeType: out.mimeType,
                width: att.width,
                height: att.height,
                fileSize: att.fileSize,
                fileSystem,
                stageSourceToSandbox
              })
              if (prepared.compressed) {
                importSourceUri = prepared.uri
                finalExt = prepared.ext
                compressed = true
              }
              cleanupTempUri = prepared.cleanupTempUri
            } catch (compressErr) {
              logger.warn(
                '[AgentAttachment] Image compression failed, keeping original:',
                compressErr instanceof Error ? compressErr : undefined
              )
            }
          }

          const newFileName = `${baseName}_${uniqueSuffix}${finalExt || ''}`
          const dest = `${sessionDir}/${newFileName}`

          await importUriToPath(importSourceUri, dest, fileSystem)
          out.url = dest
          out.filePath = dest
          out.fileName = compressed
            ? alignCompressedFileName(out.fileName, baseName, finalExt, newFileName)
            : out.fileName || newFileName
          out.name = compressed
            ? alignCompressedFileName(out.name, baseName, finalExt, out.fileName)
            : out.name || out.fileName

          const classifyName = compressed ? newFileName : fileName || newFileName
          const flags = classifyPromptAttachmentKind(classifyName, out.mimeType)
          const isConvertible = isConvertiblePromptDocument(classifyName, out.mimeType)
          const isImage = flags.isImage
          const isPdf = flags.isPdf
          const isText = flags.isText

          out.isImage = isImage
          out.isPdf = isPdf
          out.isText = isText || isConvertible

          if (isImage) {
            out.type = 'image'
            out.mimeType = mimeTypeFromImageExt(finalExt)
          } else if (isPdf) {
            out.type = 'file'
            out.mimeType = 'application/pdf'
          } else if (isConvertible) {
            out.type = 'file'
          } else if (isText) {
            out.type = 'text'
          }

          if (isConvertible) {
            try {
              const st = await fileSystem.stat(dest)
              if ((st.size ?? 0) <= PROMPT_CONVERTIBLE_DOCUMENT_MAX_BYTES) {
                const encoded = await fileSystem.readFile(dest, 'base64')
                out.textContent = extractPromptDocumentText(
                  classifyName,
                  base64ToUint8Array(encoded),
                  out.mimeType
                )
                out.isText = true
              }
            } catch (e) {
              logger.warn('[AgentAttachment] Convertible document extract failed:', e as Error)
            }
          } else if (isText) {
            try {
              const st = await fileSystem.stat(dest)
              const max = 512 * 1024
              if ((st.size ?? 0) > max) {
                const partial = await fileSystem.readFile(dest).then((t) => t.slice(0, max))
                out.textContent = partial + '\n\n[Content truncated due to size limit]'
              } else {
                out.textContent = await fileSystem.readFile(dest)
              }
              out.isText = true
            } catch {
              // ignore read errors
            }
          } else if (isPdf) {
            const nativePdf = supportsNativePdf(modelId, providerType)
            if (!nativePdf) {
              try {
                const text = await extractPdfText(dest, fileSystem)
                out.textContent = text
                out.isText = true
              } catch (e) {
                logger.warn('[AgentAttachment] PDF text extract failed:', e as Error)
              }
            }
          }
        } catch (e) {
          logger.warn('[AgentAttachment] Import attachment failed:', e as Error)
          if (att.filePath) out.url = att.filePath
        } finally {
          if (cleanupTempUri) {
            await deleteAsync(cleanupTempUri, { idempotent: true }).catch(() => {})
          }
        }
      } else if (att.data && !att.url) {
        const b64 = att.data.replace(/^data:[^;]+;base64,/i, '').trim()
        const origExt = inferPastedImageExt(att, b64)
        const baseName = (att.fileName || att.name || 'pasted').replace(/\.[^.]+$/, '') || 'pasted'
        let tempPasteUri: string | undefined
        let cleanupTempUri: string | undefined

        try {
          let finalExt = origExt
          let compressedUri: string | undefined

          if (cacheDirectory && (await getShouldCompress())) {
            try {
              const tempName = `agent_paste_${Date.now()}_${++agentCompressStageSeq}${origExt}`
              tempPasteUri = `${cacheDirectory.replace(/\/$/, '')}/${tempName}`
              await writeAsStringAsync(tempPasteUri, b64, { encoding: EncodingType.Base64 })
              const fileSize = estimateBase64ByteLength(b64)
              const prepared = await prepareDiaryAttachmentImageForInsert({
                uri: tempPasteUri,
                ext: origExt,
                mimeType: out.mimeType || mimeTypeFromImageExt(origExt),
                width: att.width,
                height: att.height,
                ...(fileSize > 0 ? { fileSize } : {}),
                fileSystem,
                stageSourceToSandbox
              })
              cleanupTempUri = prepared.cleanupTempUri
              if (prepared.compressed) {
                compressedUri = prepared.uri
                finalExt = prepared.ext
              }
            } catch (compressErr) {
              logger.warn(
                '[AgentAttachment] Pasted image compression failed, keeping original:',
                compressErr instanceof Error ? compressErr : undefined
              )
            }
          }

          const newFileName = `${baseName}_${uniqueSuffix}${finalExt}`
          const dest = `${sessionDir}/${newFileName}`
          if (compressedUri) {
            await importUriToPath(compressedUri, dest, fileSystem)
          } else {
            await fileSystem.writeFile(dest, b64, 'base64')
          }
          out.url = dest
          out.filePath = dest
          out.fileName = newFileName
          out.name = newFileName
          out.isImage = true
          out.type = 'image'
          out.mimeType = mimeTypeFromImageExt(finalExt)
        } catch {
          // ignore
        } finally {
          if (cleanupTempUri) {
            await deleteAsync(cleanupTempUri, { idempotent: true }).catch(() => {})
          }
          if (tempPasteUri && tempPasteUri !== cleanupTempUri) {
            await deleteAsync(tempPasteUri, { idempotent: true }).catch(() => {})
          }
        }
      }

      delete out.data
      return out
    })
  )
}
