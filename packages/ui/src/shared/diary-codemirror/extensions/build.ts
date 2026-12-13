import type { EditorState } from '@codemirror/state'
import { ensureSyntaxTree } from '@codemirror/language'
import type { DecorationSet } from '@codemirror/view'
import { buildSafeDecorationSet, type DecorationMark } from './decorationMarks'
import { getCursorPositions } from './cursor'
import { collectImageDecorations } from './buildImages'
import { collectListLineDecorations } from './buildList'
import { collectLineSyntaxDecorations } from './buildLineSyntax'
import { collectTableDecorations } from './buildTable'
import { collectTableBlockRanges } from './buildTableChrome'
import { collectTreeDecorations, getActiveLinesForDecorations } from './buildTree'
import { collectInlineLinkLineDecorations } from './buildInlineLinks'
import {
  collectFencedCodeLineDecorations,
  collectFencedCodeMarkDecorations,
  collectFencedCodeProtectedLineNumbers,
  expandActiveLinesForFencedCode
} from './buildFencedCode'
import { collectSkillPropertyDecorations } from './buildSkillProperties'
import { resolveViewportLineWindows } from './viewportLineWindow'
import type { DiaryCmPlatform } from '../types'

export interface BuildMarkerHidingOptions {
  hasFocus?: boolean
  visibleRanges?: readonly { from: number; to: number }[]
}

export function buildMarkerHidingDecorations(
  state: EditorState,
  platform?: DiaryCmPlatform,
  options?: BuildMarkerHidingOptions
): DecorationSet {
  const cursors = getCursorPositions(state)
  const lineWindows = resolveViewportLineWindows(
    state.doc,
    options?.visibleRanges,
    40,
    120,
    cursors
  )

  if (lineWindows && lineWindows.length > 0) {
    const maxWinPos = lineWindows[lineWindows.length - 1]!.toPos
    const parseTo = Math.min(state.doc.length, Math.max(maxWinPos + 2048, ...cursors, 0))
    ensureSyntaxTree(state, parseTo, 50)
  } else {
    const parseTo = Math.max(state.doc.length, ...cursors, 0)
    ensureSyntaxTree(state, parseTo, 200)
  }

  const fencedOpts = { skipEnsureTree: true, lineWindows }
  const hasFocus = options?.hasFocus ?? true
  const activeLines = getActiveLinesForDecorations(state, hasFocus)
  expandActiveLinesForFencedCode(state, activeLines, fencedOpts)
  const fencedCodeLines = collectFencedCodeProtectedLineNumbers(state, fencedOpts)
  const marks: DecorationMark[] = []
  const inlineCodeKeySet = new Set<string>()
  const markedLinkKeySet = new Set<string>()

  const propertyLines =
    platform?.documentProperties === true
      ? collectSkillPropertyDecorations(state, activeLines, marks)
      : new Set<number>()
  const skipLineSyntax = new Set<number>([...fencedCodeLines, ...propertyLines])

  const imageWindowRanges = lineWindows?.map((w) => ({ from: w.fromPos, to: w.toPos }))
  const imageRanges = collectImageDecorations(
    state,
    cursors,
    platform,
    marks,
    imageWindowRanges ? { visibleRanges: imageWindowRanges, offscreenPlaceholder: true } : undefined
  )
  for (const r of imageRanges) {
    const first = state.doc.lineAt(r.from).number
    const last = state.doc.lineAt(r.to).number
    for (let n = first; n <= last; n += 1) skipLineSyntax.add(n)
  }

  collectListLineDecorations(state, cursors, marks, skipLineSyntax, lineWindows)
  collectLineSyntaxDecorations(
    state,
    activeLines,
    marks,
    skipLineSyntax,
    platform,
    lineWindows,
    inlineCodeKeySet
  )
  const tableBlocks = collectTableBlockRanges(state, { skipEnsureTree: true })
  if (platform?.interactionMode !== 'touch') {
    collectTableDecorations(state, cursors, marks, tableBlocks)
  }
  collectFencedCodeLineDecorations(state, marks, fencedOpts)
  collectTreeDecorations(state, activeLines, imageRanges, marks, tableBlocks, hasFocus, platform, {
    inlineCodeKeySet,
    markedLinkKeySet,
    lineWindows
  })
  collectInlineLinkLineDecorations(
    state,
    cursors,
    marks,
    skipLineSyntax,
    platform?.interactionMode === 'touch',
    lineWindows,
    markedLinkKeySet
  )
  collectFencedCodeMarkDecorations(state, marks, activeLines, hasFocus, platform, fencedOpts)
  return buildSafeDecorationSet(marks)
}
