import * as DocumentPicker from 'expo-document-picker'
import * as ImagePicker from 'expo-image-picker'
import {
  classifyPromptAttachmentKind,
  isConvertiblePromptDocument,
  PROMPT_CONVERTIBLE_DOCUMENT_MAX_BYTES,
  type MockChatAttachment
} from '@baishou/shared'

function newAttachmentId(): string {
  return Math.random().toString(36).substring(7)
}

function inferAssetImageExt(asset: ImagePicker.ImagePickerAsset): string {
  const mime = (asset.mimeType || '').toLowerCase()
  if (mime.includes('png')) return 'png'
  if (mime.includes('webp')) return 'webp'
  if (mime.includes('gif')) return 'gif'
  const cleanUri = (asset.uri || '').split('#')[0]!.split('?')[0]!.toLowerCase()
  if (cleanUri.endsWith('.png')) return 'png'
  if (cleanUri.endsWith('.webp')) return 'webp'
  if (cleanUri.endsWith('.gif')) return 'gif'
  return 'jpg'
}

function attachmentFromImageAsset(asset: ImagePicker.ImagePickerAsset): MockChatAttachment {
  const ext = inferAssetImageExt(asset)
  const rawName = asset.fileName?.trim()
  const fileName =
    rawName && /\.[a-z0-9]+$/i.test(rawName)
      ? rawName
      : rawName
        ? `${rawName}.${ext}`
        : `photo_${Date.now()}.${ext}`
  return {
    id: newAttachmentId(),
    fileName,
    filePath: asset.uri,
    isImage: true,
    isPdf: false,
    isText: false,
    fileSize: asset.fileSize
  }
}

function attachmentFromDocumentAsset(
  asset: DocumentPicker.DocumentPickerAsset
): MockChatAttachment | null {
  const fileName = asset.name || `file_${Date.now()}`
  const flags = classifyPromptAttachmentKind(fileName, asset.mimeType)
  const isImage = flags.isImage
  const isPdf = flags.isPdf
  const isConvertible = isConvertiblePromptDocument(fileName, asset.mimeType)
  const isText = flags.isText || isConvertible

  if (flags.isText && asset.size && asset.size > 512 * 1024) {
    return null
  }
  if (isConvertible && asset.size && asset.size > PROMPT_CONVERTIBLE_DOCUMENT_MAX_BYTES) {
    return null
  }

  return {
    id: newAttachmentId(),
    fileName,
    filePath: asset.uri,
    isImage,
    isPdf,
    isText,
    fileSize: asset.size
  }
}

export type PickAttachmentsResult =
  | { ok: true; attachments: MockChatAttachment[] }
  | { ok: false; reason: 'canceled' | 'permission_denied' | 'text_too_large' | 'error' }

export type AttachmentSourceChoice = 'camera' | 'album' | 'files'

export async function pickAttachmentsBySource(
  choice: AttachmentSourceChoice
): Promise<PickAttachmentsResult> {
  if (choice === 'camera') return pickAttachmentsFromCamera()
  if (choice === 'album') return pickAttachmentsFromPhotoLibrary()
  return pickAttachmentsFromFileManager()
}

export async function pickAttachmentsFromCamera(): Promise<PickAttachmentsResult> {
  const perm = await ImagePicker.requestCameraPermissionsAsync()
  if (!perm.granted) {
    return { ok: false, reason: 'permission_denied' }
  }

  const result = await ImagePicker.launchCameraAsync({
    mediaTypes: ['images'],
    quality: 0.92
  })

  if (result.canceled || !result.assets[0]) {
    return { ok: false, reason: 'canceled' }
  }

  return { ok: true, attachments: [attachmentFromImageAsset(result.assets[0])] }
}

export async function pickAttachmentsFromPhotoLibrary(): Promise<PickAttachmentsResult> {
  const perm = await ImagePicker.requestMediaLibraryPermissionsAsync()
  if (!perm.granted) {
    return { ok: false, reason: 'permission_denied' }
  }

  // quality: 1 使 Android expo-image-picker 走 RawImageExporter，避免将透明 .webp/.gif/.png 重编码为黑底 JPEG
  const result = await ImagePicker.launchImageLibraryAsync({
    mediaTypes: ['images'],
    allowsMultipleSelection: true,
    quality: 1
  })

  if (result.canceled || !result.assets.length) {
    return { ok: false, reason: 'canceled' }
  }

  return { ok: true, attachments: result.assets.map(attachmentFromImageAsset) }
}

export async function pickAttachmentsFromFileManager(): Promise<PickAttachmentsResult> {
  const result = await DocumentPicker.getDocumentAsync({
    multiple: true,
    type: '*/*'
  })

  if (result.canceled || !result.assets?.length) {
    return { ok: false, reason: 'canceled' }
  }

  const attachments: MockChatAttachment[] = []
  let textTooLarge = false

  for (const asset of result.assets) {
    const att = attachmentFromDocumentAsset(asset)
    if (!att) {
      textTooLarge = true
      continue
    }
    attachments.push(att)
  }

  if (attachments.length === 0 && textTooLarge) {
    return { ok: false, reason: 'text_too_large' }
  }

  if (attachments.length === 0) {
    return { ok: false, reason: 'canceled' }
  }

  return { ok: true, attachments }
}
