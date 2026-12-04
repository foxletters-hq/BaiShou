import { afterEach, describe, expect, it } from 'vitest'
import { createDiaryCodeMirror } from '../createDiaryCodeMirror'
import { buildImageMarkdown, parseImageMarkdown } from '../utils/image-utils'
import { ImagePlaceholderWidget } from '../widgets/ImagePlaceholderWidget'
import { ImageWidget } from '../widgets/ImageWidget'
import type { EditorView } from '@codemirror/view'

function makeWidget(width: number, from = 0, to = 20) {
  return new ImageWidget('local:///a.png', 'a', width, from, to, false, 'attachment/a.png', {
    resolveAttachmentUrl: (url) => url,
    interactionMode: 'mouse'
  })
}

describe('ImageWidget width updates', () => {
  let parent: HTMLDivElement
  let view: EditorView | null = null

  afterEach(() => {
    view?.destroy()
    parent?.remove()
    view = null
  })

  it('reuses the loaded img element and updates width in place', () => {
    const previous = makeWidget(300)
    const dom = previous.toDOM()
    const img = dom.querySelector('img')

    const next = makeWidget(420, 2, 22)
    expect(next.eq(previous)).toBe(false)
    expect(next.updateDOM(dom)).toBe(true)

    expect(dom.style.width).toBe('420px')
    expect(dom.querySelector('img')).toBe(img)

    dom.remove()
  })

  it('keeps the same img element when the markdown width is rewritten', () => {
    parent = document.createElement('div')
    document.body.appendChild(parent)
    view = createDiaryCodeMirror(parent, {
      content: '![a](local:///a.png | 300)\n',
      platform: {
        resolveAttachmentUrl: (url) => url,
        interactionMode: 'mouse',
        scrollMode: 'viewport'
      }
    })

    const before = parent.querySelector('.cm-image-resizable')
    expect(before).not.toBeNull()

    const parsed = parseImageMarkdown(view.state.doc.toString())
    expect(parsed).not.toBeNull()
    view.dispatch({
      changes: {
        from: parsed!.from,
        to: parsed!.to,
        insert: buildImageMarkdown(parsed!.alt, parsed!.src, 420)
      }
    })

    const after = parent.querySelector('.cm-image-resizable')
    expect(after).toBe(before)
    const container = parent.querySelector('.cm-image-container') as HTMLElement
    expect(container.style.width).toBe('420px')
  })

  it('reuses detached DOM and img across destroy and toDOM when scrolling out and back into viewport', () => {
    const first = new ImageWidget(
      'local:///scroll-pool.png',
      'scroll',
      300,
      0,
      30,
      false,
      'attachment/scroll-pool.png',
      {
        resolveAttachmentUrl: (url) => url,
        interactionMode: 'mouse'
      }
    )
    const dom = first.toDOM()
    const img = dom.querySelector('img')
    Object.defineProperty(dom, 'offsetHeight', { value: 275, configurable: true })

    // Simulate CodeMirror unmounting the widget when scrolled past viewport margin
    first.destroy(dom)
    dom.remove()

    const remounted = new ImageWidget(
      'local:///scroll-pool.png',
      'scroll',
      340,
      0,
      30,
      false,
      'attachment/scroll-pool.png',
      {
        resolveAttachmentUrl: (url) => url,
        interactionMode: 'mouse'
      }
    )
    expect(remounted.estimatedHeight).toBe(275)

    const nextDom = remounted.toDOM()
    expect(nextDom).toBe(dom)
    expect(nextDom.querySelector('img')).toBe(img)
    expect(nextDom.style.width).toBe('340px')
  })

  it('reports single-line caret coords at top before image and bottom after image', () => {
    const widget = makeWidget(320, 0, 22)
    const dom = widget.toDOM()
    dom.style.lineHeight = '24px'
    dom.getBoundingClientRect = () =>
      ({
        left: 16,
        right: 336,
        top: 200,
        bottom: 620,
        width: 320,
        height: 420,
        x: 16,
        y: 200,
        toJSON: () => ({})
      }) as DOMRect

    const beforeCoords = widget.coordsAt(dom, 0)
    expect(beforeCoords).toEqual({
      left: 16,
      right: 16,
      top: 200,
      bottom: 224
    })

    const afterCoords = widget.coordsAt(dom, 22)
    expect(afterCoords).toEqual({
      left: 16,
      right: 16,
      top: 596,
      bottom: 620
    })

    const placeholder = new ImagePlaceholderWidget(320, 'sample')
    const placeholderDom = placeholder.toDOM()
    placeholderDom.style.lineHeight = '24px'
    placeholderDom.getBoundingClientRect = dom.getBoundingClientRect
    expect(placeholder.coordsAt(placeholderDom, 0)).toEqual({
      left: 16,
      right: 16,
      top: 200,
      bottom: 224
    })
    expect(placeholder.coordsAt(placeholderDom, 10)).toEqual({
      left: 16,
      right: 16,
      top: 596,
      bottom: 620
    })

    const detached = makeWidget(320, 0, 22).toDOM()
    detached.getBoundingClientRect = () =>
      ({
        left: 0,
        right: 0,
        top: 0,
        bottom: 0,
        width: 0,
        height: 0,
        x: 0,
        y: 0,
        toJSON: () => ({})
      }) as DOMRect
    expect(widget.coordsAt(detached, 0)).toBeNull()

    dom.remove()
    placeholderDom.remove()
    detached.remove()
  })

  it('uses single-line top/bottom coords through EditorView.coordsAtPos for an image line', () => {
    parent = document.createElement('div')
    document.body.appendChild(parent)
    const markdown = '![sample](local:///sample.png)\n'
    view = createDiaryCodeMirror(parent, {
      content: markdown,
      platform: {
        resolveAttachmentUrl: (url) => url,
        interactionMode: 'touch',
        scrollMode: 'viewport'
      }
    })

    const container = parent.querySelector('.cm-image-container') as HTMLElement | null
    expect(container).not.toBeNull()
    const lineEl = container!.parentElement as HTMLElement
    lineEl.style.lineHeight = '24px'
    container!.getBoundingClientRect = () =>
      ({
        left: 20,
        right: 340,
        top: 120,
        bottom: 520,
        width: 320,
        height: 400,
        x: 20,
        y: 120,
        toJSON: () => ({})
      }) as DOMRect

    const imageLine = view.state.doc.line(1)
    const topCoords = view.coordsAtPos(imageLine.from, 1)
    expect(topCoords).toEqual({
      left: 20,
      right: 20,
      top: 120,
      bottom: 144
    })

    const bottomCoords = view.coordsAtPos(imageLine.to, 1)
    expect(bottomCoords).toEqual({
      left: 20,
      right: 20,
      top: 496,
      bottom: 520
    })
  })
})
