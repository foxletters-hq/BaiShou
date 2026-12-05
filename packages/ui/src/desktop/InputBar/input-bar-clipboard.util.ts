import type React from 'react'
import type { MockChatAttachment } from '@baishou/shared'
import type { SkillComposerSnapshot } from './InputBarSkillEditor'
import { fileToChatAttachment } from './input-bar-attachment.util'
import { appendPlainWithBreaks } from './input-bar-composer-sync.util'
import {
  getAtTokenBeforeCaret,
  getSlashTokenBeforeCaret,
  isComposerVisuallyEmpty,
  normalizeEmptyComposer,
  sanitizeComposerFormatting,
  serializeSkillComposer
} from './skill-composer.util'

export interface ComposerSelectionState {
  range: Range | null
  selectedText: string
  hasSelection: boolean
  hasContent: boolean
}

function imageExtensionFromMime(mimeType: string): string {
  const subtype = mimeType.split('/')[1]?.toLowerCase() || 'png'
  if (subtype === 'jpeg') return 'jpg'
  if (subtype === 'svg+xml') return 'svg'
  return subtype
}

export function readSelectionStateInComposer(root: HTMLElement | null): ComposerSelectionState {
  if (!root || typeof window === 'undefined') {
    return { range: null, selectedText: '', hasSelection: false, hasContent: false }
  }

  let range: Range | null = null
  let selectedText = ''
  const sel = window.getSelection()
  if (
    sel &&
    sel.rangeCount > 0 &&
    sel.anchorNode &&
    sel.focusNode &&
    root.contains(sel.anchorNode) &&
    root.contains(sel.focusNode)
  ) {
    range = sel.getRangeAt(0).cloneRange()
    selectedText = sel.toString()
  }

  const serialized = serializeSkillComposer(root)
  const hasContent =
    !isComposerVisuallyEmpty(root) ||
    serialized.plainText.length > 0 ||
    serialized.skills.length > 0 ||
    serialized.fileRefs.length > 0

  return {
    range,
    selectedText,
    hasSelection: Boolean(range && !range.collapsed && selectedText.length > 0),
    hasContent
  }
}

export async function probeComposerClipboardCanPaste(): Promise<boolean> {
  if (typeof navigator === 'undefined' || !navigator.clipboard) {
    return true
  }

  try {
    if (typeof navigator.clipboard.read === 'function') {
      const items = await navigator.clipboard.read()
      if (items.some((item) => item.types.some((t) => t.startsWith('image/')))) {
        return true
      }
      if (typeof navigator.clipboard.readText === 'function') {
        const text = await navigator.clipboard.readText()
        return text.length > 0
      }
      return items.some((item) => item.types.length > 0)
    }

    if (typeof navigator.clipboard.readText === 'function') {
      const text = await navigator.clipboard.readText()
      return text.length > 0
    }
  } catch {
    // 权限受限或系统剪贴板包含特殊文件格式时，保持可点击避免误禁用
    return true
  }

  return true
}

export async function readComposerClipboardPayload(): Promise<{
  imageFiles: File[]
  plainText: string
}> {
  const imageFiles: File[] = []
  if (typeof navigator === 'undefined' || !navigator.clipboard) {
    return { imageFiles, plainText: '' }
  }

  if (typeof navigator.clipboard.read === 'function') {
    try {
      const items = await navigator.clipboard.read()
      for (const item of items) {
        const imageType = item.types.find((type) => type.startsWith('image/'))
        if (!imageType) continue
        const blob = await item.getType(imageType)
        const ext = imageExtensionFromMime(imageType)
        imageFiles.push(new File([blob], `pasted_${Date.now()}.${ext}`, { type: imageType }))
      }
      if (imageFiles.length > 0) {
        return { imageFiles, plainText: '' }
      }
    } catch {
      // 回退至 readText
    }
  }

  if (typeof navigator.clipboard.readText === 'function') {
    try {
      const plainText = await navigator.clipboard.readText()
      return { imageFiles: [], plainText: plainText || '' }
    } catch {
      return { imageFiles: [], plainText: '' }
    }
  }

  return { imageFiles: [], plainText: '' }
}

export function emitComposerDomChange(
  root: HTMLElement,
  onSnapshot: (snap: SkillComposerSnapshot) => void
): void {
  sanitizeComposerFormatting(root)
  normalizeEmptyComposer(root)
  const serialized = serializeSkillComposer(root)
  onSnapshot({
    ...serialized,
    slashToken: getSlashTokenBeforeCaret(root),
    mentionToken: getAtTokenBeforeCaret(root),
    html: root.innerHTML
  })
}

function resolveActiveComposerRange(root: HTMLElement, savedRange: Range | null): Range {
  if (
    savedRange &&
    root.contains(savedRange.startContainer) &&
    root.contains(savedRange.endContainer)
  ) {
    return savedRange.cloneRange()
  }
  const endRange = document.createRange()
  endRange.selectNodeContents(root)
  endRange.collapse(false)
  return endRange
}

export async function copyComposerSelection(selectedText: string): Promise<void> {
  if (!selectedText) return
  if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
    await navigator.clipboard.writeText(selectedText)
    return
  }
  document.execCommand?.('copy')
}

export async function cutComposerSelection(params: {
  root: HTMLElement
  savedRange: Range | null
  selectedText: string
  onSnapshot: (snap: SkillComposerSnapshot) => void
}): Promise<void> {
  const { root, savedRange, selectedText, onSnapshot } = params
  if (!selectedText || !savedRange) return
  await copyComposerSelection(selectedText)

  root.focus()
  const activeRange = resolveActiveComposerRange(root, savedRange)
  activeRange.deleteContents()
  activeRange.collapse(true)
  const sel = window.getSelection()
  if (sel) {
    sel.removeAllRanges()
    sel.addRange(activeRange)
  }
  emitComposerDomChange(root, onSnapshot)
}

export function insertPlainTextIntoComposer(
  root: HTMLElement,
  plainText: string,
  savedRange?: Range | null
): void {
  if (!plainText) return
  const activeRange = resolveActiveComposerRange(root, savedRange ?? null)
  const sel = window.getSelection()
  if (!activeRange.collapsed) {
    activeRange.deleteContents()
  }
  const holder = document.createElement('div')
  appendPlainWithBreaks(holder, plainText)
  const frag = document.createDocumentFragment()
  let lastInserted: ChildNode | null = null
  while (holder.firstChild) {
    lastInserted = holder.firstChild
    frag.appendChild(lastInserted)
  }
  activeRange.insertNode(frag)
  if (lastInserted && lastInserted.parentNode) {
    const caretRange = document.createRange()
    caretRange.setStartAfter(lastInserted)
    caretRange.collapse(true)
    if (sel) {
      sel.removeAllRanges()
      sel.addRange(caretRange)
    }
  }
}

export async function pasteIntoComposer(params: {
  root: HTMLElement
  savedRange: Range | null
  addAttachments?: ((files: File[]) => Promise<void>) | null
  setAttachments?: React.Dispatch<React.SetStateAction<MockChatAttachment[]>>
  onSnapshot: (snap: SkillComposerSnapshot) => void
}): Promise<void> {
  const { root, savedRange, addAttachments, setAttachments, onSnapshot } = params
  const { imageFiles, plainText } = await readComposerClipboardPayload()

  if (imageFiles.length > 0) {
    if (typeof addAttachments === 'function') {
      await addAttachments(imageFiles)
    } else if (typeof setAttachments === 'function') {
      const converted = await Promise.all(imageFiles.map(fileToChatAttachment))
      if (converted.length > 0) {
        setAttachments((prev) => [...prev, ...converted])
      }
    }
    root.focus()
    return
  }

  root.focus()
  const activeRange = resolveActiveComposerRange(root, savedRange)
  const sel = window.getSelection()

  if (plainText) {
    insertPlainTextIntoComposer(root, plainText, savedRange)
    emitComposerDomChange(root, onSnapshot)
    return
  }

  if (sel) {
    sel.removeAllRanges()
    sel.addRange(activeRange)
  }
  document.execCommand?.('paste')
}

export function selectAllInComposer(root: HTMLElement): void {
  root.focus()
  const range = document.createRange()
  range.selectNodeContents(root)
  const sel = window.getSelection()
  if (sel) {
    sel.removeAllRanges()
    sel.addRange(range)
  }
}
