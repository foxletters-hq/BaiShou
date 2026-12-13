import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { EditorView } from '@codemirror/view'
import { createDiaryCodeMirror } from '../createDiaryCodeMirror'
import {
  insertHorizontalRule,
  insertTimestampHeading,
  toggleLinePrefix
} from '../extensions/keymap'
import {
  setImageActionCallback,
  setUpdateImageWidthCallback,
  type ImageAction
} from '../extensions/effects'
import { editorThemeBase } from '../theme/editor-theme-base'
import { editorThemeMarkdown } from '../theme/editor-theme-markdown'
import { ImageWidget } from '../widgets/ImageWidget'

function parseEm(val: string): number {
  return parseFloat(val.replace('em', ''))
}

const TEST_MOUSE_PLATFORM = {
  resolveAttachmentUrl: (url: string) => url,
  interactionMode: 'mouse' as const
}

describe('Diary CodeMirror UX & typography polish', () => {
  let parent: HTMLDivElement | null = null
  let view: EditorView | null = null

  afterEach(() => {
    setImageActionCallback(null)
    setUpdateImageWidthCallback(() => {})
    view?.destroy()
    parent?.remove()
    view = null
    parent = null
  })

  it('establishes strictly monotonic H1 > H2 > H3 > H4 > H5 > H6 heading scale and 1.75 body lineHeight', () => {
    expect(editorThemeBase['&.cm-editor'].lineHeight).toBe('1.75')

    const sizes = [
      editorThemeBase['.cm-line.cm-rendered-h1'].fontSize,
      editorThemeBase['.cm-line.cm-rendered-h2'].fontSize,
      editorThemeBase['.cm-line.cm-rendered-h3'].fontSize,
      editorThemeBase['.cm-line.cm-rendered-h4'].fontSize,
      editorThemeBase['.cm-line.cm-rendered-h5'].fontSize,
      editorThemeBase['.cm-line.cm-rendered-h6'].fontSize
    ].map(parseEm)

    for (let i = 0; i < sizes.length - 1; i += 1) {
      expect(sizes[i]!).toBeGreaterThan(sizes[i + 1]!)
    }

    const h5Rule = editorThemeBase['.cm-line.cm-rendered-h5']
    expect(h5Rule.fontVariantNumeric).toBe('tabular-nums')
    expect(h5Rule.color).toContain('--color-primary')
  })

  it('inserts ##### HH:mm timestamp block cleanly with automatic blank line separation', () => {
    parent = document.createElement('div')
    document.body.appendChild(parent)
    view = createDiaryCodeMirror(parent, {
      content: '#日常\n早上喝了手冲咖啡。',
      platform: TEST_MOUSE_PLATFORM
    })

    const endPos = view.state.doc.length
    view.dispatch({ selection: { anchor: endPos } })

    const fixedDate = new Date(2026, 10, 12, 9, 5, 0)
    insertTimestampHeading(view, fixedDate)

    const docText = view.state.doc.toString()
    expect(docText).toBe('#日常\n早上喝了手冲咖啡。\n\n##### 09:05\n')
    expect(view.state.selection.main.head).toBe(docText.length)
  })

  it('inserts horizontal rule with guaranteed blank line before so preceding text never becomes Setext H2', () => {
    parent = document.createElement('div')
    document.body.appendChild(parent)
    view = createDiaryCodeMirror(parent, {
      content: '第一段文字',
      platform: TEST_MOUSE_PLATFORM
    })

    view.dispatch({ selection: { anchor: view.state.doc.length } })
    insertHorizontalRule(view)

    expect(view.state.doc.toString()).toBe('第一段文字\n\n---\n')
  })

  it('toggles todo list and swaps between bullet, ordered, and todo markers without stacking', () => {
    parent = document.createElement('div')
    document.body.appendChild(parent)
    view = createDiaryCodeMirror(parent, {
      content: '买牛奶',
      platform: TEST_MOUSE_PLATFORM
    })

    toggleLinePrefix(view, '- ')
    expect(view.state.doc.toString()).toBe('- 买牛奶')

    toggleLinePrefix(view, '1. ')
    expect(view.state.doc.toString()).toBe('1. 买牛奶')

    toggleLinePrefix(view, '- [ ] ')
    expect(view.state.doc.toString()).toBe('- [ ] 买牛奶')

    toggleLinePrefix(view, '- [ ] ')
    expect(view.state.doc.toString()).toBe('买牛奶')
  })

  it('renders upgraded floating image action bar and flips below on line 1 to prevent top clipping', () => {
    const previewSpy = vi.fn()
    const actionSpy = vi.fn<(action: ImageAction, from: number, to: number, src: string) => void>()
    const widthSpy = vi.fn<(from: number, to: number, newWidth: number) => void>()

    setImageActionCallback(actionSpy)
    setUpdateImageWidthCallback(widthSpy)

    const widget = new ImageWidget(
      'local:///photo.png',
      'photo',
      undefined,
      0,
      30,
      false,
      'attachment/photo.png',
      {
        resolveAttachmentUrl: (url) => url,
        interactionMode: 'mouse',
        onExternalImagePreview: previewSpy
      }
    )

    const dom = widget.toDOM()
    document.body.appendChild(dom)

    const img = dom.querySelector('img.cm-image-resizable') as HTMLImageElement
    img.click()

    const bar = dom.querySelector('.cm-image-link-bar') as HTMLElement
    expect(bar).not.toBeNull()
    expect(bar.style.display).toBe('flex')
    expect(bar.classList.contains('cm-image-link-bar--below')).toBe(true)

    const previewBtn = bar.querySelector('[data-image-action="preview"]') as HTMLButtonElement
    previewBtn.click()
    expect(previewSpy).toHaveBeenCalledWith('local:///photo.png')

    const halfWidthBtn = bar.querySelector('[data-width-ratio="0.5"]') as HTMLButtonElement
    halfWidthBtn.click()
    expect(widthSpy).toHaveBeenCalledTimes(1)
    expect(widthSpy.mock.calls[0]?.[2]).toBeGreaterThan(200)

    const removeBtn = bar.querySelector('[data-image-action="remove"]') as HTMLButtonElement
    removeBtn.click()
    expect(actionSpy).toHaveBeenCalledWith('removeMarkdown', 0, 30, 'local:///photo.png')

    dom.remove()
  })

  it('uses inline-block + bottom alignment for shared image containers & placeholders to prevent ghost line boxes on desktop and mobile', () => {
    const imgContainerRule = editorThemeMarkdown['.cm-image-container']
    const imgPlaceholderRule = editorThemeMarkdown['.cm-image-placeholder']
    const widgetBufferRule =
      editorThemeMarkdown[
        '& .cm-line:has(.cm-image-container, .cm-image-placeholder) > .cm-widgetBuffer'
      ]

    expect(imgContainerRule.display).toBe('inline-block')
    expect(imgContainerRule.display).not.toBe('block')
    expect(imgContainerRule.verticalAlign).toBe('bottom')
    expect(imgContainerRule.margin).toBe('var(--spacing-xs-plus, 6px) 0')

    expect(imgPlaceholderRule.display).toBe('inline-block')
    expect(imgPlaceholderRule.display).not.toBe('block')
    expect(imgPlaceholderRule.verticalAlign).toBe('bottom')
    expect(imgPlaceholderRule.margin).toBe('var(--spacing-xs-plus, 6px) 0')

    expect(widgetBufferRule).toEqual({
      height: '1em',
      verticalAlign: 'bottom'
    })

    const here = dirname(fileURLToPath(import.meta.url))
    const overlaysCss = readFileSync(
      join(here, '../../../desktop/DiaryEditor/DiaryEditorOverlays.css'),
      'utf8'
    )
    const overlaysContainerBlock = overlaysCss.match(/\.cm-image-container\s*\{[^}]*\}/s)?.[0] ?? ''
    expect(overlaysContainerBlock).toContain('display: inline-block;')
    expect(overlaysContainerBlock).toContain('vertical-align: bottom;')
    expect(overlaysContainerBlock).toContain('margin: var(--spacing-xs-plus) 0;')
    expect(overlaysContainerBlock).not.toContain('display: block')

    const mobileThemeSrc = readFileSync(join(here, '../theme/editor-theme-mobile.ts'), 'utf8')
    expect(mobileThemeSrc).not.toContain("'.cm-image-container'")
    expect(mobileThemeSrc).not.toContain("'.cm-image-placeholder'")
    expect(mobileThemeSrc).not.toContain('.cm-widgetBuffer')

    // Verify mounted desktop editor renders standalone & inline images with widget buffers and floating chrome intact
    parent = document.createElement('div')
    document.body.appendChild(parent)
    view = createDiaryCodeMirror(parent, {
      content: '![solo](local:///solo.png)\n下一行正文\n前文 ![inline](local:///inline.png) 后文',
      platform: TEST_MOUSE_PLATFORM
    })

    const lines = [...view.contentDOM.querySelectorAll('.cm-line')]
    expect(lines).toHaveLength(3)
    expect(lines[0]!.querySelector('.cm-image-container')).not.toBeNull()
    expect(lines[0]!.querySelectorAll('.cm-widgetBuffer').length).toBeGreaterThan(0)
    expect(lines[1]!.textContent).toBe('下一行正文')
    expect(lines[2]!.querySelector('.cm-image-container')).not.toBeNull()
    expect(lines[2]!.textContent).toContain('前文')
    expect(lines[2]!.textContent).toContain('后文')
  })
})
