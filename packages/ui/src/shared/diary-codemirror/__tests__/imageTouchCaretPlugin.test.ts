import { afterEach, describe, expect, it, vi } from 'vitest'
import type { EditorView } from '@codemirror/view'
import { createDiaryCodeMirror } from '../createDiaryCodeMirror'
import { isStandaloneImageLineText } from '../extensions/imageTouchCaretPlugin'
import type { DiaryCmImageAction, DiaryCmImageActionPayload } from '../types'
import { ImagePlaceholderWidget } from '../widgets/ImagePlaceholderWidget'
import { touchPoint } from './tableTouchHelpers'

function mockRect(
  el: Element,
  rect: { top: number; bottom: number; left: number; right: number }
): void {
  const width = rect.right - rect.left
  const height = rect.bottom - rect.top
  ;(el as HTMLElement).getBoundingClientRect = () =>
    ({
      ...rect,
      width,
      height,
      x: rect.left,
      y: rect.top,
      toJSON: () => ({})
    }) as DOMRect
}

function fireTap(
  target: HTMLElement,
  x: number,
  y: number,
  options?: { moveTo?: { x: number; y: number }; durationMs?: number; withMouse?: boolean }
): { mouseDownPrevented: boolean } {
  const startTouch = touchPoint(target, x, y)
  target.dispatchEvent(
    new TouchEvent('touchstart', {
      bubbles: true,
      cancelable: true,
      touches: [startTouch],
      changedTouches: [startTouch]
    })
  )

  if (options?.moveTo) {
    const moveTouch = touchPoint(target, options.moveTo.x, options.moveTo.y)
    target.dispatchEvent(
      new TouchEvent('touchmove', {
        bubbles: true,
        cancelable: true,
        touches: [moveTouch],
        changedTouches: [moveTouch]
      })
    )
  }

  if (options?.durationMs) {
    vi.advanceTimersByTime(options.durationMs)
  }

  const endPos = options?.moveTo ?? { x, y }
  const endTouch = touchPoint(target, endPos.x, endPos.y)
  const te = new TouchEvent('touchend', {
    bubbles: true,
    cancelable: true,
    touches: [],
    changedTouches: [endTouch]
  })
  target.dispatchEvent(te)
  const touchEndPrevented = te.defaultPrevented

  let mouseDownPrevented = false
  if (options?.withMouse) {
    const md = new MouseEvent('mousedown', {
      bubbles: true,
      cancelable: true,
      clientX: endPos.x,
      clientY: endPos.y
    })
    target.dispatchEvent(md)
    mouseDownPrevented = md.defaultPrevented
    target.dispatchEvent(
      new MouseEvent('click', {
        bubbles: true,
        cancelable: true,
        clientX: endPos.x,
        clientY: endPos.y
      })
    )
  }

  return { mouseDownPrevented, touchEndPrevented }
}

describe('imageTouchCaretPlugin', () => {
  let parent: HTMLDivElement | null = null
  let view: EditorView | null = null

  afterEach(() => {
    view?.destroy()
    parent?.remove()
    view = null
    parent = null
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  function mountTouchEditor(
    content: string,
    opts?: {
      onChange?: (c: string) => void
      onPreview?: (src: string) => void
      onImageTap?: (payload: { from: number; to: number }) => void
      onImageAction?: (action: DiaryCmImageAction, payload: DiaryCmImageActionPayload) => void
      resolveAttachmentUrl?: (url: string) => string
    }
  ) {
    parent = document.createElement('div')
    parent.style.width = '390px'
    document.body.appendChild(parent)
    view = createDiaryCodeMirror(parent, {
      content,
      onChange: opts?.onChange,
      platform: {
        resolveAttachmentUrl: opts?.resolveAttachmentUrl ?? ((url) => url),
        interactionMode: 'touch',
        scrollMode: 'viewport',
        onExternalImagePreview: opts?.onPreview,
        onImageTap: opts?.onImageTap,
        onImageAction: opts?.onImageAction
      }
    })
    return view
  }

  it('places caret on adjacent lines above and below image by vertical side regardless of X', () => {
    const v = mountTouchEditor('上面的文字\n![sample](local:///sample.png)\n下面的文字')
    const lines = [...v.contentDOM.querySelectorAll('.cm-line')] as HTMLElement[]
    const imgContainer = v.contentDOM.querySelector('.cm-image-container') as HTMLElement
    expect(lines).toHaveLength(3)
    expect(imgContainer).not.toBeNull()

    mockRect(lines[0]!, { top: 20, bottom: 42, left: 16, right: 360 })
    mockRect(lines[1]!, { top: 42, bottom: 254, left: 16, right: 360 })
    mockRect(imgContainer, { top: 48, bottom: 248, left: 16, right: 316 })
    mockRect(lines[2]!, { top: 254, bottom: 276, left: 16, right: 360 })

    const posAtCoordsSpy = vi.spyOn(v, 'posAtCoords').mockImplementation((coords) => {
      if (coords.y >= 20 && coords.y <= 42) {
        return coords.x > 100 ? v.state.doc.line(1).to : v.state.doc.line(1).from
      }
      if (coords.y >= 254 && coords.y <= 276) {
        return coords.x > 100 ? v.state.doc.line(3).to : v.state.doc.line(3).from + 1
      }
      return null
    })

    // 点击图片上边缘偏右位置（旧 posAtCoordsInline 会按水平 X 中线错跳到图后）
    fireTap(lines[1]!, 300, 45)
    expect(v.state.selection.main.head).toBe(v.state.doc.line(1).to)
    // 验证采样 Y 被夹紧到上一行底缘内侧（支持多行自动换行段落）
    expect(posAtCoordsSpy).toHaveBeenCalledWith({ x: 300, y: 38 }, false)

    // 点击图片下边缘偏左位置（应稳定落到图片下一行对应 X 位置）
    fireTap(lines[1]!, 24, 251)
    expect(v.state.selection.main.head).toBe(v.state.doc.line(3).from + 1)
    expect(posAtCoordsSpy).toHaveBeenCalledWith({ x: 24, y: 258 }, false)
  })

  it('places caret on adjacent empty lines and keeps document clean without mutation', () => {
    const onChange = vi.fn()
    const v = mountTouchEditor('前文\n\n![sample](local:///sample.png)\n\n后文', { onChange })
    onChange.mockClear()
    const lines = [...v.contentDOM.querySelectorAll('.cm-line')] as HTMLElement[]
    const imgContainer = v.contentDOM.querySelector('.cm-image-container') as HTMLElement

    mockRect(lines[0]!, { top: 10, bottom: 31, left: 16, right: 360 })
    mockRect(lines[1]!, { top: 31, bottom: 52, left: 16, right: 360 })
    mockRect(lines[2]!, { top: 52, bottom: 264, left: 16, right: 360 })
    mockRect(imgContainer, { top: 58, bottom: 258, left: 16, right: 316 })
    mockRect(lines[3]!, { top: 264, bottom: 285, left: 16, right: 360 })
    mockRect(lines[4]!, { top: 285, bottom: 306, left: 16, right: 360 })

    const original = v.state.doc.toString()

    // 首次点击图片上方空行
    fireTap(lines[1]!, 100, 42)
    expect(v.state.selection.main.head).toBe(v.state.doc.line(2).from)
    expect(v.state.doc.toString()).toBe(original)

    // 点击图片下方空行
    fireTap(lines[3]!, 100, 274)
    expect(v.state.selection.main.head).toBe(v.state.doc.line(4).from)
    expect(v.state.doc.toString()).toBe(original)
    expect(onChange).not.toHaveBeenCalled()
  })

  it('inserts a soft boundary newline idempotently when tapping above first-line or below last-line image without marking dirty', () => {
    const onChange = vi.fn()
    const v = mountTouchEditor('![solo](local:///solo.png)', { onChange })
    onChange.mockClear()
    const imgContainer = v.contentDOM.querySelector('.cm-image-container') as HTMLElement
    const imgLine = imgContainer.closest('.cm-line') as HTMLElement

    mockRect(imgLine, { top: 16, bottom: 228, left: 16, right: 360 })
    mockRect(imgContainer, { top: 22, bottom: 222, left: 16, right: 316 })

    // 1. 点击文末图片下方的 .cm-content 画布空白 -> 补单一换行且不触发 onChange
    fireTap(v.contentDOM, 180, 290)
    expect(v.state.doc.toString()).toBe('![solo](local:///solo.png)\n')
    expect(v.state.selection.main.head).toBe(v.state.doc.line(2).from)
    expect(onChange).not.toHaveBeenCalled()

    // 再次点击下方画布空白：幂等，不再追加多余空行
    const nextImg = v.contentDOM.querySelector('.cm-image-container') as HTMLElement
    const nextImgLine = nextImg.closest('.cm-line') as HTMLElement
    mockRect(nextImgLine, { top: 16, bottom: 228, left: 16, right: 360 })
    mockRect(nextImg, { top: 22, bottom: 222, left: 16, right: 316 })
    fireTap(v.contentDOM, 180, 310)
    expect(v.state.doc.toString()).toBe('![solo](local:///solo.png)\n')
    expect(v.state.selection.main.head).toBe(v.state.doc.line(2).from)

    // 2. 点击文首图片上方边缘 -> 在顶部补单一空行并落光标在行 1，且仍不误标脏
    fireTap(nextImgLine, 180, 18)
    expect(v.state.doc.toString()).toBe('\n![solo](local:///solo.png)\n')
    expect(v.state.selection.main.head).toBe(0)
    expect(onChange).not.toHaveBeenCalled()
  })

  it('inserts a single editable line between two adjacent standalone images', () => {
    const onChange = vi.fn()
    const v = mountTouchEditor('![first](local:///a.png)\n![second](local:///b.png)', { onChange })
    onChange.mockClear()
    const containers = [...v.contentDOM.querySelectorAll('.cm-image-container')] as HTMLElement[]
    expect(containers).toHaveLength(2)

    const line1 = containers[0]!.closest('.cm-line') as HTMLElement
    const line2 = containers[1]!.closest('.cm-line') as HTMLElement
    mockRect(line1, { top: 10, bottom: 222, left: 16, right: 360 })
    mockRect(containers[0]!, { top: 16, bottom: 216, left: 16, right: 316 })
    mockRect(line2, { top: 222, bottom: 434, left: 16, right: 360 })
    mockRect(containers[1]!, { top: 228, bottom: 428, left: 16, right: 316 })

    // 点击第一张图底部边缘（两图之间）
    fireTap(line1, 180, 219)
    expect(v.state.doc.toString()).toBe('![first](local:///a.png)\n\n![second](local:///b.png)')
    expect(v.state.selection.main.head).toBe(v.state.doc.line(2).from)
    expect(onChange).not.toHaveBeenCalled()
  })

  it('preserves image preview on img tap and ignores pan and long press gestures', () => {
    vi.useFakeTimers()
    const onPreview = vi.fn()
    const v = mountTouchEditor('上方\n![sample](local:///sample.png)\n下方', { onPreview })
    const lines = [...v.contentDOM.querySelectorAll('.cm-line')] as HTMLElement[]
    const imgContainer = v.contentDOM.querySelector('.cm-image-container') as HTMLElement
    const img = imgContainer.querySelector('img.cm-image-resizable') as HTMLImageElement

    mockRect(lines[0]!, { top: 20, bottom: 42, left: 16, right: 360 })
    mockRect(lines[1]!, { top: 42, bottom: 254, left: 16, right: 360 })
    mockRect(imgContainer, { top: 48, bottom: 248, left: 16, right: 316 })
    mockRect(lines[2]!, { top: 254, bottom: 276, left: 16, right: 360 })

    // 先把光标固定在末尾
    const endPos = v.state.doc.length
    v.dispatch({ selection: { anchor: endPos, head: endPos } })

    // 1. 点击图片本体 img：不抢光标，正常触发大图预览
    fireTap(img, 120, 120, { withMouse: true })
    expect(onPreview).toHaveBeenCalledWith('local:///sample.png')
    expect(v.state.selection.main.head).toBe(endPos)

    // 2. 滑动手势（位移 >= 10px）：不抢光标
    fireTap(lines[1]!, 120, 45, { moveTo: { x: 120, y: 80 } })
    expect(v.state.selection.main.head).toBe(endPos)

    // 3. 长按手势（>= 480ms）：不抢光标（保留系统选词）
    fireTap(lines[0]!, 80, 30, { durationMs: 520 })
    expect(v.state.selection.main.head).toBe(endPos)
  })

  it('restores caret on click if browser synthesized mousedown pulls selection back onto image line', () => {
    const v = mountTouchEditor('上面的文字\n![sample](local:///sample.png)\n下面的文字')
    const lines = [...v.contentDOM.querySelectorAll('.cm-line')] as HTMLElement[]
    const imgContainer = v.contentDOM.querySelector('.cm-image-container') as HTMLElement

    mockRect(lines[0]!, { top: 20, bottom: 42, left: 16, right: 360 })
    mockRect(lines[1]!, { top: 42, bottom: 254, left: 16, right: 360 })
    mockRect(imgContainer, { top: 48, bottom: 248, left: 16, right: 316 })
    mockRect(lines[2]!, { top: 254, bottom: 276, left: 16, right: 360 })

    const focusSpy = vi.spyOn(v, 'focus')

    // 模拟首次未聚焦态点击图片上边缘：touchend 落到 line 1 末尾，且放行 mousedown 唤起键盘
    const startTouch = touchPoint(lines[1]!, 180, 45)
    lines[1]!.dispatchEvent(
      new TouchEvent('touchstart', {
        bubbles: true,
        cancelable: true,
        touches: [startTouch],
        changedTouches: [startTouch]
      })
    )
    lines[1]!.dispatchEvent(
      new TouchEvent('touchend', {
        bubbles: true,
        cancelable: true,
        touches: [],
        changedTouches: [startTouch]
      })
    )
    const expectedPos = v.state.doc.line(1).to
    expect(v.state.selection.main.head).toBe(expectedPos)
    expect(focusSpy).toHaveBeenCalled()

    // 模拟浏览器合成 mousedown 意外把选区拉回图片行
    const md = new MouseEvent('mousedown', {
      bubbles: true,
      cancelable: true,
      clientX: 180,
      clientY: 45
    })
    lines[1]!.dispatchEvent(md)
    expect(md.defaultPrevented).toBe(false)
    v.dispatch({ selection: { anchor: v.state.doc.line(2).from, head: v.state.doc.line(2).from } })
    expect(v.state.selection.main.head).toBe(v.state.doc.line(2).from)

    // 随后 click 触发漂移校验，自动恢复到 line 1
    lines[1]!.dispatchEvent(
      new MouseEvent('click', { bubbles: true, cancelable: true, clientX: 180, clientY: 45 })
    )
    expect(v.state.selection.main.head).toBe(expectedPos)
  })

  it('prevents synthesized mousedown on uneditable image container outside img', () => {
    const v = mountTouchEditor('前文\n![sample](local:///sample.png)\n后文')
    const lines = [...v.contentDOM.querySelectorAll('.cm-line')] as HTMLElement[]
    const imgContainer = v.contentDOM.querySelector('.cm-image-container') as HTMLElement

    mockRect(lines[0]!, { top: 20, bottom: 42, left: 16, right: 360 })
    mockRect(lines[1]!, { top: 42, bottom: 254, left: 16, right: 360 })
    mockRect(imgContainer, { top: 48, bottom: 248, left: 16, right: 316 })
    mockRect(lines[2]!, { top: 254, bottom: 276, left: 16, right: 360 })

    // posAtCoords 返回 null 时应降级到下一行行首
    vi.spyOn(v, 'posAtCoords').mockReturnValue(null)

    const { mouseDownPrevented } = fireTap(imgContainer, 200, 246, { withMouse: true })
    expect(mouseDownPrevented).toBe(true)
    expect(v.state.selection.main.head).toBe(v.state.doc.line(3).from)
  })

  it('tapping upper image while browsing multi-image diary ending with an image only previews without focusing, scrolling, or appending newline after bottom image', () => {
    const onPreview = vi.fn()
    const onChange = vi.fn()
    const onImageTap = vi.fn()
    const initialDoc = [
      '#旅行',
      '上午在海边散步。',
      '![top](local:///sample-top.png)',
      '下午去了博物馆参观展览。',
      '![bottom](local:///sample-bottom.png)'
    ].join('\n')

    const v = mountTouchEditor(initialDoc, { onPreview, onChange, onImageTap })
    onChange.mockClear()

    // 模拟 mountEditor 初始将选区放在文末（最底部图片末尾），但编辑器处于未聚焦浏览态
    const docLength = v.state.doc.length
    v.dispatch({
      selection: { anchor: docLength, head: docLength },
      scrollIntoView: false
    })
    expect(v.hasFocus).toBe(false)

    const containers = [...v.contentDOM.querySelectorAll('.cm-image-container')] as HTMLElement[]
    expect(containers).toHaveLength(2)
    expect(containers[0]!.contentEditable).toBe('false')
    expect(containers[1]!.contentEditable).toBe('false')

    const topImg = containers[0]!.querySelector('img.cm-image-resizable') as HTMLImageElement
    const topLine = containers[0]!.closest('.cm-line') as HTMLElement
    const bottomLine = containers[1]!.closest('.cm-line') as HTMLElement

    mockRect(v.scrollDOM, { top: 0, bottom: 640, left: 0, right: 390 })
    mockRect(topLine, { top: 60, bottom: 272, left: 16, right: 360 })
    mockRect(containers[0]!, { top: 66, bottom: 266, left: 16, right: 316 })
    mockRect(topImg, { top: 66, bottom: 266, left: 16, right: 316 })
    // 底部图片远在当前浏览视口下方
    mockRect(bottomLine, { top: 1100, bottom: 1312, left: 16, right: 360 })
    mockRect(containers[1]!, { top: 1106, bottom: 1306, left: 16, right: 316 })

    const focusSpy = vi.spyOn(v, 'focus')
    v.scrollDOM.scrollTop = 0

    const { mouseDownPrevented, touchEndPrevented } = fireTap(topImg, 150, 150, {
      withMouse: true
    })

    // 1) 纯净触发一次大图预览
    expect(onPreview).toHaveBeenCalledTimes(1)
    expect(onPreview).toHaveBeenCalledWith('local:///sample-top.png')
    expect(onImageTap).not.toHaveBeenCalled()

    // 2) 文档内容零修改，绝不在最下面那张图片后面插入 \n
    expect(v.state.doc.toString()).toBe(initialDoc)
    expect(onChange).not.toHaveBeenCalled()

    // 3) touchend 与合成 mousedown 均被拦截默认聚焦，不抢焦点、不滚向文末
    expect(touchEndPrevented).toBe(true)
    expect(mouseDownPrevented).toBe(true)
    expect(focusSpy).not.toHaveBeenCalled()
    expect(v.hasFocus).toBe(false)
    expect(v.scrollDOM.scrollTop).toBe(0)
  })

  it('never inserts trailing newline if viewport scrolls during touch or when tapping unresolved/errored/placeholder images', () => {
    const onPreview = vi.fn()
    const onChange = vi.fn()
    const onImageTap = vi.fn()
    const resolveUrl = vi.fn((url: string) => url)
    const initialDoc = '![pending](attachment/pending.png)\n![last](local:///sample-last.png)'

    const v = mountTouchEditor(initialDoc, {
      onPreview,
      onChange,
      onImageTap,
      resolveAttachmentUrl: resolveUrl
    })
    onChange.mockClear()
    resolveUrl.mockClear()

    const containers = [...v.contentDOM.querySelectorAll('.cm-image-container')] as HTMLElement[]
    expect(containers).toHaveLength(2)
    const pendingImg = containers[0]!.querySelector('img.cm-image-resizable') as HTMLImageElement
    const lastImg = containers[1]!.querySelector('img.cm-image-resizable') as HTMLImageElement

    mockRect(v.scrollDOM, { top: 0, bottom: 500, left: 0, right: 390 })
    mockRect(containers[0]!, { top: 20, bottom: 220, left: 16, right: 316 })
    mockRect(pendingImg, { top: 20, bottom: 220, left: 16, right: 316 })
    mockRect(containers[1]!, { top: 240, bottom: 440, left: 16, right: 316 })
    mockRect(lastImg, { top: 240, bottom: 440, left: 16, right: 316 })

    const focusSpy = vi.spyOn(v, 'focus')

    // 1) 点击尚未解析完成的图片：重试解析 URL，绝不调用 onImageTap 抢焦点，也不插换行
    fireTap(pendingImg, 120, 120, { withMouse: true })
    expect(onImageTap).not.toHaveBeenCalled()
    expect(onPreview).not.toHaveBeenCalled()
    expect(resolveUrl).toHaveBeenCalledWith('attachment/pending.png')
    expect(focusSpy).not.toHaveBeenCalled()
    expect(v.state.doc.toString()).toBe(initialDoc)

    // 2) 点击加载失败的图片：原地重设 pending 重试加载，不弹破损预览，也不插换行
    lastImg.dataset.imageLoadState = 'error'
    fireTap(lastImg, 120, 320, { withMouse: true })
    expect(lastImg.dataset.imageLoadState).toBe('pending')
    expect(onPreview).not.toHaveBeenCalled()
    expect(v.state.doc.toString()).toBe(initialDoc)

    // 3) 点击图片容器腹地（例如图片未撑开或占位态）：不插换行且阻止合成 mousedown 聚焦
    const placeholderDom = new ImagePlaceholderWidget(300, 'ph').toDOM()
    expect(placeholderDom.contentEditable).toBe('false')
    placeholderDom.remove()

    const { mouseDownPrevented } = fireTap(containers[1]!, 150, 340, { withMouse: true })
    expect(mouseDownPrevented).toBe(true)
    expect(v.state.doc.toString()).toBe(initialDoc)

    // 4) 模拟 touchstart -> touchend 期间视口发生滚动并跳到底部：拒绝用错位后的坐标命中 lastImage 插换行
    v.scrollDOM.scrollTop = 0
    const startTouch = touchPoint(v.contentDOM, 180, 460)
    v.contentDOM.dispatchEvent(
      new TouchEvent('touchstart', {
        bubbles: true,
        cancelable: true,
        touches: [startTouch],
        changedTouches: [startTouch]
      })
    )
    v.scrollDOM.scrollTop = 320
    v.contentDOM.dispatchEvent(
      new TouchEvent('touchend', {
        bubbles: true,
        cancelable: true,
        touches: [],
        changedTouches: [startTouch]
      })
    )
    expect(v.state.doc.toString()).toBe(initialDoc)
    expect(onChange).not.toHaveBeenCalled()

    // 5) 尖括号带空格图片路径同样被识别为独立图片行
    expect(isStandaloneImageLineText('![photo](<attachment/my photo.png> | 320)')).toBe(true)
  })

  it('preserves 600ms long-press image delete without opening preview or inserting newline on release', () => {
    vi.useFakeTimers()
    const onPreview = vi.fn()
    const onImageAction = vi.fn()
    const initialDoc = '前文\n![bottom](local:///sample-bottom.png)'
    const v = mountTouchEditor(initialDoc, { onPreview, onImageAction })

    const container = v.contentDOM.querySelector('.cm-image-container') as HTMLElement
    const img = container.querySelector('img.cm-image-resizable') as HTMLImageElement
    mockRect(container, { top: 40, bottom: 240, left: 16, right: 316 })
    mockRect(img, { top: 40, bottom: 240, left: 16, right: 316 })

    const { touchEndPrevented, mouseDownPrevented } = fireTap(img, 120, 120, {
      durationMs: 620,
      withMouse: true
    })

    expect(onImageAction).toHaveBeenCalledTimes(1)
    expect(onImageAction.mock.calls[0]?.[0]).toBe('delete')
    expect(onPreview).not.toHaveBeenCalled()
    expect(touchEndPrevented).toBe(true)
    expect(mouseDownPrevented).toBe(true)
    expect(v.state.doc.toString()).toBe(initialDoc)
  })
})
