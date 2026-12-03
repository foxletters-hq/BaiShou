import type { DiaryCmPastedImageItem } from '@baishou/ui/shared/diary-codemirror/types'

import { postToNative } from './diary-editor-platform'

const SUPPORTED_IMAGE_EXT_RE = /\.(png|jpe?g|webp|gif|bmp|avif|heic|heif|svg)$/i

const MIME_BY_EXT: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  webp: 'image/webp',
  gif: 'image/gif',
  bmp: 'image/bmp',
  avif: 'image/avif',
  heic: 'image/heic',
  heif: 'image/heif',
  svg: 'image/svg+xml'
}

export function isPasteImageFile(file: Pick<File, 'name' | 'type'>): boolean {
  const mime = (file.type || '').trim().toLowerCase()
  if (mime.startsWith('image/')) return true
  if (mime && !mime.startsWith('application/octet-stream')) return false
  return SUPPORTED_IMAGE_EXT_RE.test(file.name || '')
}

function inferImageMimeType(file: Pick<File, 'name' | 'type'>): string {
  const mime = (file.type || '').trim().toLowerCase()
  if (mime.startsWith('image/')) return mime
  const ext = (file.name || '').split('.').pop()?.toLowerCase() ?? ''
  return MIME_BY_EXT[ext] ?? 'image/png'
}

function readBlobAsBase64(blob: Blob): Promise<string | null> {
  return new Promise((resolve) => {
    const reader = new FileReader()
    reader.onload = () => {
      const result = typeof reader.result === 'string' ? reader.result : ''
      const commaIdx = result.indexOf(',')
      resolve(commaIdx >= 0 ? result.slice(commaIdx + 1) : null)
    }
    reader.onerror = () => resolve(null)
    reader.readAsDataURL(blob)
  })
}

let activePasteContainer: HTMLElement | null = null
let activePasteHandler: ((event: ClipboardEvent) => void) | null = null

export function extractClipboardFiles(clipboardData: DataTransfer | null): {
  imageFiles: File[]
  hasUnsupportedFile: boolean
} {
  if (!clipboardData) {
    return { imageFiles: [], hasUnsupportedFile: false }
  }

  const collected: File[] = []
  if (clipboardData.items && clipboardData.items.length > 0) {
    for (let i = 0; i < clipboardData.items.length; i += 1) {
      const item = clipboardData.items[i]
      if (item && item.kind === 'file') {
        const file = item.getAsFile()
        if (file) collected.push(file)
      }
    }
  } else if (clipboardData.files && clipboardData.files.length > 0) {
    for (let i = 0; i < clipboardData.files.length; i += 1) {
      const file = clipboardData.files[i]
      if (file) collected.push(file)
    }
  }

  const imageFiles: File[] = []
  let hasUnsupportedFile = false
  for (const file of collected) {
    if (isPasteImageFile(file)) {
      imageFiles.push(file)
    } else {
      hasUnsupportedFile = true
    }
  }

  return { imageFiles, hasUnsupportedFile }
}

export function installClipboardPasteRelay(container: HTMLElement): void {
  if (activePasteContainer && activePasteHandler) {
    activePasteContainer.removeEventListener('paste', activePasteHandler, true)
  }

  const handlePaste = (event: ClipboardEvent) => {
    const { imageFiles, hasUnsupportedFile } = extractClipboardFiles(event.clipboardData)
    if (imageFiles.length === 0 && !hasUnsupportedFile) {
      return
    }

    event.preventDefault()
    event.stopPropagation()

    if (hasUnsupportedFile) {
      postToNative({ type: 'pasteUnsupportedFile' })
    }
    if (imageFiles.length === 0) {
      return
    }

    void (async () => {
      const items: DiaryCmPastedImageItem[] = []
      for (const file of imageFiles) {
        const dataBase64 = await readBlobAsBase64(file)
        if (!dataBase64) continue
        items.push({
          dataBase64,
          mimeType: inferImageMimeType(file),
          ...(file.name ? { fileName: file.name } : {})
        })
      }
      if (items.length > 0) {
        postToNative({ type: 'pasteImages', payload: { images: items } })
      }
    })()
  }

  container.addEventListener('paste', handlePaste, true)
  activePasteContainer = container
  activePasteHandler = handlePaste
}
