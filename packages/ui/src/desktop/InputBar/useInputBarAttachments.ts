import { useCallback, useRef } from 'react'
import type { MockChatAttachment, PromptFileRef } from '@baishou/shared'
import { isSafeWorkspaceRelativePath } from '@baishou/shared'
import { useTranslation } from 'react-i18next'
import { useToast } from '../Toast/useToast'
import {
  collectClipboardImageFiles,
  fileToChatAttachment,
  shouldRejectOversizedTextAttachment,
  type InputBarAttachment
} from './input-bar-attachment.util'
import { insertPlainTextIntoComposer } from './input-bar-clipboard.util'
import { ingestDroppedAttachments, type InputBarAttachmentIntake } from './input-bar-drop.util'

function filterValidAttachments(
  attachments: InputBarAttachment[],
  onReject: (message: string) => void
): InputBarAttachment[] {
  return attachments.filter((att) => {
    if (shouldRejectOversizedTextAttachment(att)) {
      onReject('input.file_too_large')
      return false
    }
    return true
  })
}

export function asWorkspaceTextRef(att: InputBarAttachment): PromptFileRef | null {
  const relativePath = att.relativePath?.trim().replace(/\\/g, '/')
  if (!relativePath || !isSafeWorkspaceRelativePath(relativePath)) return null
  if (att.isDirectory) {
    return {
      relativePath,
      origin: att.origin ?? 'explorer-drop',
      isDirectory: true
    }
  }
  if (!att.isText || att.isImage || att.isPdf) return null
  return {
    relativePath,
    selection: att.selection,
    comment: att.comment,
    origin: att.origin ?? 'explorer-drop'
  }
}

function splitPromotedAttachments(
  attachments: InputBarAttachment[],
  promote: boolean
): { kept: InputBarAttachment[]; promoted: PromptFileRef[] } {
  if (!promote) return { kept: attachments, promoted: [] }
  const kept: InputBarAttachment[] = []
  const promoted: PromptFileRef[] = []
  for (const att of attachments) {
    const ref = asWorkspaceTextRef(att)
    if (ref) promoted.push(ref)
    else kept.push(att)
  }
  return { kept, promoted }
}

export function useInputBarAttachments(
  setAttachments: React.Dispatch<React.SetStateAction<MockChatAttachment[]>>,
  options?: {
    attachmentIntake?: InputBarAttachmentIntake
    promoteWorkspaceTextRefs?: boolean
    onPromotedFileRefs?: (refs: PromptFileRef[]) => void
  }
) {
  const { t } = useTranslation()
  const toast = useToast()
  const fileInputRef = useRef<HTMLInputElement>(null)

  const rejectOversizedText = useCallback(
    (key: string) => {
      toast.showError(t(key, '文件大小超过限制 (最大 512KB)'))
    },
    [t, toast]
  )

  const commitAttachments = useCallback(
    (attachments: InputBarAttachment[]) => {
      const { kept, promoted } = splitPromotedAttachments(
        attachments,
        Boolean(options?.promoteWorkspaceTextRefs)
      )
      if (kept.length) setAttachments((prev) => [...prev, ...kept])
      if (promoted.length) options?.onPromotedFileRefs?.(promoted)
    },
    // options 由调用方内联创建，按字段列依赖
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [options?.onPromotedFileRefs, options?.promoteWorkspaceTextRefs, setAttachments]
  )

  const addAttachments = useCallback(
    async (files: File[]) => {
      if (!files.length) return
      try {
        const newAtts = await Promise.all(files.map(fileToChatAttachment))
        const valid = filterValidAttachments(newAtts, rejectOversizedText)
        if (valid.length) commitAttachments(valid)
      } catch (e) {
        console.error('Failed to add attachments:', e)
      }
    },
    [commitAttachments, rejectOversizedText]
  )

  const handlePickFiles = async () => {
    const api =
      typeof window !== 'undefined'
        ? (window as Window & { api?: { pickFiles?: () => Promise<MockChatAttachment[]> } }).api
        : undefined
    if (api?.pickFiles) {
      try {
        const newAtts = await api.pickFiles()
        if (newAtts?.length) {
          const valid = filterValidAttachments(newAtts as InputBarAttachment[], rejectOversizedText)
          if (valid.length) commitAttachments(valid)
        }
      } catch (e) {
        console.error('Failed to pick file via IPC:', e)
      }
      return
    }
    fileInputRef.current?.click()
  }

  const handleNativeWebFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    if (!e.target.files?.length) return
    await addAttachments(Array.from(e.target.files))
    e.target.value = ''
  }

  const handleAttachmentDrop = useCallback(
    async (dataTransfer: DataTransfer) => {
      try {
        const newAtts = await ingestDroppedAttachments({
          dataTransfer,
          intake: options?.attachmentIntake ?? 'companion'
        })
        const valid = filterValidAttachments(newAtts, rejectOversizedText)
        if (valid.length) commitAttachments(valid)
      } catch (e) {
        console.error('Failed to add dropped attachments:', e)
      }
    },
    [commitAttachments, options?.attachmentIntake, rejectOversizedText]
  )

  const handlePaste = useCallback(
    async (e: React.ClipboardEvent) => {
      try {
        const clipboardData = e.clipboardData
        if (!clipboardData) return
        const imageFiles = collectClipboardImageFiles(clipboardData)
        if (imageFiles.length > 0) {
          e.preventDefault()
          await addAttachments(imageFiles)
          return
        }

        // contenteditable 默认粘贴 HTML，会带入底色/字号；统一为纯文本
        e.preventDefault()
        const text = clipboardData.getData('text/plain')
        if (!text) return

        const insertedByExec =
          typeof document !== 'undefined' &&
          typeof document.execCommand === 'function' &&
          document.execCommand('insertText', false, text)

        if (!insertedByExec && e.currentTarget instanceof HTMLElement) {
          insertPlainTextIntoComposer(e.currentTarget, text)
          e.currentTarget.dispatchEvent(new Event('input', { bubbles: true }))
        }
      } catch (err) {
        console.error('Failed to handle paste in composer:', err)
      }
    },
    [addAttachments]
  )

  return {
    fileInputRef,
    addAttachments,
    handlePickFiles,
    handleNativeWebFileChange,
    handlePaste,
    handleAttachmentDrop
  }
}
