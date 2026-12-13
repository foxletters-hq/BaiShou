import { diarySyntaxTreeGrowthEffect } from '@baishou/ui/shared/diary-codemirror/extensions/diarySyntaxTreeGrowth'

import { logEditor } from './diary-editor-platform'
import {
  scrollEditorToBottomInstant,
  shouldPinScrollToBottomDuringMount
} from './diary-editor-scroll'
import { diaryEditorState } from './diary-editor-state'

const LIVE_PREVIEW_DECORATION_SELECTOR =
  '.cm-rendered-h1, .cm-rendered-h2, .cm-rendered-h3, .cm-rendered-h4, .cm-rendered-h5, .cm-rendered-h6, .cm-syntax-hidden-widget, .cm-markdown-syntax-hidden'

export function probeLivePreviewDom(attempt: number): void {
  const view = diaryEditorState.view
  if (!view) return
  const docLen = view.state.doc.length
  let needsRetry = false

  if (window.__diaryBridgeDebug) {
    const cellSources = view.dom.querySelectorAll('.cm-table-cell-source').length
    const tableBlocks = view.dom.querySelectorAll('.cm-table-block').length
    const headingMarks =
      view.dom.querySelectorAll('.cm-rendered-h1').length +
      view.dom.querySelectorAll('.cm-rendered-h2').length +
      view.dom.querySelectorAll('.cm-rendered-h3').length +
      view.dom.querySelectorAll('.cm-rendered-h4').length +
      view.dom.querySelectorAll('.cm-rendered-h5').length +
      view.dom.querySelectorAll('.cm-rendered-h6').length
    const hiddenWidgets = view.dom.querySelectorAll('.cm-syntax-hidden-widget').length
    const hiddenMarks = view.dom.querySelectorAll('.cm-markdown-syntax-hidden').length
    const fencedCodeLines = view.dom.querySelectorAll('.cm-code-line').length
    const hiddenSyntaxCount = hiddenWidgets + hiddenMarks
    const firstLineText = view.dom.querySelector('.cm-line')?.textContent?.slice(0, 48) ?? ''
    needsRetry = docLen > 0 && headingMarks === 0 && hiddenSyntaxCount === 0 && attempt < 6
    logEditor('mountEditor:dom', {
      tableBlocks,
      cellSources,
      headingMarks,
      hiddenWidgets,
      hiddenMarks,
      hiddenSyntaxCount,
      fencedCodeLines,
      firstLineText,
      attempt,
      scrollerClientHeight: view.scrollDOM.clientHeight,
      scrollerScrollHeight: view.scrollDOM.scrollHeight
    })
  } else {
    const hasDecorations = Boolean(view.dom.querySelector(LIVE_PREVIEW_DECORATION_SELECTOR))
    needsRetry = docLen > 0 && !hasDecorations && attempt < 6
  }

  if (needsRetry) {
    view.dispatch({ effects: diarySyntaxTreeGrowthEffect.of(null) })
    if (shouldPinScrollToBottomDuringMount()) {
      scrollEditorToBottomInstant()
    }
    window.setTimeout(() => probeLivePreviewDom(attempt + 1), 50 * (attempt + 1))
  } else if (shouldPinScrollToBottomDuringMount()) {
    scrollEditorToBottomInstant()
  }
}
