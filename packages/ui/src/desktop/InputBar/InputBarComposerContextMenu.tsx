import React, { useEffect, useMemo, useState } from 'react'
import type { MockChatAttachment } from '@baishou/shared'
import { ClipboardPaste, Copy, Scissors, SquareDashedMousePointer } from 'lucide-react'
import { AnchoredContextMenu } from '../ContextMenu/AnchoredContextMenu'
import type { ContextMenuItem } from '../ContextMenu/ContextMenu'
import {
  getContextMenuBoundsForAnchor,
  type ContextMenuBounds
} from '../ContextMenu/context-menu-placement.util'
import type { SkillComposerSnapshot } from './InputBarSkillEditor'
import {
  copyComposerSelection,
  cutComposerSelection,
  pasteIntoComposer,
  probeComposerClipboardCanPaste,
  readSelectionStateInComposer,
  selectAllInComposer
} from './input-bar-clipboard.util'

const MENU_ICON_SIZE = 15

export interface ComposerContextMenuState {
  x: number
  y: number
  bounds: ContextMenuBounds
  savedRange: Range | null
  selectedText: string
  hasSelection: boolean
  hasContent: boolean
}

export interface InputBarComposerContextMenuProps {
  menu: ComposerContextMenuState | null
  editorRef: React.RefObject<HTMLDivElement | null>
  disabled?: boolean
  onClose: () => void
  onSnapshot: (snap: SkillComposerSnapshot) => void
  addAttachments?: ((files: File[]) => Promise<void>) | null
  setAttachments?: React.Dispatch<React.SetStateAction<MockChatAttachment[]>>
  t: (key: string, fallback?: string) => string
}

export function buildComposerContextMenuState(
  e: React.MouseEvent<HTMLElement>,
  editorRoot: HTMLElement | null
): ComposerContextMenuState | null {
  if (!editorRoot) return null
  e.preventDefault()
  e.stopPropagation()

  if (document.activeElement !== editorRoot) {
    editorRoot.focus()
  }

  const { range, selectedText, hasSelection, hasContent } = readSelectionStateInComposer(editorRoot)

  return {
    x: e.clientX,
    y: e.clientY,
    bounds: getContextMenuBoundsForAnchor(editorRoot),
    savedRange: range,
    selectedText,
    hasSelection,
    hasContent
  }
}

export const InputBarComposerContextMenu: React.FC<InputBarComposerContextMenuProps> = ({
  menu,
  editorRef,
  disabled = false,
  onClose,
  onSnapshot,
  addAttachments,
  setAttachments,
  t
}) => {
  const [canPaste, setCanPaste] = useState(true)

  useEffect(() => {
    if (!menu) return undefined
    let cancelled = false
    setCanPaste(true)
    void probeComposerClipboardCanPaste().then((available) => {
      if (!cancelled) setCanPaste(available)
    })
    return () => {
      cancelled = true
    }
  }, [menu])

  const items = useMemo((): ContextMenuItem[] => {
    if (!menu) return []
    return [
      {
        icon: <Scissors size={MENU_ICON_SIZE} aria-hidden />,
        label: t('agent.chat.composer_cut', '剪切'),
        disabled: !menu.hasSelection || disabled,
        onClick: () => {
          const root = editorRef.current
          if (!root || disabled || !menu.hasSelection) return
          void cutComposerSelection({
            root,
            savedRange: menu.savedRange,
            selectedText: menu.selectedText,
            onSnapshot
          }).catch((err) => console.error('Failed to cut selection:', err))
        }
      },
      {
        icon: <Copy size={MENU_ICON_SIZE} aria-hidden />,
        label: t('agent.chat.composer_copy', '复制'),
        disabled: !menu.hasSelection,
        onClick: () => {
          if (!menu.hasSelection) return
          void copyComposerSelection(menu.selectedText).catch((err) =>
            console.error('Failed to copy selection:', err)
          )
        }
      },
      {
        icon: <ClipboardPaste size={MENU_ICON_SIZE} aria-hidden />,
        label: t('agent.chat.composer_paste', '粘贴'),
        disabled: !canPaste || disabled,
        onClick: () => {
          const root = editorRef.current
          if (!root || disabled || !canPaste) return
          void pasteIntoComposer({
            root,
            savedRange: menu.savedRange,
            addAttachments,
            setAttachments,
            onSnapshot
          }).catch((err) => console.error('Failed to paste into composer:', err))
        }
      },
      { label: '', divider: true, onClick: () => undefined },
      {
        icon: <SquareDashedMousePointer size={MENU_ICON_SIZE} aria-hidden />,
        label: t('agent.chat.composer_select_all', '全选'),
        disabled: !menu.hasContent,
        onClick: () => {
          const root = editorRef.current
          if (!root || !menu.hasContent) return
          selectAllInComposer(root)
        }
      }
    ]
  }, [addAttachments, canPaste, disabled, editorRef, menu, onSnapshot, setAttachments, t])

  if (!menu) return null

  return (
    <AnchoredContextMenu
      x={menu.x}
      y={menu.y}
      bounds={menu.bounds}
      items={items}
      onClose={onClose}
    />
  )
}
