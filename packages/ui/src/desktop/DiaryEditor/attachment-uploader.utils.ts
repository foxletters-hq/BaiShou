import type { DiaryAttachmentItem } from './attachment-uploader.types'

const SUPPORTED_DIARY_IMAGE_MIMES = new Set([
  'image/png',
  'image/jpeg',
  'image/jpg',
  'image/webp',
  'image/gif',
  'image/bmp',
  'image/x-ms-bmp',
  'image/avif',
  'image/svg+xml'
])

export const SUPPORTED_DIARY_IMAGE_EXT_RE = /\.(png|jpe?g|gif|webp|bmp|avif|svg)$/i

export function isSupportedDiaryImageFile(file: { name?: string; type?: string }): boolean {
  const normalizedMime = (file.type ?? '').trim().toLowerCase().split(';')[0] ?? ''
  if (normalizedMime && normalizedMime !== 'application/octet-stream') {
    return SUPPORTED_DIARY_IMAGE_MIMES.has(normalizedMime)
  }
  return SUPPORTED_DIARY_IMAGE_EXT_RE.test(file.name ?? '')
}

export function partitionDiaryImageFiles<T extends { name?: string; type?: string }>(
  files: Iterable<T>
): { imageFiles: T[]; rejectedCount: number } {
  const imageFiles: T[] = []
  let rejectedCount = 0
  for (const file of files) {
    if (isSupportedDiaryImageFile(file)) {
      imageFiles.push(file)
    } else {
      rejectedCount += 1
    }
  }
  return { imageFiles, rejectedCount }
}

export function getInsertMarkdown(attachment: DiaryAttachmentItem): string {
  if (attachment.isImage) {
    return `![${attachment.fileName}](attachment/${attachment.fileName})`
  }
  return `[📎 ${attachment.fileName}](attachment/${attachment.fileName})`
}

export function fileToBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.readAsDataURL(file)
    reader.onload = () => resolve(reader.result as string)
    reader.onerror = (error) => reject(error)
  })
}

export function mapUploadResultToAttachment(r: {
  fileName: string
  filePath: string
  relativePath: string
}): DiaryAttachmentItem {
  return {
    id: Math.random().toString(36).substring(7),
    fileName: r.fileName,
    filePath: r.filePath,
    relativePath: r.relativePath,
    isImage: SUPPORTED_DIARY_IMAGE_EXT_RE.test(r.fileName),
    isVideo: /\.(mp4|webm|ogg|mov)$/i.test(r.fileName),
    isAudio: /\.(mp3|wav|ogg|aac)$/i.test(r.fileName)
  }
}
