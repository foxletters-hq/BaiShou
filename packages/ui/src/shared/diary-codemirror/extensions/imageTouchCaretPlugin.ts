import { EditorSelection, Transaction, type Extension } from '@codemirror/state'
import { EditorView, ViewPlugin } from '@codemirror/view'
import { clampPosToDoc } from '../editorContentSync'
import { logDiaryBridge } from '../diaryBridgeDebug'
import { clearActiveTableCellEffects } from '../table/tableActiveCell'
import { blurTableCellEditor } from '../table/tableDom'
import { shouldBlockEditorTouchForTableSheet } from '../table/tableSheetInteraction'
import type { DiaryCmPlatform } from '../types'
import { editorFocusEffect } from './editorFocus'
import { diaryTouchBoundaryNewline } from './effects'
import {
  IMAGE_WIDGET_SELECTOR,
  isNonEdgeImageWidgetHit,
  resolveImageTapIntent,
  type ImageTapPlacement
} from './imageTouchCaretPolicy'
import { hasEditorDomTextSelection } from './tablePostTableTouchPolicy'

export {
  computeImageSidePlacement,
  isNonEdgeImageWidgetHit,
  isStandaloneImageLineText,
  resolveCaretPosOnTextLine,
  resolveImageTapIntent,
  type ImageTapIntent,
  type ImageTapPlacement,
  type ImageTapSide
} from './imageTouchCaretPolicy'

const TAP_MOVE_THRESHOLD_PX = 10
const LONG_PRESS_GUARD_MS = 480
const POST_TAP_GUARD_MS = 380

interface PendingTapGuard {
  pos: number
  postImageLineNumber: number
  targetLineNumber: number
  deadZone: boolean
  uneditableTarget: boolean
  hadFocusBeforeTap: boolean
  expiresAt: number
}

interface ImageTouchState {
  touchStart: {
    x: number
    y: number
    at: number
    hadFocus: boolean
    scrollTop: number
    winScrollY: number
  } | null
  moved: boolean
  multiTouch: boolean
  pendingGuard: PendingTapGuard | null
  rafId: number | null
}

const touchStateByView = new WeakMap<EditorView, ImageTouchState>()

function getTouchState(view: EditorView): ImageTouchState {
  let state = touchStateByView.get(view)
  if (!state) {
    state = { touchStart: null, moved: false, multiTouch: false, pendingGuard: null, rafId: null }
    touchStateByView.set(view, state)
  }
  return state
}

function clearPendingGuard(state: ImageTouchState): void {
  state.pendingGuard = null
  if (state.rafId != null) {
    cancelAnimationFrame(state.rafId)
    state.rafId = null
  }
}

function isEditableView(view: EditorView): boolean {
  return !view.state.readOnly && view.state.facet(EditorView.editable)
}

function shouldSkipTapCaretPlacement(view: EditorView): boolean {
  if (!view.state.selection.main.empty) return true
  if (hasEditorDomTextSelection(view)) return true
  return false
}

function applyCaretPlacement(view: EditorView, placement: ImageTapPlacement, reason: string): void {
  blurTableCellEditor()
  const effects = [...clearActiveTableCellEffects(view.state), editorFocusEffect.of(true)]
  view.dispatch({
    ...(placement.change ? { changes: placement.change } : {}),
    selection: EditorSelection.cursor(placement.pos),
    effects,
    ...(placement.change
      ? {
          annotations: [diaryTouchBoundaryNewline.of(true), Transaction.addToHistory.of(false)]
        }
      : {}),
    userEvent: 'select.pointer',
    scrollIntoView: false
  })
  view.focus()

  logDiaryBridge('imageTouch', reason, {
    pos: placement.pos,
    insertedBoundaryNewline: Boolean(placement.change),
    head: view.state.selection.main.head,
    docLen: view.state.doc.length
  })
}

function isDomSelectionBrokenOrUneditable(view: EditorView): boolean {
  const domSel = view.dom.ownerDocument.getSelection()
  if (!domSel || domSel.rangeCount === 0 || !domSel.focusNode) return true
  if (!view.contentDOM.contains(domSel.focusNode)) return true
  const focusEl =
    domSel.focusNode.nodeType === Node.TEXT_NODE
      ? domSel.focusNode.parentElement
      : domSel.focusNode instanceof Element
        ? domSel.focusNode
        : null
  return Boolean(focusEl?.closest(IMAGE_WIDGET_SELECTOR))
}

function verifyAndRestorePendingGuard(
  view: EditorView,
  guard: PendingTapGuard,
  reason: string
): boolean {
  if (!view.dom.isConnected || !isEditableView(view)) return false
  if (shouldSkipTapCaretPlacement(view)) return false

  const doc = view.state.doc
  const head = view.state.selection.main.head
  const headLineNumber = doc.lineAt(clampPosToDoc(head, doc.length)).number
  const lostFocus = !view.hasFocus
  const domBroken = isDomSelectionBrokenOrUneditable(view)
  const driftedToImageLine = headLineNumber === guard.postImageLineNumber
  const driftedOffDeadZone = guard.deadZone && head !== guard.pos
  const driftedOffTextLine = !guard.deadZone && headLineNumber !== guard.targetLineNumber

  if (
    !lostFocus &&
    !domBroken &&
    !driftedToImageLine &&
    !driftedOffDeadZone &&
    !driftedOffTextLine
  ) {
    return false
  }

  const safePos = clampPosToDoc(guard.pos, doc.length)
  applyCaretPlacement(view, { pos: safePos }, reason)
  return true
}

/**
 * 移动端触摸：优化图片上下点击落点与首次出光标手感。
 * 仅在短按 touchend 介入，不干扰滑动滚动、长按选词、图片点击预览及长按删除。
 */
export function imageTouchCaretPlugin(platform?: DiaryCmPlatform): Extension {
  if (platform?.interactionMode !== 'touch') return []

  return ViewPlugin.fromClass(
    class {
      constructor(private readonly view: EditorView) {}

      destroy() {
        const state = touchStateByView.get(this.view)
        if (state) clearPendingGuard(state)
        touchStateByView.delete(this.view)
      }
    },
    {
      eventHandlers: {
        touchstart(event, view) {
          const state = getTouchState(view)
          clearPendingGuard(state)
          state.moved = false
          if (shouldBlockEditorTouchForTableSheet() || !isEditableView(view)) {
            state.touchStart = null
            state.multiTouch = false
            return false
          }
          if (event.touches.length !== 1) {
            state.touchStart = null
            state.multiTouch = true
            return false
          }
          const touch = event.touches[0]!
          state.multiTouch = false
          state.touchStart = {
            x: touch.clientX,
            y: touch.clientY,
            at: Date.now(),
            hadFocus: view.hasFocus,
            scrollTop: view.scrollDOM.scrollTop,
            winScrollY: typeof window !== 'undefined' ? window.scrollY : 0
          }
          return false
        },
        touchmove(event, view) {
          const state = getTouchState(view)
          if (state.moved || !state.touchStart) return false
          if (event.touches.length !== 1) {
            state.multiTouch = true
            return false
          }
          const touch = event.touches[0]!
          if (
            Math.hypot(touch.clientX - state.touchStart.x, touch.clientY - state.touchStart.y) >=
            TAP_MOVE_THRESHOLD_PX
          ) {
            state.moved = true
          }
          return false
        },
        touchend(event, view) {
          const state = getTouchState(view)
          const start = state.touchStart
          const didMove = state.moved
          const wasMultiTouch = state.multiTouch
          state.touchStart = null
          state.moved = false
          state.multiTouch = false

          if (!start || didMove || wasMultiTouch) return false
          if (shouldBlockEditorTouchForTableSheet() || !isEditableView(view)) return false

          const touch = event.changedTouches[0]
          if (!touch) return false

          const moved =
            Math.hypot(touch.clientX - start.x, touch.clientY - start.y) >= TAP_MOVE_THRESHOLD_PX
          if (moved) return false
          const scrolledDuringTap =
            Math.abs(view.scrollDOM.scrollTop - start.scrollTop) >= TAP_MOVE_THRESHOLD_PX ||
            (typeof window !== 'undefined' &&
              Math.abs(window.scrollY - start.winScrollY) >= TAP_MOVE_THRESHOLD_PX)
          if (scrolledDuringTap) return false
          if (Date.now() - start.at >= LONG_PRESS_GUARD_MS) return false
          if (shouldSkipTapCaretPlacement(view)) return false

          const target = event.target
          if (!(target instanceof Element)) return false

          const intent = resolveImageTapIntent(
            view,
            target,
            touch.clientX,
            touch.clientY,
            start.hadFocus
          )
          if (!intent) return false

          if (intent.applyOnTouchEnd) {
            applyCaretPlacement(view, intent.placement, 'touchend')
          }

          const guard: PendingTapGuard = {
            pos: intent.placement.pos,
            postImageLineNumber: intent.postImageLineNumber,
            targetLineNumber: intent.targetLineNumber,
            deadZone: intent.deadZone,
            uneditableTarget: intent.uneditableTarget,
            hadFocusBeforeTap: start.hadFocus,
            expiresAt: Date.now() + POST_TAP_GUARD_MS
          }
          state.pendingGuard = guard

          if (typeof requestAnimationFrame === 'function') {
            state.rafId = requestAnimationFrame(() => {
              state.rafId = null
              if (state.pendingGuard !== guard || Date.now() > guard.expiresAt) return
              verifyAndRestorePendingGuard(view, guard, 'raf-restore')
            })
          }
          return false
        },
        touchcancel(_event, view) {
          const state = getTouchState(view)
          state.touchStart = null
          state.moved = false
          state.multiTouch = false
          return false
        },
        mousedown(event, view) {
          if (
            event.target instanceof Element &&
            isNonEdgeImageWidgetHit(event.target, event.clientY)
          ) {
            event.preventDefault()
            return false
          }
          const state = getTouchState(view)
          const guard = state.pendingGuard
          if (!guard || Date.now() > guard.expiresAt) return false

          // 命中 contenteditable="false" 区域或已聚焦态下的图片死区：阻止合成 mousedown 覆写选区/收起键盘；
          // 首次未聚焦点击可编辑区域时放行 mousedown，让 Android WebView GestureTap 正常唤起软键盘，再由 click/rAF 校验落点
          if (guard.uneditableTarget || (guard.deadZone && guard.hadFocusBeforeTap)) {
            event.preventDefault()
          }
          return false
        },
        click(_event, view) {
          const state = getTouchState(view)
          const guard = state.pendingGuard
          if (!guard) return false
          clearPendingGuard(state)
          if (Date.now() > guard.expiresAt) return false
          verifyAndRestorePendingGuard(view, guard, 'click-restore')
          return false
        }
      }
    }
  )
}
