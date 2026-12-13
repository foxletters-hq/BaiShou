import { StateEffect, StateField } from '@codemirror/state'
import { editorFocusEffect } from './editorFocus'

export interface ArmedImageRange {
  from: number
  to: number
}

/** 标记当前处于「退格待删除边框高亮」态的图片区间；传 null 取消 */
export const setArmedImageDelete = StateEffect.define<ArmedImageRange | null>()

export const armedImageDeleteField = StateField.define<ArmedImageRange | null>({
  create: () => null,
  update(value, tr) {
    for (const effect of tr.effects) {
      if (effect.is(setArmedImageDelete)) {
        return effect.value
      }
      if (effect.is(editorFocusEffect) && effect.value === false) {
        return null
      }
    }
    if (!value) return null
    if (tr.docChanged || tr.selection) {
      return null
    }
    return value
  }
})
