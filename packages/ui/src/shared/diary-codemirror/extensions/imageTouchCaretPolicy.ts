import type { EditorState, Line } from '@codemirror/state'
import type { EditorView } from '@codemirror/view'
import { clampPosToDoc } from '../editorContentSync'
import { findTableRangeAt } from '../table/tableBounds'
import { findTableBlockAbovePoint } from '../table/tableEditorTouchCaret'

const IMAGE_VERTICAL_PROXIMITY_PX = 36
const IMAGE_EDGE_INNER_BAND_PX = 4
const IMAGE_SIDE_GRAZE_SLOP_PX = 12

export const IMAGE_WIDGET_SELECTOR = '.cm-image-container, .cm-image-placeholder'
const BLOCKED_CHROME_SELECTOR =
  '.cm-table-block, .cm-table-handle, .cm-table-corner-menu, .cm-table-add-btn, .cm-table-context-menu-layer, .cm-table-sheet-layer'
const STANDALONE_IMAGE_LINE_RE = /^\s*!\[[^\]]*\]\((?:<[^>\n]+>|[^ |)\n]+)(?:\s*\|\s*\d+)?\)\s*$/

export type ImageTapSide = 'above' | 'below'

export interface ImageTapPlacement {
  pos: number
  change?: { from: number; insert: string }
}

export interface ImageTapIntent {
  placement: ImageTapPlacement
  /** 命中图片行边缘/占位/相邻空行/画布留白等 WebView 高失败率死区 */
  deadZone: boolean
  /** 命中 contenteditable="false" 图片容器非 <img> 区域 */
  uneditableTarget: boolean
  /** 落点后关联图片所在行号，用于检测浏览器是否把光标拉回图片行 */
  postImageLineNumber: number
  /** 落点后目标行号 */
  targetLineNumber: number
  /** 是否在 touchend 立即强制落光标；false 时仅在 click/rAF 校验防漂移 */
  applyOnTouchEnd: boolean
}

interface VisibleImageEntry {
  el: HTMLElement
  lineEl: HTMLElement | null
  line: Line
  rect: DOMRect
}

export function isStandaloneImageLineText(text: string): boolean {
  return STANDALONE_IMAGE_LINE_RE.test(text)
}

function isLineInsideTable(state: EditorState, line: Line): boolean {
  return findTableRangeAt(state, line.from) != null
}

function resolveImageLineFromDom(view: EditorView, imageEl: HTMLElement): Line | null {
  const doc = view.state.doc
  const lineEl = imageEl.closest('.cm-line') as HTMLElement | null
  let pos: number | null = null

  if (lineEl) {
    try {
      const domPos = view.posAtDOM(lineEl, 0)
      if (domPos >= 0 && domPos <= doc.length) {
        pos = domPos
      }
    } catch {
      pos = null
    }
  }

  if (pos === null && imageEl.dataset.imageFrom !== undefined) {
    const parsed = Number(imageEl.dataset.imageFrom)
    if (Number.isFinite(parsed)) {
      pos = clampPosToDoc(parsed, doc.length)
    }
  }

  if (pos === null) return null
  const line = doc.lineAt(pos)
  return isStandaloneImageLineText(line.text) ? line : null
}

function collectVisibleStandaloneImages(view: EditorView): VisibleImageEntry[] {
  const entries: VisibleImageEntry[] = []
  for (const node of view.contentDOM.querySelectorAll(IMAGE_WIDGET_SELECTOR)) {
    if (!(node instanceof HTMLElement)) continue
    const rect = node.getBoundingClientRect()
    if (rect.height <= 0 || rect.width <= 0) continue
    const line = resolveImageLineFromDom(view, node)
    if (!line) continue
    entries.push({
      el: node,
      lineEl: node.closest('.cm-line') as HTMLElement | null,
      line,
      rect
    })
  }
  return entries
}

function resolveLineElement(view: EditorView, line: Line): HTMLElement | null {
  try {
    const dom = view.domAtPos(line.from)
    const node = dom.node.nodeType === Node.TEXT_NODE ? dom.node.parentElement : dom.node
    return node instanceof Element ? (node.closest('.cm-line') as HTMLElement | null) : null
  } catch {
    return null
  }
}

export function resolveCaretPosOnTextLine(
  view: EditorView,
  line: Line,
  clientX: number,
  clientY: number,
  side: ImageTapSide
): number {
  if (line.from === line.to) return line.from

  const lineEl = resolveLineElement(view, line)
  const lineRect = lineEl?.getBoundingClientRect()
  if (lineRect && lineRect.height > 0) {
    const inset = Math.min(4, Math.max(0, lineRect.height / 4))
    const sampleY = Math.max(lineRect.top + inset, Math.min(clientY, lineRect.bottom - inset))
    try {
      const coordsPos = view.posAtCoords({ x: clientX, y: sampleY }, false)
      if (coordsPos != null && coordsPos >= line.from && coordsPos <= line.to) {
        return coordsPos
      }
    } catch {
      // CM6 posAtCoordsInline 在空矩形布局过渡帧可能抛出 RangeError，降级到行首/行尾
    }
  }

  return side === 'above' ? line.to : line.from
}

export function computeImageSidePlacement(
  view: EditorView,
  imageLine: Line,
  side: ImageTapSide,
  clientX: number,
  clientY: number
): { placement: ImageTapPlacement; postImageLineNumber: number; targetLineNumber: number } {
  const doc = view.state.doc

  if (side === 'above') {
    if (imageLine.number > 1) {
      const prevLine = doc.line(imageLine.number - 1)
      if (!isStandaloneImageLineText(prevLine.text) && !isLineInsideTable(view.state, prevLine)) {
        return {
          placement: {
            pos: resolveCaretPosOnTextLine(view, prevLine, clientX, clientY, 'above')
          },
          postImageLineNumber: imageLine.number,
          targetLineNumber: prevLine.number
        }
      }
    }
    return {
      placement: {
        pos: imageLine.from,
        change: { from: imageLine.from, insert: '\n' }
      },
      postImageLineNumber: imageLine.number + 1,
      targetLineNumber: imageLine.number
    }
  }

  if (imageLine.number < doc.lines) {
    const nextLine = doc.line(imageLine.number + 1)
    if (!isStandaloneImageLineText(nextLine.text) && !isLineInsideTable(view.state, nextLine)) {
      return {
        placement: {
          pos: resolveCaretPosOnTextLine(view, nextLine, clientX, clientY, 'below')
        },
        postImageLineNumber: imageLine.number,
        targetLineNumber: nextLine.number
      }
    }
  }

  return {
    placement: {
      pos: imageLine.to + 1,
      change: { from: imageLine.to, insert: '\n' }
    },
    postImageLineNumber: imageLine.number,
    targetLineNumber: imageLine.number + 1
  }
}

function resolveEdgeSideForImage(rect: DOMRect, clientY: number): ImageTapSide | null {
  if (clientY <= rect.top + IMAGE_EDGE_INNER_BAND_PX) return 'above'
  if (clientY >= rect.bottom - IMAGE_EDGE_INNER_BAND_PX) return 'below'
  return null
}

function isImageRectVisibleInScroller(view: EditorView, rect: DOMRect): boolean {
  const scrollerRect = view.scrollDOM.getBoundingClientRect()
  if (scrollerRect.height <= 0) return true
  return (
    rect.bottom >= scrollerRect.top - IMAGE_EDGE_INNER_BAND_PX &&
    rect.top <= scrollerRect.bottom + IMAGE_EDGE_INNER_BAND_PX
  )
}

/**
 * 判断点击是否落在图片本体或图片容器/占位块腹地（非上下 4px 边缘带）。
 * 此类点击代表用户意图查看/重试图片，不应落光标、不应插换行，也不应让外层编辑器被动聚焦。
 */
export function isNonEdgeImageWidgetHit(target: Element, clientY: number): boolean {
  if (target.closest('img.cm-image-resizable, .cm-image-resize-handle')) return true
  const widgetEl = target.closest(IMAGE_WIDGET_SELECTOR) as HTMLElement | null
  if (!widgetEl) return false
  const rect = widgetEl.getBoundingClientRect()
  if (rect.height <= 0 || rect.width <= 0) return true
  return resolveEdgeSideForImage(rect, clientY) === null
}

function findNearestImageWithinProximity(
  images: readonly VisibleImageEntry[],
  clientY: number
): { entry: VisibleImageEntry; side: ImageTapSide; distance: number } | null {
  let best: { entry: VisibleImageEntry; side: ImageTapSide; distance: number } | null = null

  for (const entry of images) {
    const { rect } = entry
    let distance: number
    let side: ImageTapSide
    if (clientY <= rect.top) {
      distance = rect.top - clientY
      side = 'above'
    } else if (clientY >= rect.bottom) {
      distance = clientY - rect.bottom
      side = 'below'
    } else {
      continue
    }
    if (distance > IMAGE_VERTICAL_PROXIMITY_PX) continue
    if (!best || distance < best.distance) {
      best = { entry, side, distance }
    }
  }

  return best
}

function isEditorCanvasTarget(view: EditorView, target: Element): boolean {
  return target === view.contentDOM || target === view.scrollDOM || target === view.dom
}

/**
 * 判定移动端短按是否落在图片上下热区，并返回目标光标位置及防漂移策略。
 * 点击图片本体 img.cm-image-resizable 时返回 null，保持大图预览与长按删除。
 */
export function resolveImageTapIntent(
  view: EditorView,
  target: Element,
  clientX: number,
  clientY: number,
  hadFocusBeforeTap: boolean
): ImageTapIntent | null {
  if (isNonEdgeImageWidgetHit(target, clientY)) return null
  if (target.closest(BLOCKED_CHROME_SELECTOR)) return null
  if (findTableBlockAbovePoint(view, clientY) != null) return null

  const images = collectVisibleStandaloneImages(view)
  if (images.length === 0) return null

  // 1. 命中图片容器上下 4px 极窄边缘或图片所在 .cm-line（上下 margin / 右侧空白）
  const widgetEl = target.closest(IMAGE_WIDGET_SELECTOR) as HTMLElement | null
  const tappedLineEl = target.closest('.cm-line') as HTMLElement | null
  const directEntry =
    (widgetEl ? images.find((img) => img.el === widgetEl) : undefined) ??
    (tappedLineEl ? images.find((img) => img.lineEl === tappedLineEl) : undefined)

  if (directEntry) {
    const edgeSide = resolveEdgeSideForImage(directEntry.rect, clientY)
    if (edgeSide !== null) {
      const computed = computeImageSidePlacement(view, directEntry.line, edgeSide, clientX, clientY)
      return {
        ...computed,
        deadZone: true,
        uneditableTarget: Boolean(widgetEl),
        applyOnTouchEnd: true
      }
    }

    // 垂直高度处于图片中部且非图片容器本体（即窄图所在 .cm-line 的左右空白）：
    // 紧贴图片边缘的擦边触摸直接忽略，避免浏览点图偏出几像素时误插换行；
    // 点击窄图右侧大片空白时仅将光标定到图后行尾，绝不自动插入换行。
    if (
      clientX >= directEntry.rect.left - IMAGE_SIDE_GRAZE_SLOP_PX &&
      clientX <= directEntry.rect.right + IMAGE_SIDE_GRAZE_SLOP_PX
    ) {
      return null
    }
    return {
      placement: { pos: directEntry.line.to },
      deadZone: true,
      uneditableTarget: false,
      postImageLineNumber: -1,
      targetLineNumber: directEntry.line.number,
      applyOnTouchEnd: true
    }
  }

  const doc = view.state.doc

  // 2. 命中 .cm-content / .cm-scroller / .cm-editor 画布留白（如文末图片下方或文首图片上方空白）
  if (isEditorCanvasTarget(view, target)) {
    const lastImage = images.find((img) => img.line.number === doc.lines)
    if (
      lastImage &&
      isImageRectVisibleInScroller(view, lastImage.rect) &&
      clientY >= lastImage.rect.bottom - IMAGE_EDGE_INNER_BAND_PX
    ) {
      const computed = computeImageSidePlacement(view, lastImage.line, 'below', clientX, clientY)
      return {
        ...computed,
        deadZone: true,
        uneditableTarget: false,
        applyOnTouchEnd: true
      }
    }

    if (doc.lines >= 2 && doc.line(doc.lines).text.length === 0) {
      let lastNonEmptyLineNum = doc.lines
      while (lastNonEmptyLineNum > 1 && doc.line(lastNonEmptyLineNum).text.length === 0) {
        lastNonEmptyLineNum -= 1
      }
      const trailingImage = images.find((img) => img.line.number === lastNonEmptyLineNum)
      if (
        trailingImage &&
        isImageRectVisibleInScroller(view, trailingImage.rect) &&
        clientY >= trailingImage.rect.bottom - IMAGE_EDGE_INNER_BAND_PX
      ) {
        return {
          placement: { pos: doc.length },
          deadZone: true,
          uneditableTarget: false,
          postImageLineNumber: trailingImage.line.number,
          targetLineNumber: doc.lines,
          applyOnTouchEnd: true
        }
      }
    }

    const firstImage = images.find((img) => img.line.number === 1)
    if (
      firstImage &&
      isImageRectVisibleInScroller(view, firstImage.rect) &&
      clientY <= firstImage.rect.top + IMAGE_EDGE_INNER_BAND_PX
    ) {
      const computed = computeImageSidePlacement(view, firstImage.line, 'above', clientX, clientY)
      return {
        ...computed,
        deadZone: true,
        uneditableTarget: false,
        applyOnTouchEnd: true
      }
    }

    const nearest = findNearestImageWithinProximity(images, clientY)
    if (nearest) {
      const computed = computeImageSidePlacement(
        view,
        nearest.entry.line,
        nearest.side,
        clientX,
        clientY
      )
      return {
        ...computed,
        deadZone: true,
        uneditableTarget: false,
        applyOnTouchEnd: true
      }
    }

    return null
  }

  // 3. 命中紧邻图片上下（≤36px）的空行或正文行
  if (tappedLineEl) {
    let tappedPos: number | null = null
    try {
      const pos = view.posAtDOM(tappedLineEl, 0)
      if (pos >= 0 && pos <= doc.length) tappedPos = pos
    } catch {
      tappedPos = null
    }
    if (tappedPos === null) return null
    const tappedLine = doc.lineAt(tappedPos)
    if (isLineInsideTable(view.state, tappedLine)) return null

    const adjacent = findNearestImageWithinProximity(
      images.filter(
        (img) =>
          img.line.number === tappedLine.number + 1 || img.line.number === tappedLine.number - 1
      ),
      clientY
    )
    if (!adjacent) return null

    const isEmptyLine = tappedLine.text.length === 0
    const targetPos = isEmptyLine
      ? tappedLine.from
      : resolveCaretPosOnTextLine(view, tappedLine, clientX, clientY, adjacent.side)

    return {
      placement: { pos: targetPos },
      deadZone: isEmptyLine,
      uneditableTarget: false,
      postImageLineNumber: adjacent.entry.line.number,
      targetLineNumber: tappedLine.number,
      // 空行或首次未聚焦点击：立即显式落点，确保首次点击必出光标；
      // 已聚焦的非空正文行保留原生字间精确落点，仅在 click/rAF 防止被拉偏到图片行
      applyOnTouchEnd: isEmptyLine || !hadFocusBeforeTap
    }
  }

  return null
}
