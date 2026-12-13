import { Annotation, StateEffect, StateField } from '@codemirror/state'
import type { ViewUpdate } from '@codemirror/view'
import { diaryPostTableGapNormalize } from '../table/tableEffects'

export const forceImageRefresh = StateEffect.define()

/** 每次触发 forceImageRefresh 时递增，用于通知 ImageWidget 对失败/未就绪图片原地重试加载 */
export const imageRefreshEpochField = StateField.define<number>({
  create: () => 0,
  update(value, tr) {
    return tr.effects.some((e) => e.is(forceImageRefresh)) ? value + 1 : value
  }
})

/** 触摸点击文首/文末/连续图片边界时自动补齐的软换行，不立即标脏 */
export const diaryTouchBoundaryNewline = Annotation.define<boolean>()

/** 判断本次文档更新是否全部来自表格 gap 或图片边界软换行规范化 */
export function isDiarySoftNormalizeUpdate(update: ViewUpdate): boolean {
  return update.transactions.every(
    (tr) =>
      !tr.docChanged ||
      tr.annotation(diaryPostTableGapNormalize) === true ||
      tr.annotation(diaryTouchBoundaryNewline) === true
  )
}

let updateImageWidthCallback: ((from: number, to: number, newWidth: number) => void) | null = null

export function setUpdateImageWidthCallback(
  callback: (from: number, to: number, newWidth: number) => void
) {
  updateImageWidthCallback = callback
}

export function invokeUpdateImageWidth(from: number, to: number, newWidth: number) {
  updateImageWidthCallback?.(from, to, newWidth)
}

export type ImageAction = 'delete' | 'copy' | 'open' | 'removeMarkdown'

let imageActionCallback:
  | ((action: ImageAction, from: number, to: number, src: string) => void)
  | null = null

export function setImageActionCallback(
  callback: ((action: ImageAction, from: number, to: number, src: string) => void) | null
) {
  imageActionCallback = callback
}

export function invokeImageAction(action: ImageAction, from: number, to: number, src: string) {
  imageActionCallback?.(action, from, to, src)
}
