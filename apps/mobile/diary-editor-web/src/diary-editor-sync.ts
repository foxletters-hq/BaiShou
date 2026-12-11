import { type Extension } from '@codemirror/state'
import { ViewPlugin, type EditorView, type ViewUpdate } from '@codemirror/view'
import { isDiarySoftNormalizeUpdate } from '@baishou/ui/shared/diary-codemirror/extensions/effects'

import { postToNative } from './diary-editor-platform'
import { diaryEditorState } from './diary-editor-state'

export const MOBILE_CHANGE_DEBOUNCE_MS = 180
export const MOBILE_CHANGE_MAX_WAIT_MS = 600
const COMPOSITION_END_FLUSH_MS = 100

let debounceTimer: number | null = null
let maxWaitTimer: number | null = null
let selectionRafId: number | null = null
let hasPendingChange = false
let dirtyNotifiedForBurst = false
let lastSentContent: string | null = null
let lastSentSelStart = -1
let lastSentSelEnd = -1
let lifecycleListenersInstalled = false

function clearChangeTimers(): void {
  if (debounceTimer !== null) {
    window.clearTimeout(debounceTimer)
    debounceTimer = null
  }
  if (maxWaitTimer !== null) {
    window.clearTimeout(maxWaitTimer)
    maxWaitTimer = null
  }
}

function clearSelectionRaf(): void {
  if (selectionRafId !== null) {
    window.cancelAnimationFrame(selectionRafId)
    selectionRafId = null
  }
}

function flushSelectionIfNeeded(view: EditorView): void {
  clearSelectionRaf()
  const { from, to } = view.state.selection.main
  if (from === lastSentSelStart && to === lastSentSelEnd) return
  lastSentSelStart = from
  lastSentSelEnd = to
  postToNative({ type: 'selectionChange', payload: { start: from, end: to } })
}

function scheduleSelectionSync(): void {
  if (selectionRafId !== null) return
  selectionRafId = window.requestAnimationFrame(() => {
    selectionRafId = null
    const view = diaryEditorState.view
    if (!view || view.composing) return
    flushSelectionIfNeeded(view)
  })
}

export function flushPendingEditorSync(): void {
  clearChangeTimers()
  const view = diaryEditorState.view
  if (!view) {
    clearSelectionRaf()
    hasPendingChange = false
    dirtyNotifiedForBurst = false
    return
  }

  flushSelectionIfNeeded(view)

  if (!hasPendingChange || diaryEditorState.suppressChangeEcho) {
    hasPendingChange = false
    dirtyNotifiedForBurst = false
    return
  }

  hasPendingChange = false
  dirtyNotifiedForBurst = false
  const content = view.state.doc.toString()
  if (content !== lastSentContent) {
    lastSentContent = content
    postToNative({ type: 'change', payload: { content } })
  }
}

function scheduleCoalescedChange(delayMs = MOBILE_CHANGE_DEBOUNCE_MS): void {
  if (debounceTimer !== null) {
    window.clearTimeout(debounceTimer)
  }
  debounceTimer = window.setTimeout(() => {
    debounceTimer = null
    if (diaryEditorState.view?.composing) return
    flushPendingEditorSync()
  }, delayMs)

  if (maxWaitTimer === null) {
    maxWaitTimer = window.setTimeout(() => {
      maxWaitTimer = null
      if (diaryEditorState.view?.composing) return
      flushPendingEditorSync()
    }, MOBILE_CHANGE_MAX_WAIT_MS)
  }
}

function installPageLifecycleFlushListeners(): void {
  if (lifecycleListenersInstalled) return
  lifecycleListenersInstalled = true

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') {
      flushPendingEditorSync()
    }
  })
  window.addEventListener('pagehide', () => {
    flushPendingEditorSync()
  })
}

export function resetMobileEditorSyncState(
  initialContent: string,
  selStart: number,
  selEnd: number
): void {
  installPageLifecycleFlushListeners()
  clearChangeTimers()
  clearSelectionRaf()
  hasPendingChange = false
  dirtyNotifiedForBurst = false
  lastSentContent = initialContent
  lastSentSelStart = selStart
  lastSentSelEnd = selEnd
}

export function noteExternalContentSynced(content: string, selStart: number, selEnd: number): void {
  clearChangeTimers()
  clearSelectionRaf()
  hasPendingChange = false
  dirtyNotifiedForBurst = false
  lastSentContent = content
  lastSentSelStart = selStart
  lastSentSelEnd = selEnd
}

export function handleFlushRequest(requestId: string): void {
  clearChangeTimers()
  clearSelectionRaf()
  const view = diaryEditorState.view
  const content = view ? view.state.doc.toString() : (lastSentContent ?? '')
  const sel = view
    ? view.state.selection.main
    : { from: Math.max(0, lastSentSelStart), to: Math.max(0, lastSentSelEnd) }

  hasPendingChange = false
  dirtyNotifiedForBurst = false
  lastSentContent = content
  lastSentSelStart = sel.from
  lastSentSelEnd = sel.to

  postToNative({
    type: 'flushResponse',
    payload: {
      requestId,
      content,
      selectionStart: sel.from,
      selectionEnd: sel.to
    }
  })
}

export function createMobileBridgeSyncExtension(): Extension {
  return ViewPlugin.fromClass(
    class {
      destroyed = false

      update(update: ViewUpdate): void {
        if (diaryEditorState.suppressChangeEcho) return

        const meaningfulDocChange = update.docChanged && !isDiarySoftNormalizeUpdate(update)
        if (meaningfulDocChange) {
          hasPendingChange = true
          lastSentContent = null
          if (!dirtyNotifiedForBurst) {
            dirtyNotifiedForBurst = true
            postToNative({ type: 'dirty' })
          }
          if (update.view.composing) {
            clearChangeTimers()
          } else {
            scheduleCoalescedChange(MOBILE_CHANGE_DEBOUNCE_MS)
          }
        } else if (hasPendingChange && !update.view.composing && debounceTimer === null) {
          scheduleCoalescedChange(COMPOSITION_END_FLUSH_MS)
        }

        if (update.selectionSet && !update.view.composing) {
          const { from, to } = update.state.selection.main
          if (from === lastSentSelStart && to === lastSentSelEnd) return

          const hadRangeSelection = lastSentSelStart !== lastSentSelEnd
          const hasRangeSelection = from !== to
          if (hasRangeSelection || hadRangeSelection || !meaningfulDocChange) {
            scheduleSelectionSync()
          }
        }
      }

      destroy(): void {
        this.destroyed = true
        flushPendingEditorSync()
      }
    },
    {
      eventHandlers: {
        compositionend(_event, view) {
          queueMicrotask(() => {
            if (!this.destroyed && hasPendingChange && !view.composing) {
              scheduleCoalescedChange(COMPOSITION_END_FLUSH_MS)
            }
          })
          return false
        },
        blur() {
          flushPendingEditorSync()
          return false
        }
      }
    }
  )
}
