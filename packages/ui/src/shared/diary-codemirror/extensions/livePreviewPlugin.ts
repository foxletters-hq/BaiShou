import { StateEffect, type Extension, type Transaction } from '@codemirror/state'
import { DecorationSet, EditorView, ViewPlugin, type ViewUpdate } from '@codemirror/view'
import { syntaxTree } from '@codemirror/language'
import { forceImageRefresh, imageRefreshEpochField } from './effects'
import { diarySyntaxTreeGrowthEffect } from './diarySyntaxTreeGrowth'
import { buildMarkerHidingDecorations } from './build'
import {
  livePreviewFreezePlugin,
  livePreviewRefreshEffect,
  previewFrozenField,
  setPreviewFrozen,
  type LivePreviewPointerGate
} from './livePreviewFreeze'
import { editorFocusEffect, editorFocusField } from './editorFocus'
import { armedImageDeleteField, setArmedImageDelete } from './imageDeleteState'
import type { DiaryCmPlatform } from '../types'

export { editorFocusEffect } from './editorFocus'
export { livePreviewRefreshEffect } from './livePreviewFreeze'

const livePreviewCompositionSettledEffect = StateEffect.define<null>()

function normalizePlatform(
  resolveUrlOrPlatform?: ((url: string) => string) | DiaryCmPlatform
): DiaryCmPlatform | undefined {
  if (!resolveUrlOrPlatform) return undefined
  if (typeof resolveUrlOrPlatform === 'function') {
    return {
      resolveAttachmentUrl: resolveUrlOrPlatform,
      interactionMode: 'mouse'
    }
  }
  return resolveUrlOrPlatform
}

function transactionHasSelectionChange(tr: Transaction): boolean {
  return tr.selection !== undefined
}

function shouldRebuildLivePreview(tr: Transaction, pointerGate: LivePreviewPointerGate): boolean {
  if (tr.effects.some((e) => e.is(livePreviewCompositionSettledEffect))) return true
  const armedChanged =
    tr.state.field(armedImageDeleteField, false) !==
    tr.startState.field(armedImageDeleteField, false)
  if (armedChanged || tr.effects.some((e) => e.is(setArmedImageDelete))) return true
  const frozen = pointerGate.frozen || tr.state.field(previewFrozenField)
  if (frozen) {
    if (tr.effects.some((e) => e.is(setPreviewFrozen) && e.value === false)) {
      return true
    }
    if (tr.docChanged) return true
    if (tr.effects.some((e) => e.is(livePreviewRefreshEffect) || e.is(forceImageRefresh))) {
      return true
    }
    return false
  }
  if (tr.docChanged) return true
  if (transactionHasSelectionChange(tr)) return true
  if (syntaxTree(tr.state) !== syntaxTree(tr.startState)) return true
  if (tr.effects.some((e) => e.is(editorFocusEffect))) return true
  if (tr.effects.some((e) => e.is(livePreviewRefreshEffect))) return true
  return tr.effects.some((e) => e.is(forceImageRefresh) || e.is(diarySyntaxTreeGrowthEffect))
}

/**
 * 行内 live preview 装饰（表格 widget 由 tablePreviewField 独立提供）。
 * 使用 ViewPlugin 驱动，支持视口裁剪（view.visibleRanges）与中文 IME 组合输入保护。
 */
export function livePreviewField(
  resolveUrlOrPlatform?: ((url: string) => string) | DiaryCmPlatform
): Extension[] {
  const platform = normalizePlatform(resolveUrlOrPlatform)
  const pointerGate: LivePreviewPointerGate = { frozen: false }

  const livePreviewDecorationsPlugin = ViewPlugin.fromClass(
    class {
      decorations: DecorationSet
      pendingCompositionRebuild = false
      destroyed = false

      constructor(view: EditorView) {
        const hasFocus = view.state.field(editorFocusField) || view.hasFocus
        this.decorations = buildMarkerHidingDecorations(view.state, platform, {
          hasFocus,
          visibleRanges: view.visibleRanges
        })
      }

      update(update: ViewUpdate) {
        const explicitRefresh = update.transactions.some((tr) =>
          tr.effects.some(
            (e) =>
              e.is(livePreviewRefreshEffect) ||
              e.is(forceImageRefresh) ||
              e.is(livePreviewCompositionSettledEffect)
          )
        )

        // 中文/日文 IME 预编辑阶段：仅映射已有装饰区间，避免组合中途拆卸/重建 DOM 破坏输入法锚点
        // （注意：CM6 在视口内插入字符也会令 viewport.to 增长并置 viewportChanged=true，故组合态一律延后到上屏后重建）
        if (update.view.composing && !explicitRefresh) {
          if (update.docChanged) {
            this.decorations = this.decorations.map(update.changes)
          }
          this.pendingCompositionRebuild = true
          return
        }

        const shouldRebuild =
          this.pendingCompositionRebuild ||
          update.viewportChanged ||
          update.transactions.some((tr) => shouldRebuildLivePreview(tr, pointerGate))

        if (shouldRebuild) {
          this.pendingCompositionRebuild = false
          const hasFocus = update.state.field(editorFocusField)
          this.decorations = buildMarkerHidingDecorations(update.state, platform, {
            hasFocus,
            visibleRanges: update.view.visibleRanges
          })
          return
        }

        if (update.docChanged) {
          this.decorations = this.decorations.map(update.changes)
        }
      }

      destroy() {
        this.destroyed = true
        this.pendingCompositionRebuild = false
      }
    },
    {
      decorations: (v) => v.decorations,
      eventHandlers: {
        compositionend(_event, view) {
          queueMicrotask(() => {
            if (!this.destroyed && this.pendingCompositionRebuild && !view.composing) {
              view.dispatch({
                effects: livePreviewCompositionSettledEffect.of(null),
                scrollIntoView: false
              })
            }
          })
          return false
        }
      }
    }
  )

  return [
    imageRefreshEpochField,
    editorFocusField,
    previewFrozenField,
    livePreviewFreezePlugin(pointerGate),
    EditorView.focusChangeEffect.of((_, focusing) => editorFocusEffect.of(focusing)),
    EditorView.updateListener.of((update) => {
      if (!update.selectionSet && !update.focusChanged) return
      const fieldFocus = update.state.field(editorFocusField)
      const actualFocus = update.view.hasFocus
      if (fieldFocus !== actualFocus) {
        update.view.dispatch({ effects: editorFocusEffect.of(actualFocus) })
      }
    }),
    livePreviewDecorationsPlugin
  ]
}

/** @deprecated 使用 livePreviewField（返回 Extension 数组，需展开） */
export function livePreviewPlugin(
  resolveUrlOrPlatform?: ((url: string) => string) | DiaryCmPlatform
): Extension[] {
  return livePreviewField(resolveUrlOrPlatform)
}
