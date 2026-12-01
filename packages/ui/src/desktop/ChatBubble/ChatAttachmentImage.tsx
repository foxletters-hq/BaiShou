import React, { useEffect, useMemo, useState } from 'react'
import { resolveAttachmentAbsolutePath } from '@baishou/shared'
import { ImagePreview } from '../DiaryEditor/ImagePreview'
import { resolveChatAttachmentSrc } from './chat-bubble.utils'
import {
  getChatAttachmentFullImage,
  getChatAttachmentThumbnail,
  resolveHiDpiChatThumbSize
} from './chat-attachment-thumbnail.util'
import styles from './ChatBubble.module.css'
import userAttStyles from './ChatBubbleUserAttachments.module.css'

export type ChatAttachmentDisplay = 'thumb' | 'sticker' | 'userCardSingle' | 'userCardGrid'

export const USER_SINGLE_IMAGE_MAX_WIDTH = 220
export const USER_SINGLE_IMAGE_MAX_HEIGHT = 168

export function computeUserSingleImageDimensions(
  naturalWidth: number,
  naturalHeight: number
): { width: number; height: number } | null {
  if (
    !Number.isFinite(naturalWidth) ||
    !Number.isFinite(naturalHeight) ||
    naturalWidth <= 0 ||
    naturalHeight <= 0
  ) {
    return null
  }
  const scale = Math.min(
    1,
    USER_SINGLE_IMAGE_MAX_WIDTH / naturalWidth,
    USER_SINGLE_IMAGE_MAX_HEIGHT / naturalHeight
  )
  return {
    width: Math.max(1, Math.round(naturalWidth * scale)),
    height: Math.max(1, Math.round(naturalHeight * scale))
  }
}

function resolveCopySource(filePath: string): string | undefined {
  if (!filePath) return undefined
  if (filePath.startsWith('blob:') || filePath.startsWith('data:')) return undefined
  if (filePath.startsWith('local://')) {
    return resolveAttachmentAbsolutePath(filePath) || undefined
  }
  if (/^[a-zA-Z]:[\\/]/.test(filePath) || filePath.startsWith('/')) {
    return filePath
  }
  const viaChat = resolveChatAttachmentSrc(filePath)
  if (viaChat.startsWith('local://')) {
    return resolveAttachmentAbsolutePath(viaChat) || undefined
  }
  return viaChat || undefined
}

interface ChatAttachmentImageProps {
  filePath: string
  fileName: string
  display?: ChatAttachmentDisplay
}

export const ChatAttachmentImage: React.FC<ChatAttachmentImageProps> = ({
  filePath,
  fileName,
  display = 'thumb'
}) => {
  const [imgSrc, setImgSrc] = useState<string | null>(null)
  const [singleDims, setSingleDims] = useState<{ width: number; height: number } | null>(null)
  const [previewOpen, setPreviewOpen] = useState(false)
  const [previewSrc, setPreviewSrc] = useState('')
  const [loadingPreview, setLoadingPreview] = useState(false)
  const [stickerFallbackUsed, setStickerFallbackUsed] = useState(false)
  const isSticker = display === 'sticker'
  const isUserSingle = display === 'userCardSingle'
  const isUserGrid = display === 'userCardGrid'
  const isUserCard = isUserSingle || isUserGrid

  const copySource = useMemo(() => resolveCopySource(filePath), [filePath])

  useEffect(() => {
    let cancelled = false
    setImgSrc(null)
    setSingleDims(null)
    setStickerFallbackUsed(false)

    if (isSticker) {
      const localSrc = resolveChatAttachmentSrc(filePath)
      if (localSrc) {
        setImgSrc(localSrc)
      }
      return undefined
    }

    const targetCssEdge = isUserSingle ? 240 : isUserGrid ? 160 : 220
    const thumbMaxSize = resolveHiDpiChatThumbSize(targetCssEdge)

    void getChatAttachmentThumbnail(filePath, thumbMaxSize).then((thumb) => {
      if (!cancelled) {
        setImgSrc(thumb ?? resolveChatAttachmentSrc(filePath))
      }
    })

    return () => {
      cancelled = true
    }
  }, [filePath, isSticker, isUserGrid, isUserSingle])

  const handleImageError = () => {
    if (!isSticker || stickerFallbackUsed) return
    setStickerFallbackUsed(true)
    void getChatAttachmentFullImage(filePath).then((full) => {
      if (full) setImgSrc(full)
    })
  }

  const handleImageLoad = (e: React.SyntheticEvent<HTMLImageElement>) => {
    if (!isUserSingle) return
    const dims = computeUserSingleImageDimensions(
      e.currentTarget.naturalWidth,
      e.currentTarget.naturalHeight
    )
    if (dims) {
      setSingleDims(dims)
    }
  }

  const handleOpenPreview = async () => {
    if (loadingPreview) return
    setLoadingPreview(true)
    try {
      const full = await getChatAttachmentFullImage(filePath)
      setPreviewSrc(full ?? resolveChatAttachmentSrc(filePath))
      setPreviewOpen(true)
    } finally {
      setLoadingPreview(false)
    }
  }

  const imgClassName = isSticker
    ? styles.attStickerImage
    : isUserSingle
      ? userAttStyles.attUserSingleImage
      : isUserGrid
        ? userAttStyles.attUserGridImage
        : styles.attImage

  const placeholderClassName = isSticker
    ? styles.attStickerPlaceholder
    : isUserSingle
      ? userAttStyles.attUserSinglePlaceholder
      : isUserGrid
        ? userAttStyles.attUserGridPlaceholder
        : styles.attImagePlaceholder

  const singleInlineStyle =
    isUserSingle && singleDims
      ? { width: `${singleDims.width}px`, height: `${singleDims.height}px` }
      : undefined

  return (
    <>
      <button
        type="button"
        className={
          isUserCard
            ? `${styles.attImageButton} ${userAttStyles.attUserCardButton}`
            : styles.attImageButton
        }
        onClick={() => void handleOpenPreview()}
        aria-label={fileName}
      >
        {imgSrc ? (
          <img
            src={imgSrc}
            alt={fileName}
            className={imgClassName}
            style={singleInlineStyle}
            draggable={false}
            onLoad={handleImageLoad}
            onError={handleImageError}
          />
        ) : (
          <div className={placeholderClassName} aria-hidden />
        )}
      </button>
      {previewOpen && (
        <div onClick={(e) => e.stopPropagation()} onContextMenu={(e) => e.stopPropagation()}>
          <ImagePreview
            src={previewSrc}
            copySource={copySource}
            alt={fileName}
            isOpen
            onClose={() => setPreviewOpen(false)}
          />
        </div>
      )}
    </>
  )
}
