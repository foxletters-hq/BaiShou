import type { DiaryCmMarkdownMark } from '../../shared/diary-codemirror/types'
import type { EditorContextMenuOpenPayload } from '../../shared/editor-menus'

export interface CodeMirrorEditorHandle {
  insertAtCursor: (text: string) => void
  insertWrappedText: (prefix: string, suffix?: string) => void
  toggleLinePrefix: (prefix: string) => void
  insertCodeBlock: () => void
  insertTimestamp: () => void
  insertLink: () => void
  insertTable: () => void
  insertHorizontalRule: () => void
  scrollToPos: (pos: number) => void
  undo: () => void
  redo: () => void
  toggleMarkdownMark: (marker: DiaryCmMarkdownMark) => void
  focus: () => void
  getContent: () => string
}

export interface CodeMirrorEditorProps {
  content: string
  onChange: (value: string) => void
  onSelectionCountChange?: (selectedCharCount: number) => void
  onActiveLineChange?: (lineNumber: number) => void
  placeholder?: string
  basePath?: string
  /** 同步或磁盘附件到达后递增，通知编辑器原地重试失败/未加载的本地图片 */
  imageRefreshRevision?: number
  onPasteFiles?: (files: File[]) => Promise<string[]>
  onDropFiles?: (files: File[]) => Promise<string[]>
}

export type TextContextMenuState = EditorContextMenuOpenPayload
