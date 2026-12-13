import type { EditorState, Text } from '@codemirror/state'
import { syntaxTree } from '@codemirror/language'

export interface FencedCodeBlockRange {
  from: number
  to: number
  content: string
  focusAnchor: number
  contentFrom: number
  contentTo: number
  openFenceFrom: number
  openFenceTo: number
  closeFenceFrom: number | null
  closeFenceTo: number | null
}

const FENCE_OPEN_RE = /^\s*(`{3,}|~{3,})(.*)$/
const FENCE_CLOSE_RE = /^\s*(`{3,}|~{3,})\s*$/
const fencedBlocksCache = new WeakMap<Text, FencedCodeBlockRange[]>()

function mayContainFenceMarker(text: string): boolean {
  return text.includes('```') || text.includes('~~~')
}

function parseSingleFencedBlockFromOpenLine(
  doc: Text,
  openLineNum: number,
  maxLineNum: number = doc.lines
): FencedCodeBlockRange | null {
  if (openLineNum < 1 || openLineNum > doc.lines) return null
  const firstLine = doc.line(openLineNum)
  if (!mayContainFenceMarker(firstLine.text)) return null
  const open = firstLine.text.match(FENCE_OPEN_RE)
  if (!open) return null

  const fenceLen = open[1].length
  const leading = firstLine.text.match(/^\s*/)?.[0].length ?? 0
  const rest = open[2] ?? ''
  const openMeta = {
    from: firstLine.from,
    to: firstLine.to,
    fenceFrom: firstLine.from + leading,
    fenceTo: firstLine.from + leading + fenceLen,
    contentFrom: firstLine.from + leading + fenceLen + (rest.length > 0 ? 0 : 1),
    inlineContent: rest
  }
  const bodyLines: string[] = []

  const endBound = Math.min(maxLineNum, doc.lines)
  for (let lineNum = openLineNum + 1; lineNum <= endBound; lineNum += 1) {
    const line = doc.line(lineNum)
    const text = line.text
    if (mayContainFenceMarker(text)) {
      const close = text.match(FENCE_CLOSE_RE)
      if (close) {
        const closeLeading = text.match(/^\s*/)?.[0].length ?? 0
        const closeFenceLen = close[1].length
        const content = bodyLines.length > 0 ? bodyLines.join('\n') : openMeta.inlineContent
        const contentTo = bodyLines.length > 0 ? doc.line(lineNum - 1).to : openMeta.fenceTo
        return {
          from: openMeta.from,
          to: line.to,
          content,
          focusAnchor:
            bodyLines.length > 0 || openMeta.inlineContent
              ? openMeta.contentFrom
              : openMeta.fenceTo,
          contentFrom: openMeta.contentFrom,
          contentTo: Math.max(openMeta.contentFrom, contentTo),
          openFenceFrom: openMeta.fenceFrom,
          openFenceTo: openMeta.fenceTo,
          closeFenceFrom: line.from + closeLeading,
          closeFenceTo: line.from + closeLeading + closeFenceLen
        }
      }
    }
    bodyLines.push(text)
    openMeta.to = line.to
  }

  const content = bodyLines.length > 0 ? bodyLines.join('\n') : openMeta.inlineContent
  return {
    from: openMeta.from,
    to: openMeta.to,
    content,
    focusAnchor: openMeta.contentFrom,
    contentFrom: openMeta.contentFrom,
    contentTo: openMeta.to,
    openFenceFrom: openMeta.fenceFrom,
    openFenceTo: openMeta.fenceTo,
    closeFenceFrom: null,
    closeFenceTo: null
  }
}

function binarySearchFencedBlock(
  blocks: readonly FencedCodeBlockRange[],
  pos: number
): FencedCodeBlockRange | null {
  let lo = 0
  let hi = blocks.length - 1
  while (lo <= hi) {
    const mid = (lo + hi) >>> 1
    const block = blocks[mid]
    if (pos < block.from) {
      hi = mid - 1
    } else if (pos > block.to) {
      lo = mid + 1
    } else {
      return block
    }
  }
  return null
}

/** 行级扫描围栏块（表后重定向等需与 Lezer 树互补；对同一不可变 Text 实例缓存） */
export function collectFencedCodeBlockRanges(doc: Text): FencedCodeBlockRange[] {
  const cached = fencedBlocksCache.get(doc)
  if (cached) return cached

  const blocks: FencedCodeBlockRange[] = []
  let openLine: {
    from: number
    to: number
    fenceFrom: number
    fenceTo: number
    contentFrom: number
    inlineContent: string
  } | null = null
  const bodyLines: string[] = []

  const flushOpen = () => {
    if (!openLine) return
    const content = bodyLines.length > 0 ? bodyLines.join('\n') : openLine.inlineContent
    blocks.push({
      from: openLine.from,
      to: openLine.to,
      content,
      focusAnchor: openLine.contentFrom,
      contentFrom: openLine.contentFrom,
      contentTo: openLine.to,
      openFenceFrom: openLine.fenceFrom,
      openFenceTo: openLine.fenceTo,
      closeFenceFrom: null,
      closeFenceTo: null
    })
    openLine = null
    bodyLines.length = 0
  }

  for (let lineNum = 1; lineNum <= doc.lines; lineNum += 1) {
    const line = doc.line(lineNum)
    const text = line.text

    if (!openLine) {
      if (!mayContainFenceMarker(text)) continue
      const open = text.match(FENCE_OPEN_RE)
      if (!open) continue
      const fenceLen = open[1].length
      const leading = text.match(/^\s*/)?.[0].length ?? 0
      const rest = open[2] ?? ''
      openLine = {
        from: line.from,
        to: line.to,
        fenceFrom: line.from + leading,
        fenceTo: line.from + leading + fenceLen,
        contentFrom: line.from + leading + fenceLen + (rest.length > 0 ? 0 : 1),
        inlineContent: rest
      }
      continue
    }

    if (mayContainFenceMarker(text)) {
      const close = text.match(FENCE_CLOSE_RE)
      if (close) {
        const leading = text.match(/^\s*/)?.[0].length ?? 0
        const fenceLen = close[1].length
        const content = bodyLines.length > 0 ? bodyLines.join('\n') : openLine.inlineContent
        const contentTo = bodyLines.length > 0 ? doc.line(lineNum - 1).to : openLine.fenceTo
        blocks.push({
          from: openLine.from,
          to: line.to,
          content,
          focusAnchor:
            bodyLines.length > 0 || openLine.inlineContent
              ? openLine.contentFrom
              : openLine.fenceTo,
          contentFrom: openLine.contentFrom,
          contentTo: Math.max(openLine.contentFrom, contentTo),
          openFenceFrom: openLine.fenceFrom,
          openFenceTo: openLine.fenceTo,
          closeFenceFrom: line.from + leading,
          closeFenceTo: line.from + leading + fenceLen
        })
        openLine = null
        bodyLines.length = 0
        continue
      }
    }

    bodyLines.push(text)
    openLine.to = line.to
  }

  if (openLine) {
    flushOpen()
  }

  fencedBlocksCache.set(doc, blocks)
  return blocks
}

export function findFencedCodeBlockContaining(doc: Text, pos: number): FencedCodeBlockRange | null {
  return binarySearchFencedBlock(collectFencedCodeBlockRanges(doc), pos)
}

/**
 * 局部定位 pos 所在的围栏代码块，避免鼠标悬停 `.cm-code-line` 时从第 1 行全量重扫文档：
 * 1. 若当前 Text 已缓存围栏块列表，直接二分查找 O(log B)；
 * 2. 若提供 EditorState，优先借助增量 Lezer syntaxTree 定位当前 FencedCode 节点并仅提取该块；
 * 3. 否则从目标行局部向上寻找开围栏并仅向下扫描至当前块闭合围栏。
 */
export function findFencedCodeBlockNearPos(
  doc: Text,
  pos: number,
  state?: EditorState
): FencedCodeBlockRange | null {
  const clampedPos = Math.max(0, Math.min(pos, doc.length))
  const cached = fencedBlocksCache.get(doc)
  if (cached) {
    return binarySearchFencedBlock(cached, clampedPos)
  }

  if (state && state.doc === doc) {
    const tree = syntaxTree(state)
    for (const side of [1, -1, 0] as const) {
      let node: ReturnType<typeof tree.resolveInner> | null = tree.resolveInner(clampedPos, side)
      while (node) {
        if (node.type.name === 'FencedCode') {
          const openLineNum = doc.lineAt(node.from).number
          const closeLineNum = doc.lineAt(node.to).number
          const parsed = parseSingleFencedBlockFromOpenLine(doc, openLineNum, closeLineNum)
          if (parsed && clampedPos >= parsed.from && clampedPos <= parsed.to) {
            return parsed
          }
          break
        }
        node = node.parent
      }
    }
  }

  const targetLineNum = doc.lineAt(clampedPos).number
  for (let lineNum = targetLineNum; lineNum >= 1; lineNum -= 1) {
    const line = doc.line(lineNum)
    if (!mayContainFenceMarker(line.text)) continue
    if (lineNum < targetLineNum && FENCE_CLOSE_RE.test(line.text)) {
      return findFencedCodeBlockContaining(doc, clampedPos)
    }
    if (FENCE_OPEN_RE.test(line.text)) {
      if (lineNum === targetLineNum && FENCE_CLOSE_RE.test(line.text)) {
        return findFencedCodeBlockContaining(doc, clampedPos)
      }
      const parsed = parseSingleFencedBlockFromOpenLine(doc, lineNum)
      if (parsed && clampedPos >= parsed.from && clampedPos <= parsed.to) {
        return parsed
      }
      return null
    }
  }

  return null
}

/** 表格重定向应跳过：在围栏块内，紧挨闭围栏后，或落在表后围栏块/其正文中 */
export function shouldDeferTableCaretRedirect(
  doc: Text,
  pos: number,
  tableRange?: { rowTo: number; nodeTo: number }
): boolean {
  const blocks = collectFencedCodeBlockRanges(doc)
  for (const block of blocks) {
    if (pos >= block.from && pos <= block.to) return true
    if (pos > block.to && pos <= block.to + 3) return true
    const closeLine = doc.lineAt(block.to)
    if (closeLine.number < doc.lines) {
      const nextLine = doc.line(closeLine.number + 1)
      if (pos >= nextLine.from && pos <= nextLine.to) return true
    }
  }
  if (tableRange && pos > tableRange.rowTo && pos < tableRange.nodeTo) {
    for (const block of blocks) {
      if (block.from > tableRange.rowTo && pos >= block.from) return true
    }
  }
  return false
}
