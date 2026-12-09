import React, { useState } from 'react'
import { formatFileMentionLabel, resolveAttachmentAbsolutePath } from '@baishou/shared'
import { useTranslation } from 'react-i18next'
import { X } from 'lucide-react'
import { ImagePreview } from '../DiaryEditor/ImagePreview'
import { getChatAttachmentFullImage } from '../ChatBubble/chat-attachment-thumbnail.util'
import { getFileTypeIcon } from '../shared/FileTypeIcon'
import type { InputBarAttachment } from './input-bar-attachment.util'
import styles from './InputBarAttachmentStrip.module.css'

export type PendingAttachmentItem = InputBarAttachment & {
  previewUrl?: string
  preview?: string
  thumbnailPath?: string
}

export interface InputBarAttachmentStripProps {
  attachments: PendingAttachmentItem[]
  onRemove: (id: string) => void
}

interface PendingImagePreviewState {
  id: string
  src: string
  copySource?: string
  fileName: string
}

const IMAGE_EXT_RE = /\.(png|jpe?g|gif|webp|bmp|svg|avif|ico|heic|heif)(\?|#|$)/i

export function isPendingImageAttachment(att: PendingAttachmentItem): boolean {
  if (att.isImage) return true
  if (att.mimeType?.toLowerCase().startsWith('image/')) return true
  if (att.data?.startsWith('data:image/')) return true
  if (att.previewUrl || att.preview) return true
  const candidate = `${att.fileName || ''} ${att.filePath || ''}`
  return IMAGE_EXT_RE.test(candidate)
}

function toSafeLocalProtocolUrl(rawPath: string): string {
  const normalized = rawPath.replace(/\\/g, '/')
  const encoded = normalized
    .split('/')
    .map((seg, idx) => (idx === 0 && /^[a-zA-Z]:$/.test(seg) ? seg : encodeURIComponent(seg)))
    .join('/')
  return `local:///${encoded}`
}

export function resolvePendingThumbSrc(att: PendingAttachmentItem): string {
  const inlinePreview = att.previewUrl || att.preview || ''
  if (inlinePreview) return inlinePreview
  const filePath = att.filePath || att.thumbnailPath || ''
  if (
    filePath.startsWith('blob:') ||
    filePath.startsWith('local://') ||
    filePath.startsWith('data:') ||
    filePath.startsWith('http://') ||
    filePath.startsWith('https://')
  ) {
    return filePath
  }
  if (filePath) {
    return toSafeLocalProtocolUrl(filePath)
  }
  return att.data || ''
}

function resolvePendingCopySource(att: PendingAttachmentItem): string | undefined {
  const filePath = att.filePath || ''
  if (!filePath || filePath.startsWith('blob:') || filePath.startsWith('data:')) {
    return undefined
  }
  if (filePath.startsWith('local://')) {
    return resolveAttachmentAbsolutePath(filePath) || undefined
  }
  return filePath
}

export function InputBarAttachmentStrip({ attachments, onRemove }: InputBarAttachmentStripProps) {
  const { t } = useTranslation()
  const [previewState, setPreviewState] = useState<PendingImagePreviewState | null>(null)
  const [brokenBlobIds, setBrokenBlobIds] = useState<Record<string, boolean>>({})

  if (attachments.length === 0) return null

  const handleOpenImagePreview = (att: PendingAttachmentItem) => {
    const useDataFallback = Boolean(brokenBlobIds[att.id] && att.data)
    const immediateSrc = useDataFallback ? att.data! : resolvePendingThumbSrc(att) || att.data || ''
    if (!immediateSrc) return

    const copySource = resolvePendingCopySource(att)
    setPreviewState({
      id: att.id,
      src: immediateSrc,
      copySource,
      fileName: att.fileName
    })

    const rawPath = att.filePath || ''
    if (
      rawPath &&
      !rawPath.startsWith('blob:') &&
      !rawPath.startsWith('data:') &&
      !rawPath.startsWith('http://') &&
      !rawPath.startsWith('https://')
    ) {
      void getChatAttachmentFullImage(rawPath)
        .then((fullSrc) => {
          if (!fullSrc) return
          setPreviewState((prev) => (prev && prev.id === att.id ? { ...prev, src: fullSrc } : prev))
        })
        .catch(() => undefined)
    }
  }

  return (
    <>
      <div className={styles.attachmentList} data-composer-attachment-strip>
        {attachments.map((att) => {
          const isImage = isPendingImageAttachment(att)
          const thumbSrc =
            brokenBlobIds[att.id] && att.data ? att.data : resolvePendingThumbSrc(att)
          const previewLabel = t('agent.chat.preview_attachment', {
            name: att.fileName,
            defaultValue: `预览图片：${att.fileName}`
          })
          const removeLabel = t('agent.chat.remove_attachment', '移除附件')

          return (
            <div
              key={att.id}
              className={`${styles.attachmentChip} ${isImage ? styles.attachmentChipImage : styles.attachmentChipFile}`}
            >
              {isImage ? (
                <button
                  type="button"
                  className={styles.attPreviewBtn}
                  onMouseDown={(e) => e.stopPropagation()}
                  onClick={(e) => {
                    e.stopPropagation()
                    handleOpenImagePreview(att)
                  }}
                  aria-label={previewLabel}
                  title={previewLabel}
                >
                  <img
                    src={thumbSrc}
                    className={styles.attPreviewImg}
                    alt={att.fileName}
                    draggable={false}
                    onError={() => {
                      if (att.data && !brokenBlobIds[att.id]) {
                        setBrokenBlobIds((prev) => ({ ...prev, [att.id]: true }))
                      }
                    }}
                  />
                </button>
              ) : (
                <div className={styles.attFileBox}>
                  <span className={styles.attFileIcon}>{getFileTypeIcon(att.fileName, 16)}</span>
                  <div className={styles.attFileMeta}>
                    <span className={styles.attFileName}>
                      {att.relativePath
                        ? formatFileMentionLabel({
                            relativePath: att.relativePath,
                            selection: att.selection
                          }).replace(/^@/, '')
                        : att.fileName}
                    </span>
                    <span className={styles.attFileSize}>
                      {att.comment?.trim()
                        ? att.comment
                        : att.fileSize
                          ? att.fileSize < 1024 * 1024
                            ? `${(att.fileSize / 1024).toFixed(1)} KB`
                            : `${(att.fileSize / 1024 / 1024).toFixed(1)} MB`
                          : att.relativePath || ''}
                    </span>
                  </div>
                </div>
              )}
              <button
                type="button"
                className={styles.attRemoveBtn}
                aria-label={removeLabel}
                title={removeLabel}
                onMouseDown={(e) => e.stopPropagation()}
                onClick={(e) => {
                  e.stopPropagation()
                  onRemove(att.id)
                }}
              >
                <X size={11} strokeWidth={2.8} />
              </button>
            </div>
          )
        })}
      </div>

      {previewState && (
        <div
          onMouseDown={(e) => e.stopPropagation()}
          onClick={(e) => e.stopPropagation()}
          onContextMenu={(e) => e.stopPropagation()}
        >
          <ImagePreview
            src={previewState.src}
            copySource={previewState.copySource}
            alt={previewState.fileName}
            downloadFileName={previewState.fileName}
            isOpen
            onClose={() => setPreviewState(null)}
          />
        </div>
      )}
    </>
  )
}
