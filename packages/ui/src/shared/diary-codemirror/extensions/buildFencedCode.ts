import type { EditorState } from '@codemirror/state'
import { ensureSyntaxTree, syntaxTree } from '@codemirror/language'
import type { SyntaxNodeRef } from '@lezer/common'
import {
  codeLineStyle,
  codeLineStyleBottom,
  codeLineStyleSingle,
  codeLineStyleTop,
  hideSyntaxReplaceSpec
} from './styles'
import { findFencedCodeBlockContaining, collectFencedCodeBlockRanges } from './fencedCodeScan'
import { pushLineDecoration, pushReplaceDecoration, type DecorationMark } from './decorationMarks'
import type { LineRangeWindow } from './viewportLineWindow'
import type { DiaryCmPlatform } from '../types'

const FENCED_CODE_HIDEABLE = new Set(['CodeMark', 'CodeInfo'])

export interface FencedCodeBuildOptions {
  skipEnsureTree?: boolean
  lineWindows?: readonly LineRangeWindow[]
}

function forEachIntersectedLine(
  firstLineNum: number,
  lastLineNum: number,
  lineWindows: readonly LineRangeWindow[] | undefined,
  visit: (lineNum: number) => void
): void {
  if (!lineWindows) {
    for (let n = firstLineNum; n <= lastLineNum; n += 1) {
      visit(n)
    }
    return
  }
  for (const win of lineWindows) {
    if (win.toLine < firstLineNum) continue
    if (win.fromLine > lastLineNum) break
    const start = Math.max(firstLineNum, win.fromLine)
    const end = Math.min(lastLineNum, win.toLine)
    for (let n = start; n <= end; n += 1) {
      visit(n)
    }
  }
}

function posInLineWindows(pos: number, lineWindows?: readonly LineRangeWindow[]): boolean {
  if (!lineWindows) return true
  for (const win of lineWindows) {
    if (pos >= win.fromPos && pos <= win.toPos) return true
  }
  return false
}

/** 围栏块覆盖的行号（Lezer + 行级扫描），行内语法装饰应跳过以避免 replace 重叠 */
export function collectFencedCodeProtectedLineNumbers(
  state: EditorState,
  options?: FencedCodeBuildOptions
): Set<number> {
  const lines = new Set<number>()
  const doc = state.doc
  const lineWindows = options?.lineWindows

  if (!options?.skipEnsureTree) {
    ensureSyntaxTree(state, doc.length, 200)
  }
  syntaxTree(state).iterate({
    enter(node) {
      if (node.type.name !== 'FencedCode') return
      const first = doc.lineAt(node.from).number
      const last = doc.lineAt(node.to).number
      forEachIntersectedLine(first, last, lineWindows, (n) => lines.add(n))
      return false
    }
  })

  for (const block of collectFencedCodeBlockRanges(doc)) {
    const first = doc.lineAt(block.from).number
    const last = doc.lineAt(block.to).number
    forEachIntersectedLine(first, last, lineWindows, (n) => lines.add(n))
  }

  return lines
}

function pushFencedCodeLineStyle(
  marks: DecorationMark[],
  applied: Set<number>,
  lineNum: number,
  firstLineNum: number,
  lastLineNum: number,
  lineFrom: number
): void {
  if (applied.has(lineNum)) return
  applied.add(lineNum)

  let style = codeLineStyle
  if (firstLineNum === lastLineNum) {
    style = codeLineStyleSingle
  } else if (lineNum === firstLineNum) {
    style = codeLineStyleTop
  } else if (lineNum === lastLineNum) {
    style = codeLineStyleBottom
  }
  pushLineDecoration(marks, style, lineFrom)
}

/** 光标落在围栏块任一行时，整块行均视为 active（对齐 inline live preview） */
export function expandActiveLinesForFencedCode(
  state: EditorState,
  activeLines: Set<number>,
  options?: FencedCodeBuildOptions
): void {
  const doc = state.doc
  const head = state.selection.main.head
  const blockByCursor = findFencedCodeBlockContaining(doc, head)
  if (blockByCursor) {
    const firstLine = doc.lineAt(blockByCursor.from).number
    const lastLine = doc.lineAt(blockByCursor.to).number
    for (let n = firstLine; n <= lastLine; n += 1) activeLines.add(n)
  }

  if (activeLines.size === 0) return

  if (!options?.skipEnsureTree) {
    ensureSyntaxTree(state, doc.length, 200)
  }
  syntaxTree(state).iterate({
    enter(node) {
      if (node.type.name !== 'FencedCode') return
      const firstLine = doc.lineAt(node.from).number
      const lastLine = doc.lineAt(node.to).number
      let anyActive = false
      for (let n = firstLine; n <= lastLine; n += 1) {
        if (activeLines.has(n)) {
          anyActive = true
          break
        }
      }
      if (!anyActive) return false
      for (let n = firstLine; n <= lastLine; n += 1) activeLines.add(n)
      return false
    }
  })
}

export function isFencedCodeSyntaxVisible(
  state: EditorState,
  from: number,
  activeLines: Set<number>,
  hasFocus: boolean
): boolean {
  if (!hasFocus) return false
  return activeLines.has(state.doc.lineAt(from).number)
}

/** 独立遍历围栏语法 token，避免 FencedCode enter 中 return false 跳过子节点 */
export function collectFencedCodeMarkDecorations(
  state: EditorState,
  marks: DecorationMark[],
  activeLines: Set<number>,
  hasFocus: boolean,
  platform?: DiaryCmPlatform,
  options?: FencedCodeBuildOptions
): void {
  const doc = state.doc
  const hideSpec = hideSyntaxReplaceSpec(platform?.interactionMode === 'touch')
  const lineWindows = options?.lineWindows

  if (!options?.skipEnsureTree) {
    ensureSyntaxTree(state, doc.length, 200)
  }

  const visitHideable = (node: SyntaxNodeRef) => {
    if (!FENCED_CODE_HIDEABLE.has(node.type.name)) return
    const parent = node.node.parent
    if (!parent || parent.type.name !== 'FencedCode') return
    if (isFencedCodeSyntaxVisible(state, node.from, activeLines, hasFocus)) return
    pushReplaceDecoration(marks, doc, node.from, node.to, hideSpec)
  }

  if (lineWindows && lineWindows.length > 0) {
    for (const win of lineWindows) {
      syntaxTree(state).iterate({
        from: win.fromPos,
        to: win.toPos,
        enter: visitHideable
      })
    }
  } else {
    syntaxTree(state).iterate({ enter: visitHideable })
  }

  for (const block of collectFencedCodeBlockRanges(doc)) {
    if (
      posInLineWindows(block.openFenceFrom, lineWindows) &&
      !isFencedCodeSyntaxVisible(state, block.openFenceFrom, activeLines, hasFocus)
    ) {
      pushReplaceDecoration(marks, doc, block.openFenceFrom, block.openFenceTo, hideSpec)
    }
    if (
      block.closeFenceFrom != null &&
      block.closeFenceTo != null &&
      posInLineWindows(block.closeFenceFrom, lineWindows) &&
      !isFencedCodeSyntaxVisible(state, block.closeFenceFrom, activeLines, hasFocus)
    ) {
      pushReplaceDecoration(marks, doc, block.closeFenceFrom, block.closeFenceTo, hideSpec)
    }
  }
}

export function collectFencedCodeLineDecorations(
  state: EditorState,
  marks: DecorationMark[],
  options?: FencedCodeBuildOptions
): void {
  const doc = state.doc
  const applied = new Set<number>()
  const lineWindows = options?.lineWindows

  if (!options?.skipEnsureTree) {
    ensureSyntaxTree(state, doc.length, 200)
  }
  syntaxTree(state).iterate({
    enter(node: SyntaxNodeRef) {
      if (node.type.name !== 'FencedCode') return
      const firstLineNum = doc.lineAt(node.from).number
      const lastLineNum = doc.lineAt(node.to).number
      forEachIntersectedLine(firstLineNum, lastLineNum, lineWindows, (lineNum) => {
        pushFencedCodeLineStyle(
          marks,
          applied,
          lineNum,
          firstLineNum,
          lastLineNum,
          doc.line(lineNum).from
        )
      })
      return false
    }
  })

  for (const block of collectFencedCodeBlockRanges(doc)) {
    const firstLineNum = doc.lineAt(block.from).number
    const lastLineNum = doc.lineAt(block.to).number
    forEachIntersectedLine(firstLineNum, lastLineNum, lineWindows, (lineNum) => {
      pushFencedCodeLineStyle(
        marks,
        applied,
        lineNum,
        firstLineNum,
        lastLineNum,
        doc.line(lineNum).from
      )
    })
  }
}
