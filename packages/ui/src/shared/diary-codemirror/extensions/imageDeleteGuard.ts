import {
  EditorSelection,
  Prec,
  type EditorState,
  type Extension,
  type Line,
  type Text
} from '@codemirror/state'
import { Decoration, EditorView, keymap } from '@codemirror/view'
import type { DiaryCmPlatform } from '../types'
import { scanImageRangesOnLine, type ImageRange } from './buildImages'
import { armedImageDeleteField, setArmedImageDelete } from './imageDeleteState'
import { isStandaloneImageLineText } from './imageTouchCaretPolicy'

export {
  armedImageDeleteField,
  setArmedImageDelete,
  type ArmedImageRange
} from './imageDeleteState'

export interface ImageDeleteTarget {
  /** 图片 Markdown 区间 */
  from: number
  to: number
  /** 二次确认删除时实际移除的文档区间（独立图片行含行尾换行，行内图片仅移除自身） */
  deleteFrom: number
  deleteTo: number
  standalone: boolean
}

function buildImageDeleteTarget(doc: Text, line: Line, img: ImageRange): ImageDeleteTarget {
  const standalone = isStandaloneImageLineText(line.text)
  if (standalone) {
    const deleteFrom = line.from
    const deleteTo = line.to < doc.length ? line.to + 1 : line.to
    return {
      from: img.from,
      to: img.to,
      deleteFrom,
      deleteTo,
      standalone: true
    }
  }
  return {
    from: img.from,
    to: img.to,
    deleteFrom: img.from,
    deleteTo: img.to,
    standalone: false
  }
}

/** 查找光标按 Backspace 时会触及的前方图片（同行紧邻图后，或独立图片行正下方下一行行首） */
export function findImageTargetForBackspace(state: EditorState): ImageDeleteTarget | null {
  const sel = state.selection.main
  if (!sel.empty) return null
  const pos = sel.head
  if (pos <= 0) return null

  const doc = state.doc
  const line = doc.lineAt(pos)
  const lineImages = scanImageRangesOnLine(state, line)

  if (lineImages.length > 0) {
    const standalone = isStandaloneImageLineText(line.text)
    for (let i = lineImages.length - 1; i >= 0; i -= 1) {
      const img = lineImages[i]!
      if (pos === img.to || (pos > img.from && pos <= img.to)) {
        return buildImageDeleteTarget(doc, line, img)
      }
      if (
        standalone &&
        pos > img.to &&
        line.text.slice(img.to - line.from, pos - line.from).trim() === ''
      ) {
        return buildImageDeleteTarget(doc, line, img)
      }
    }
  }

  if (pos === line.from && line.number > 1) {
    const prevLine = doc.line(line.number - 1)
    if (isStandaloneImageLineText(prevLine.text)) {
      const prevImages = scanImageRangesOnLine(state, prevLine)
      const img = prevImages[prevImages.length - 1]
      if (img) {
        return buildImageDeleteTarget(doc, prevLine, img)
      }
    }
  }

  return null
}

/** 查找光标按前向 Delete 时会触及的后方图片（同行紧邻图前，或非空行行尾紧贴下一行独立图片） */
export function findImageTargetForForwardDelete(state: EditorState): ImageDeleteTarget | null {
  const sel = state.selection.main
  if (!sel.empty) return null
  const pos = sel.head
  const doc = state.doc
  if (pos >= doc.length) return null

  const line = doc.lineAt(pos)
  const lineImages = scanImageRangesOnLine(state, line)

  if (lineImages.length > 0) {
    const standalone = isStandaloneImageLineText(line.text)
    for (const img of lineImages) {
      if (pos === img.from || (pos >= img.from && pos < img.to)) {
        return buildImageDeleteTarget(doc, line, img)
      }
      if (
        standalone &&
        pos < img.from &&
        line.text.slice(pos - line.from, img.from - line.from).trim() === ''
      ) {
        return buildImageDeleteTarget(doc, line, img)
      }
    }
  }

  if (pos === line.to && line.text.length > 0 && line.number < doc.lines) {
    const nextLine = doc.line(line.number + 1)
    if (isStandaloneImageLineText(nextLine.text)) {
      const nextImages = scanImageRangesOnLine(state, nextLine)
      const img = nextImages[0]
      if (img) {
        return buildImageDeleteTarget(doc, nextLine, img)
      }
    }
  }

  return null
}

function isEditable(view: EditorView): boolean {
  return !view.state.readOnly && view.state.facet(EditorView.editable)
}

function executeTwoStepImageDelete(
  view: EditorView,
  target: ImageDeleteTarget,
  userEvent: 'delete.backward' | 'delete.forward',
  isTouch: boolean
): boolean {
  const armed = view.state.field(armedImageDeleteField, false)
  if (armed && armed.from === target.from && armed.to === target.to) {
    view.dispatch({
      changes: { from: target.deleteFrom, to: target.deleteTo, insert: '' },
      selection: EditorSelection.cursor(target.deleteFrom),
      effects: setArmedImageDelete.of(null),
      userEvent,
      scrollIntoView: !isTouch
    })
    return true
  }

  view.dispatch({
    effects: setArmedImageDelete.of({ from: target.from, to: target.to }),
    scrollIntoView: false
  })
  return true
}

export function handleImageBackspace(view: EditorView, isTouch = false): boolean {
  if (!isEditable(view)) return false
  const target = findImageTargetForBackspace(view.state)
  if (!target) return false
  return executeTwoStepImageDelete(view, target, 'delete.backward', isTouch)
}

export function handleImageForwardDelete(view: EditorView, isTouch = false): boolean {
  if (!isEditable(view)) return false
  const target = findImageTargetForForwardDelete(view.state)
  if (!target) return false
  return executeTwoStepImageDelete(view, target, 'delete.forward', isTouch)
}

function clearArmedImageIfPresent(view: EditorView): boolean {
  if (view.state.field(armedImageDeleteField, false) == null) return false
  view.dispatch({
    effects: setArmedImageDelete.of(null),
    scrollIntoView: false
  })
  return true
}

/** 视口内图片 Markdown 标记为原子区间，避免方向键走入不可见源码 */
export const imageAtomicRanges = EditorView.atomicRanges.of((view) => {
  const doc = view.state.doc
  const marks: { from: number; to: number; value: Decoration }[] = []
  const seenLines = new Set<number>()

  for (const range of view.visibleRanges) {
    const startLine = doc.lineAt(range.from).number
    const endLine = doc.lineAt(range.to).number
    for (let n = startLine; n <= endLine; n += 1) {
      if (seenLines.has(n)) continue
      seenLines.add(n)
      const line = doc.line(n)
      for (const img of scanImageRangesOnLine(view.state, line)) {
        marks.push({ from: img.from, to: img.to, value: Decoration.replace({}) })
      }
    }
  }

  return marks.length > 0 ? Decoration.set(marks, true) : Decoration.none
})

/**
 * 图片两段式退格/删除保护：
 * - 首次按退格先高亮图片周围边框；
 * - 再次按退格整张删除（独立图片行连带换行一并清理，单次可撤销）；
 * - 兼顾桌面 keydown、iOS/Android 软键盘以及直接修改 DOM 的输入法删除链路。
 */
export function imageDeleteGuardExtension(platform?: DiaryCmPlatform): Extension[] {
  const isTouch = platform?.interactionMode === 'touch'

  return [
    armedImageDeleteField,
    imageAtomicRanges,
    Prec.highest(
      keymap.of([
        { key: 'Backspace', run: (view) => handleImageBackspace(view, isTouch) },
        { key: 'Delete', run: (view) => handleImageForwardDelete(view, isTouch) },
        { key: 'Escape', run: (view) => clearArmedImageIfPresent(view) }
      ])
    ),
    EditorView.inputHandler.of((view, from, to, text) => {
      if (text !== '' || from >= to || !isEditable(view)) return false
      const sel = view.state.selection.main
      if (!sel.empty) return false

      if (to <= sel.head && to >= sel.head - 1) {
        const target = findImageTargetForBackspace(view.state)
        if (target && from <= target.deleteTo && to >= target.from) {
          return executeTwoStepImageDelete(view, target, 'delete.backward', isTouch)
        }
      }
      if (from >= sel.head && from <= sel.head + 1) {
        const target = findImageTargetForForwardDelete(view.state)
        if (target && from <= target.to && to >= target.deleteFrom) {
          return executeTwoStepImageDelete(view, target, 'delete.forward', isTouch)
        }
      }
      return false
    }),
    EditorView.domEventHandlers({
      pointerdown(_event, view) {
        clearArmedImageIfPresent(view)
        return false
      },
      touchstart(_event, view) {
        clearArmedImageIfPresent(view)
        return false
      }
    })
  ]
}
