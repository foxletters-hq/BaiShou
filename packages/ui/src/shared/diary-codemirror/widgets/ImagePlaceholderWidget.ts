import i18n from 'i18next'
import { WidgetType } from '@codemirror/view'
import { IMAGE_SIZE_CONFIG } from '../utils/image-utils'
import { resolveBlockImageCaretCoords } from './image-widget-chrome'

const boundPlaceholders = new WeakMap<HTMLElement, ImagePlaceholderWidget>()

/** 视口外图片的轻量占位，避免一次性创建大量 ImageWidget 与解码任务 */
export class ImagePlaceholderWidget extends WidgetType {
  private dom: HTMLElement | null = null

  constructor(
    private width: number | undefined,
    private alt: string,
    private armedForDelete: boolean = false
  ) {
    super()
  }

  eq(other: ImagePlaceholderWidget): boolean {
    const current =
      this.dom && this.dom.isConnected ? (boundPlaceholders.get(this.dom) ?? this) : this
    return (
      current.width === other.width &&
      current.alt === other.alt &&
      current.armedForDelete === other.armedForDelete
    )
  }

  override updateDOM(dom: HTMLElement): boolean {
    this.dom = dom
    boundPlaceholders.set(dom, this)
    dom.classList.toggle('cm-image-delete-armed', this.armedForDelete)
    if (this.width) {
      dom.style.width = `${this.width}px`
      dom.style.maxWidth = '100%'
    } else {
      dom.style.width = ''
      dom.style.maxWidth = `${IMAGE_SIZE_CONFIG.defaultDisplayWidth}px`
    }
    return true
  }

  toDOM(): HTMLElement {
    const el = document.createElement('div')
    this.dom = el
    boundPlaceholders.set(el, this)
    el.contentEditable = 'false'
    el.className = this.armedForDelete
      ? 'cm-image-placeholder cm-image-delete-armed'
      : 'cm-image-placeholder'
    el.setAttribute('role', 'img')
    el.setAttribute(
      'aria-label',
      this.alt ||
        i18n.t(
          'auto.packages.ui.src.shared.diary.codemirror.widgets.ImagePlaceholderWidget.L21',
          '图片'
        )
    )
    if (this.width) {
      el.style.width = `${this.width}px`
      el.style.maxWidth = '100%'
    } else {
      el.style.maxWidth = `${IMAGE_SIZE_CONFIG.defaultDisplayWidth}px`
    }
    return el
  }

  override coordsAt(dom: HTMLElement, pos: number) {
    return resolveBlockImageCaretCoords(dom, pos)
  }

  ignoreEvent(): boolean {
    return false
  }
}
