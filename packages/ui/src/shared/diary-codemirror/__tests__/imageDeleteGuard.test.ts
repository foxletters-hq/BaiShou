import { afterEach, describe, expect, it } from 'vitest'
import { undo } from '@codemirror/commands'
import { EditorView } from '@codemirror/view'
import { createDiaryCodeMirror } from '../createDiaryCodeMirror'
import {
  armedImageDeleteField,
  handleImageBackspace,
  handleImageForwardDelete
} from '../extensions/imageDeleteGuard'
import { editorFocusEffect } from '../extensions/editorFocus'

function pressKey(view: EditorView, key: 'Backspace' | 'Delete' | 'Escape'): KeyboardEvent {
  const event = new KeyboardEvent('keydown', {
    key,
    bubbles: true,
    cancelable: true
  })
  view.contentDOM.dispatchEvent(event)
  return event
}

describe('imageDeleteGuardExtension', () => {
  let parent: HTMLDivElement | null = null
  let view: EditorView | null = null

  afterEach(() => {
    view?.destroy()
    parent?.remove()
    view = null
    parent = null
  })

  function mountEditor(content: string, mode: 'touch' | 'mouse' = 'touch') {
    parent = document.createElement('div')
    parent.style.width = '390px'
    document.body.appendChild(parent)
    view = createDiaryCodeMirror(parent, {
      content,
      platform: {
        resolveAttachmentUrl: (url) => url,
        interactionMode: mode,
        scrollMode: 'viewport'
      }
    })
    return view
  }

  it('highlights image border on first Backspace from next line start, then deletes whole image on second Backspace', () => {
    const v = mountEditor('前文\n![sample](local:///sample.png)\n后文')
    const line2 = v.state.doc.line(2)
    const line3 = v.state.doc.line(3)
    v.dispatch({ selection: { anchor: line3.from, head: line3.from } })

    const container = v.contentDOM.querySelector('.cm-image-container') as HTMLElement
    const img = container.querySelector('img.cm-image-resizable')
    expect(container.classList.contains('cm-image-delete-armed')).toBe(false)

    // 第 1 次按退格：显示边框，文档不改动，复用原 img 元素不重解码
    const first = pressKey(v, 'Backspace')
    expect(first.defaultPrevented).toBe(true)
    expect(v.state.doc.toString()).toBe('前文\n![sample](local:///sample.png)\n后文')
    expect(v.state.field(armedImageDeleteField)).toEqual({ from: line2.from, to: line2.to })
    const armedContainer = v.contentDOM.querySelector('.cm-image-container') as HTMLElement
    expect(armedContainer.classList.contains('cm-image-delete-armed')).toBe(true)
    expect(armedContainer.querySelector('img.cm-image-resizable')).toBe(img)

    // 第 2 次按退格：整张图片连同行尾换行一次性删除，后文独立成行且单次撤销可恢复
    const second = pressKey(v, 'Backspace')
    expect(second.defaultPrevented).toBe(true)
    expect(v.state.doc.toString()).toBe('前文\n后文')
    expect(v.state.selection.main.head).toBe(v.state.doc.line(2).from)
    expect(v.state.field(armedImageDeleteField)).toBeNull()
    expect(v.contentDOM.querySelector('.cm-image-container')).toBeNull()

    // 一次撤销恢复完整图片
    undo(v)
    expect(v.state.doc.toString()).toBe('前文\n![sample](local:///sample.png)\n后文')
  })

  it('arms and deletes whole image when caret is directly after image on same line or on trailing blank line', () => {
    const v = mountEditor('前文\n![solo](local:///solo.png)')
    const line2 = v.state.doc.line(2)
    v.dispatch({ selection: { anchor: line2.to, head: line2.to } })

    pressKey(v, 'Backspace')
    expect(v.state.doc.toString()).toBe('前文\n![solo](local:///solo.png)')
    expect(v.state.field(armedImageDeleteField)).toEqual({ from: line2.from, to: line2.to })

    pressKey(v, 'Backspace')
    expect(v.state.doc.toString()).toBe('前文\n')
    expect(v.state.selection.main.head).toBe(v.state.doc.line(2).from)
  })

  it('arms each image individually when deleting stacked images one by one', () => {
    const v = mountEditor('![first](local:///a.png)\n![second](local:///b.png)\n')
    v.dispatch({ selection: { anchor: v.state.doc.line(3).from } })

    // 先选中第二张图，再删除第二张图
    pressKey(v, 'Backspace')
    const containers = [...v.contentDOM.querySelectorAll('.cm-image-container')] as HTMLElement[]
    expect(containers[0]!.classList.contains('cm-image-delete-armed')).toBe(false)
    expect(containers[1]!.classList.contains('cm-image-delete-armed')).toBe(true)

    pressKey(v, 'Backspace')
    expect(v.state.doc.toString()).toBe('![first](local:///a.png)\n')
    expect(v.state.field(armedImageDeleteField)).toBeNull()

    // 继续退格：先给第一张图亮边框，不会连删
    pressKey(v, 'Backspace')
    expect(v.state.doc.toString()).toBe('![first](local:///a.png)\n')
    expect(
      v.contentDOM.querySelector('.cm-image-container')?.classList.contains('cm-image-delete-armed')
    ).toBe(true)

    pressKey(v, 'Backspace')
    expect(v.state.doc.toString()).toBe('')
  })

  it('deletes only the image markdown for inline image mixed with text', () => {
    const v = mountEditor('见图 ![inline](local:///i.png) 结束')
    const endOfImage = '见图 ![inline](local:///i.png)'.length
    v.dispatch({ selection: { anchor: endOfImage, head: endOfImage } })

    pressKey(v, 'Backspace')
    expect(v.state.doc.toString()).toBe('见图 ![inline](local:///i.png) 结束')
    expect(v.state.field(armedImageDeleteField)).not.toBeNull()

    pressKey(v, 'Backspace')
    expect(v.state.doc.toString()).toBe('见图  结束')
  })

  it('clears armed border on Escape, cursor move, typing, blur, or touchstart', () => {
    const v = mountEditor('前文\n![sample](local:///sample.png)\n后文')
    const line3From = v.state.doc.line(3).from
    v.dispatch({ selection: { anchor: line3From } })

    // Escape 取消
    pressKey(v, 'Backspace')
    expect(v.state.field(armedImageDeleteField)).not.toBeNull()
    pressKey(v, 'Escape')
    expect(v.state.field(armedImageDeleteField)).toBeNull()
    expect(
      v.contentDOM.querySelector('.cm-image-container')?.classList.contains('cm-image-delete-armed')
    ).toBe(false)

    // 光标移动取消
    pressKey(v, 'Backspace')
    expect(v.state.field(armedImageDeleteField)).not.toBeNull()
    v.dispatch({ selection: { anchor: 0 } })
    expect(v.state.field(armedImageDeleteField)).toBeNull()

    // 打字取消
    v.dispatch({ selection: { anchor: line3From } })
    pressKey(v, 'Backspace')
    expect(v.state.field(armedImageDeleteField)).not.toBeNull()
    v.dispatch({ changes: { from: line3From, insert: '新' } })
    expect(v.state.field(armedImageDeleteField)).toBeNull()

    // 失焦取消
    const line3AfterInsert = v.state.doc.line(3).from
    v.dispatch({ selection: { anchor: line3AfterInsert } })
    pressKey(v, 'Backspace')
    expect(v.state.field(armedImageDeleteField)).not.toBeNull()
    v.dispatch({ effects: editorFocusEffect.of(false) })
    expect(v.state.field(armedImageDeleteField)).toBeNull()

    // 屏幕触摸取消
    v.dispatch({ effects: editorFocusEffect.of(true) })
    pressKey(v, 'Backspace')
    expect(v.state.field(armedImageDeleteField)).not.toBeNull()
    v.contentDOM.dispatchEvent(new Event('pointerdown', { bubbles: true }))
    expect(v.state.field(armedImageDeleteField)).toBeNull()
  })

  it('supports forward Delete before image and Android inputHandler direct deletion fallback', () => {
    const v = mountEditor('![sample](local:///sample.png)\n后文', 'mouse')
    v.dispatch({ selection: { anchor: 0, head: 0 } })

    expect(handleImageForwardDelete(v, false)).toBe(true)
    expect(v.state.doc.toString()).toBe('![sample](local:///sample.png)\n后文')
    expect(v.state.field(armedImageDeleteField)).toEqual({ from: 0, to: 30 })

    expect(handleImageForwardDelete(v, false)).toBe(true)
    expect(v.state.doc.toString()).toBe('后文')

    // Android inputHandler 兜底：当输入法绕过 keydown 直接删去图片区间或换行时同样两段式生效
    v.destroy()
    const touchView = mountEditor('![sample](local:///sample.png)\n后文', 'touch')
    const line2From = touchView.state.doc.line(2).from
    touchView.dispatch({ selection: { anchor: line2From } })

    const handlers = touchView.state.facet(EditorView.inputHandler)
    const handledFirst = handlers.some((h) =>
      h(touchView, line2From - 1, line2From, '', () => touchView.state.update({}))
    )
    expect(handledFirst).toBe(true)
    expect(touchView.state.doc.toString()).toBe('![sample](local:///sample.png)\n后文')
    expect(touchView.state.field(armedImageDeleteField)).toEqual({ from: 0, to: 30 })

    const handledSecond = handlers.some((h) =>
      h(touchView, line2From - 1, line2From, '', () => touchView.state.update({}))
    )
    expect(handledSecond).toBe(true)
    expect(touchView.state.doc.toString()).toBe('后文')
  })

  it('does not intercept normal Backspace on blank line separated from image or inside code block', () => {
    const v = mountEditor('![sample](local:///sample.png)\n\n后文')
    v.dispatch({ selection: { anchor: v.state.doc.line(3).from } })
    expect(handleImageBackspace(v, true)).toBe(false)

    v.destroy()
    const codeView = mountEditor('```\n![raw](local:///raw.png)\n```')
    const codeLineEnd = codeView.state.doc.line(2).to
    codeView.dispatch({ selection: { anchor: codeLineEnd } })
    expect(handleImageBackspace(codeView, true)).toBe(false)
  })
})
