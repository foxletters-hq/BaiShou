import { useImperativeHandle, useRef, useState } from 'react'
import { undo, redo } from '@codemirror/commands'
import { EditorView } from '@codemirror/view'
import { useTranslation } from 'react-i18next'
import { clampPosToDoc } from '../../shared/diary-codemirror/editorContentSync'
import {
  toggleMarkdownMark,
  toggleLinePrefix,
  insertFencedCodeBlock,
  insertMarkdownLink,
  insertTimestampHeading,
  insertHorizontalRule
} from '../../shared/diary-codemirror/extensions/keymap'
import { insertEmptyMarkdownTable } from '../../shared/diary-codemirror/table/desktop/markdownTablesCkant'
import type { DiaryCmMarkdownMark } from '../../shared/diary-codemirror/types'
import { useDialog } from '../Dialog'
import { useToast } from '../Toast/useToast'
import type {
  CodeMirrorEditorHandle,
  CodeMirrorEditorProps,
  TextContextMenuState
} from './codeMirrorEditor.types'
import { useCodeMirrorEditorView } from './useCodeMirrorEditorView'
import { useCodeMirrorImageCallbacks } from './useCodeMirrorImageCallbacks'
import { useCodeMirrorFileTransfer } from './useCodeMirrorFileTransfer'

export function useCodeMirrorEditor(
  props: CodeMirrorEditorProps,
  ref: React.ForwardedRef<CodeMirrorEditorHandle>
) {
  const { t } = useTranslation()
  const toast = useToast()
  const dialog = useDialog()

  const [previewSrc, setPreviewSrc] = useState<string | null>(null)
  const [textContextMenu, setTextContextMenu] = useState<TextContextMenuState | null>(null)
  const latestContentPropRef = useRef(props.content)
  latestContentPropRef.current = props.content

  const { containerRef, viewRef } = useCodeMirrorEditorView(
    props,
    setPreviewSrc,
    setTextContextMenu
  )

  useCodeMirrorImageCallbacks(viewRef, toast, dialog, t)

  const { handleDragOver, handleDrop, handlePaste } = useCodeMirrorFileTransfer(
    viewRef,
    props.onPasteFiles,
    props.onDropFiles
  )

  useImperativeHandle(
    ref,
    () => ({
      insertAtCursor: (text: string) => {
        const view = viewRef.current
        if (!view) return
        const { from } = view.state.selection.main
        view.dispatch({
          changes: { from, insert: text },
          selection: { anchor: from + text.length }
        })
        view.focus()
      },
      insertWrappedText: (prefix: string, suffix = '') => {
        const view = viewRef.current
        if (!view) return
        const { from, to } = view.state.selection.main
        const selected = view.state.sliceDoc(from, to)
        view.dispatch({
          changes: { from, to, insert: prefix + selected + suffix },
          selection: { anchor: from + prefix.length, head: to + prefix.length }
        })
        view.focus()
      },
      toggleLinePrefix: (prefix: string) => {
        const view = viewRef.current
        if (!view) return
        toggleLinePrefix(view, prefix)
        view.focus()
      },
      insertCodeBlock: () => {
        const view = viewRef.current
        if (!view) return
        insertFencedCodeBlock(view)
        view.focus()
      },
      insertTimestamp: () => {
        const view = viewRef.current
        if (!view) return
        insertTimestampHeading(view)
        view.focus()
      },
      insertLink: () => {
        const view = viewRef.current
        if (!view) return
        insertMarkdownLink(view)
        view.focus()
      },
      insertTable: () => {
        const view = viewRef.current
        if (!view) return
        insertEmptyMarkdownTable()(view)
        view.focus()
      },
      insertHorizontalRule: () => {
        const view = viewRef.current
        if (!view) return
        insertHorizontalRule(view)
        view.focus()
      },
      scrollToPos: (pos: number) => {
        const view = viewRef.current
        if (!view) return
        const clamped = clampPosToDoc(pos, view.state.doc.length)
        const line = view.state.doc.lineAt(clamped)
        view.dispatch({
          selection: { anchor: line.to },
          effects: EditorView.scrollIntoView(line.from, { y: 'start', yMargin: 24 })
        })
        view.focus()
      },
      undo: () => {
        const view = viewRef.current
        if (!view) return
        undo(view)
        view.focus()
      },
      redo: () => {
        const view = viewRef.current
        if (!view) return
        redo(view)
        view.focus()
      },
      toggleMarkdownMark: (marker: DiaryCmMarkdownMark) => {
        const view = viewRef.current
        if (!view) return
        toggleMarkdownMark(view, marker)
        view.focus()
      },
      focus: () => {
        viewRef.current?.focus()
      },
      getContent: () => {
        const view = viewRef.current
        return view ? view.state.doc.toString() : latestContentPropRef.current
      }
    }),
    [viewRef]
  )

  return {
    containerRef,
    viewRef,
    previewSrc,
    setPreviewSrc,
    textContextMenu,
    setTextContextMenu,
    handleDragOver,
    handleDrop,
    handlePaste
  }
}
