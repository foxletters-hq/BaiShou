import type { EditorState } from '@codemirror/state'
import { isCursorInRange } from './cursor'
import { listMarkerReplaceSpec, listNumberMark, orderedListLineStyle } from './styles'
import { pushLineDecoration, pushReplaceDecoration, type DecorationMark } from './decorationMarks'
import { forEachLineNumberInWindows, type LineRangeWindow } from './viewportLineWindow'

const BULLET_LINE_RE = /^(\s*)([-*+])\s/
const ORDERED_LINE_RE = /^(\s*)(\d+)\.\s/

function firstNonSpaceCharCode(text: string): number {
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i)
    if (code !== 32 && code !== 9) return code
  }
  return -1
}

export function collectListLineDecorations(
  state: EditorState,
  cursors: number[],
  marks: DecorationMark[],
  skipLineNumbers?: Set<number>,
  lineWindows?: readonly LineRangeWindow[]
): void {
  const doc = state.doc

  forEachLineNumberInWindows(doc, lineWindows, (lineNum) => {
    if (skipLineNumbers?.has(lineNum)) return
    const line = doc.line(lineNum)
    const firstCode = firstNonSpaceCharCode(line.text)
    if (firstCode < 0) return

    // '0'..'9' === 48..57
    if (firstCode >= 48 && firstCode <= 57) {
      const ordered = line.text.match(ORDERED_LINE_RE)
      if (ordered) {
        pushLineDecoration(marks, orderedListLineStyle, line.from)
        const indent = ordered[1] ?? ''
        const digits = ordered[2] ?? ''
        const markerStart = line.from + indent.length
        const markerEnd = markerStart + digits.length + 1
        if (markerStart < markerEnd) {
          marks.push(listNumberMark.range(markerStart, markerEnd))
        }
      }
      return
    }

    // '-' === 45, '*' === 42, '+' === 43
    if (firstCode !== 45 && firstCode !== 42 && firstCode !== 43) return

    const match = line.text.match(BULLET_LINE_RE)
    if (!match) return

    const indent = match[1] ?? ''
    const markerStart = line.from + indent.length
    const markerEnd = markerStart + 2

    if (isCursorInRange(markerStart, markerEnd, cursors)) return

    pushReplaceDecoration(marks, doc, markerStart, markerEnd, listMarkerReplaceSpec)
  })
}
