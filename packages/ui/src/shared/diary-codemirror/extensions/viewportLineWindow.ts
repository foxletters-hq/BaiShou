import type { Text } from '@codemirror/state'

export interface LineRangeWindow {
  fromLine: number
  toLine: number
  fromPos: number
  toPos: number
}

export const DEFAULT_VIEWPORT_OVERSCAN_LINES = 40
export const DEFAULT_VIEWPORT_CULL_MIN_LINES = 120

/**
 * 将 CM6 `view.visibleRanges` 扩展 `overscanLines` 行并合并重叠区间。
 * 当未提供 `visibleRanges` 或文档总行数较小（<= minDocLines）时返回 `undefined`，表示扫描全文。
 */
export function resolveViewportLineWindows(
  doc: Text,
  visibleRanges: readonly { from: number; to: number }[] | undefined,
  overscanLines = DEFAULT_VIEWPORT_OVERSCAN_LINES,
  minDocLines = DEFAULT_VIEWPORT_CULL_MIN_LINES,
  extraPositions?: readonly number[]
): LineRangeWindow[] | undefined {
  if (!visibleRanges || visibleRanges.length === 0) return undefined
  if (doc.lines <= minDocLines) return undefined

  const rawSpans: { fromLine: number; toLine: number }[] = []
  const maxPos = doc.length

  for (const range of visibleRanges) {
    const clampedFrom = Math.max(0, Math.min(range.from, maxPos))
    const clampedTo = Math.max(clampedFrom, Math.min(range.to, maxPos))
    const fromLine = Math.max(1, doc.lineAt(clampedFrom).number - overscanLines)
    const toLine = Math.min(doc.lines, doc.lineAt(clampedTo).number + overscanLines)
    rawSpans.push({ fromLine, toLine })
  }

  if (extraPositions) {
    for (const pos of extraPositions) {
      const clamped = Math.max(0, Math.min(pos, maxPos))
      const lineNum = doc.lineAt(clamped).number
      rawSpans.push({
        fromLine: Math.max(1, lineNum - 8),
        toLine: Math.min(doc.lines, lineNum + 8)
      })
    }
  }

  rawSpans.sort((a, b) => a.fromLine - b.fromLine || a.toLine - b.toLine)

  const merged: LineRangeWindow[] = []
  for (const span of rawSpans) {
    const last = merged[merged.length - 1]
    if (last && span.fromLine <= last.toLine + 1) {
      if (span.toLine > last.toLine) {
        last.toLine = span.toLine
        last.toPos = doc.line(span.toLine).to
      }
      continue
    }
    merged.push({
      fromLine: span.fromLine,
      toLine: span.toLine,
      fromPos: doc.line(span.fromLine).from,
      toPos: doc.line(span.toLine).to
    })
  }

  if (merged.length === 1 && merged[0]!.fromLine === 1 && merged[0]!.toLine === doc.lines) {
    return undefined
  }
  return merged
}

export function forEachLineNumberInWindows(
  doc: Text,
  windows: readonly LineRangeWindow[] | undefined,
  visit: (lineNum: number) => void
): void {
  if (!windows) {
    for (let lineNum = 1; lineNum <= doc.lines; lineNum += 1) {
      visit(lineNum)
    }
    return
  }
  for (const win of windows) {
    for (let lineNum = win.fromLine; lineNum <= win.toLine; lineNum += 1) {
      visit(lineNum)
    }
  }
}

/** 不可能包含 GFM `Table` 子节点的叶子块节点名，用于在 syntaxTree.iterate 中剪枝内联子树 */
export function isNonTableLeafBlockNode(nodeName: string): boolean {
  return (
    nodeName === 'Paragraph' ||
    nodeName === 'FencedCode' ||
    nodeName === 'CodeBlock' ||
    nodeName === 'HTMLBlock' ||
    nodeName === 'HorizontalRule' ||
    nodeName === 'ATXHeading1' ||
    nodeName === 'ATXHeading2' ||
    nodeName === 'ATXHeading3' ||
    nodeName === 'ATXHeading4' ||
    nodeName === 'ATXHeading5' ||
    nodeName === 'ATXHeading6' ||
    nodeName === 'SetextHeading1' ||
    nodeName === 'SetextHeading2'
  )
}
