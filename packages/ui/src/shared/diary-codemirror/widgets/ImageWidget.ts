import { WidgetType } from '@codemirror/view'
import { IMAGE_SIZE_CONFIG } from '../utils/image-utils'
import {
  appendLocalImageRetryParam,
  isResolvedDiaryImageSrc
} from '../utils/diary-attachment-url.util'
import { invokeImageAction, invokeUpdateImageWidth, type ImageAction } from '../extensions/effects'
import type { DiaryCmPlatform } from '../types'
import {
  createImageActionBarDom,
  resolveBlockImageCaretCoords,
  resolveImagePresetWidth,
  syncImageActionBarDom,
  updateImageActionBarPlacement,
  type ImageChromeActionHandlers
} from './image-widget-chrome'
import { bindImageWidgetEvents, type ImageWidgetEventContext } from './image-widget-events'

/** 复用 DOM 时保留绑定了事件监听的实例，宽度变化或视口重挂载时原地更新、不重建图片 */
const boundWidgets = new WeakMap<HTMLElement, ImageWidget>()

const MAX_POOLED_DOM_NODES = 64
const detachedDomPool = new Map<string, HTMLElement[]>()
const measuredHeightBySrc = new Map<string, number>()

function isResolvedImageSrc(src: string): boolean {
  return isResolvedDiaryImageSrc(src)
}

function isBrokenImageDom(dom: HTMLElement): boolean {
  const img = dom.querySelector<HTMLImageElement>('img.cm-image-resizable')
  return img?.dataset.imageLoadState === 'error'
}

function evictDomFromPool(dom: HTMLElement): void {
  for (const [key, list] of detachedDomPool.entries()) {
    const idx = list.indexOf(dom)
    if (idx !== -1) {
      list.splice(idx, 1)
      if (list.length === 0) detachedDomPool.delete(key)
      return
    }
  }
}

function getTotalPooledCount(): number {
  let count = 0
  for (const list of detachedDomPool.values()) {
    count += list.length
  }
  return count
}

function releaseDomToPool(src: string, dom: HTMLElement): void {
  if (!isResolvedImageSrc(src) || isBrokenImageDom(dom)) return
  let list = detachedDomPool.get(src)
  if (!list) {
    list = []
    detachedDomPool.set(src, list)
  }
  if (list.includes(dom)) return
  while (getTotalPooledCount() >= MAX_POOLED_DOM_NODES) {
    const oldestKey = detachedDomPool.keys().next().value
    if (!oldestKey) break
    const oldestList = detachedDomPool.get(oldestKey)
    if (!oldestList || oldestList.length <= 1) {
      detachedDomPool.delete(oldestKey)
    } else {
      oldestList.shift()
    }
  }
  list.push(dom)
}

function acquireDomFromPool(src: string): HTMLElement | null {
  if (!isResolvedImageSrc(src)) return null
  const list = detachedDomPool.get(src)
  if (!list || list.length === 0) return null
  while (list.length > 0) {
    const candidate = list.pop()!
    if (!candidate.isConnected && !isBrokenImageDom(candidate)) {
      if (list.length === 0) detachedDomPool.delete(src)
      return candidate
    }
  }
  detachedDomPool.delete(src)
  return null
}

export class ImageWidget extends WidgetType {
  private container: HTMLElement | null = null
  private resizeHandle: HTMLElement | null = null
  private linkBar: HTMLElement | null = null
  private outsideClickHandler: ((e: MouseEvent) => void) | null = null

  constructor(
    private src: string,
    private alt: string,
    private width: number | undefined,
    private imageFrom: number | undefined,
    private imageTo: number | undefined,
    private showLinkBar: boolean = false,
    private srcRaw: string = '',
    private platform?: DiaryCmPlatform,
    private armedForDelete: boolean = false,
    private refreshEpoch: number = 0
  ) {
    super()
  }

  override get estimatedHeight(): number {
    return measuredHeightBySrc.get(this.src) ?? 220
  }

  eq(other: ImageWidget): boolean {
    const current =
      this.container && this.container.isConnected
        ? (boundWidgets.get(this.container) ?? this)
        : this
    return (
      current.src === other.src &&
      current.alt === other.alt &&
      current.width === other.width &&
      current.imageFrom === other.imageFrom &&
      current.imageTo === other.imageTo &&
      current.showLinkBar === other.showLinkBar &&
      current.armedForDelete === other.armedForDelete &&
      current.refreshEpoch === other.refreshEpoch
    )
  }

  private resolveChromeHandlers(container: HTMLElement): ImageChromeActionHandlers {
    const active = boundWidgets.get(container) ?? this
    return {
      onPreview: () => {
        active.platform?.onExternalImagePreview?.(active.src)
      },
      onSelectWidthRatio: (ratio) => {
        const targetWidth = resolveImagePresetWidth(container, ratio)
        container.style.width = `${targetWidth}px`
        container.style.maxWidth = '100%'
        container.classList.remove('cm-image-container--unsized')
        active.width = targetWidth
        if (active.linkBar) {
          syncImageActionBarDom(container, active.linkBar, {
            show: true,
            src: active.src,
            width: targetWidth,
            imageFrom: active.imageFrom
          })
        }
        active.commitWidth(targetWidth)
      },
      onOpenFolder: () => {
        active.runImageAction('open')
      },
      onRemoveMarkdown: () => {
        const linkBar = container.querySelector<HTMLElement>('.cm-image-link-bar')
        if (linkBar) linkBar.style.display = 'none'
        container.classList.remove('cm-image-active')
        active.runImageAction('removeMarkdown')
      },
      onContextAction: (action) => {
        active.runImageAction(action)
      }
    }
  }

  private syncDomState(dom: HTMLElement, isExplicitRefresh = false): void {
    this.container = dom
    dom.contentEditable = 'false'
    this.linkBar = dom.querySelector<HTMLElement>('.cm-image-link-bar')
    this.resizeHandle = dom.querySelector<HTMLElement>('.cm-image-resize-handle')

    if (this.linkBar) {
      syncImageActionBarDom(dom, this.linkBar, {
        show: this.showLinkBar,
        src: this.src,
        width: this.width,
        imageFrom: this.imageFrom
      })
    }
    dom.classList.toggle('cm-image-active', this.showLinkBar)
    dom.classList.toggle('cm-image-delete-armed', this.armedForDelete)
    if (this.imageFrom !== undefined) {
      dom.dataset.imageFrom = String(this.imageFrom)
    } else {
      delete dom.dataset.imageFrom
    }
    if (this.imageTo !== undefined) {
      dom.dataset.imageTo = String(this.imageTo)
    } else {
      delete dom.dataset.imageTo
    }

    const img = dom.querySelector<HTMLImageElement>('img.cm-image-resizable')
    if (img) {
      img.alt = this.alt
      if (isResolvedImageSrc(this.src)) {
        const prevResolved = img.getAttribute('data-resolved-src')
        const loadState = img.dataset.imageLoadState
        const srcChanged = prevResolved !== this.src
        const needsRetry = loadState === 'error' || (isExplicitRefresh && loadState !== 'loaded')
        if (srcChanged || needsRetry) {
          img.dataset.imageLoadState = 'pending'
          img.setAttribute('data-resolved-src', this.src)
          const effectiveRetryEpoch = needsRetry ? Math.max(this.refreshEpoch, 1) : 0
          img.src = appendLocalImageRetryParam(this.src, effectiveRetryEpoch)
        }
      }
    }

    this.applyContainerWidth(dom)
    boundWidgets.set(dom, this)

    if (this.showLinkBar && this.linkBar && typeof requestAnimationFrame === 'function') {
      const bar = this.linkBar
      const fromPos = this.imageFrom
      requestAnimationFrame(() => {
        if (dom.isConnected) updateImageActionBarPlacement(dom, bar, fromPos)
      })
    }
  }

  private attachOutsideClickHandler(dom: HTMLElement): void {
    if (this.outsideClickHandler) {
      document.removeEventListener('click', this.outsideClickHandler)
    }
    this.outsideClickHandler = (e: MouseEvent) => {
      if (!dom.contains(e.target as Node)) {
        const linkBar = dom.querySelector<HTMLElement>('.cm-image-link-bar')
        if (linkBar) linkBar.style.display = 'none'
        dom.classList.remove('cm-image-active')
      }
    }
    document.addEventListener('click', this.outsideClickHandler)
  }

  /**
   * 宽度或地址变化时 CodeMirror 会先判 eq 不等、再走 updateDOM。
   * 这里原地更新 DOM，复用已加载的 img，避免重建时图片短暂失去高度或重新解码。
   */
  updateDOM(dom: HTMLElement): boolean {
    const bound = boundWidgets.get(dom)
    if (!bound) return false
    if (bound.src !== this.src && isResolvedImageSrc(bound.src) && isResolvedImageSrc(this.src)) {
      return false
    }

    const isExplicitRefresh = bound.refreshEpoch !== this.refreshEpoch

    if (bound.outsideClickHandler) {
      document.removeEventListener('click', bound.outsideClickHandler)
      bound.outsideClickHandler = null
    }

    this.syncDomState(dom, isExplicitRefresh)
    this.attachOutsideClickHandler(dom)
    return true
  }

  private applyContainerWidth(container: HTMLElement): void {
    if (this.width) {
      container.style.width = `${this.width}px`
      container.style.maxWidth = '100%'
      container.classList.remove('cm-image-container--unsized')
    } else {
      container.style.width = ''
      container.classList.add('cm-image-container--unsized')
      container.style.maxWidth = `${IMAGE_SIZE_CONFIG.defaultDisplayWidth}px`
    }
  }

  toDOM(): HTMLElement {
    const pooled = acquireDomFromPool(this.src)
    if (pooled) {
      const prevBound = boundWidgets.get(pooled)
      this.syncDomState(pooled, Boolean(prevBound && prevBound.refreshEpoch !== this.refreshEpoch))
      this.attachOutsideClickHandler(pooled)
      return pooled
    }

    const container = document.createElement('div')
    container.className = 'cm-image-container'
    container.contentEditable = 'false'
    this.container = container
    this.applyContainerWidth(container)

    const cachedHeight = measuredHeightBySrc.get(this.src)
    if (cachedHeight && cachedHeight > 0) {
      container.style.minHeight = `${cachedHeight}px`
    }

    this.linkBar = createImageActionBarDom(() => this.resolveChromeHandlers(container))
    container.appendChild(this.linkBar)

    const img = document.createElement('img')
    img.alt = this.alt
    img.className = 'cm-image-resizable'
    img.draggable = false
    img.decoding = 'sync'
    img.addEventListener('load', () => {
      img.dataset.imageLoadState = 'loaded'
      container.style.minHeight = ''
      const active = boundWidgets.get(container) ?? this
      const h = container.offsetHeight || img.offsetHeight
      if (h > 0 && isResolvedImageSrc(active.src)) {
        measuredHeightBySrc.set(active.src, h)
      }
    })
    img.addEventListener('error', () => {
      img.dataset.imageLoadState = 'error'
      container.style.minHeight = ''
      evictDomFromPool(container)
      const active = boundWidgets.get(container) ?? this
      if (isResolvedImageSrc(active.src)) {
        measuredHeightBySrc.delete(active.src)
      }
    })
    if (isResolvedImageSrc(this.src)) {
      img.dataset.imageLoadState = 'pending'
      img.setAttribute('data-resolved-src', this.src)
      img.src = appendLocalImageRetryParam(this.src, this.refreshEpoch)
    }
    container.appendChild(img)

    this.resizeHandle = document.createElement('div')
    this.resizeHandle.className = 'cm-image-resize-handle'
    container.appendChild(this.resizeHandle)

    this.syncDomState(container)
    this.bindEvents(container, img, this.resizeHandle)
    this.attachOutsideClickHandler(container)

    return container
  }

  destroy(dom: HTMLElement): void {
    const active = boundWidgets.get(dom) ?? this
    const h = dom.offsetHeight
    if (h > 0 && isResolvedImageSrc(active.src)) {
      measuredHeightBySrc.set(active.src, h)
    }
    if (this.outsideClickHandler) {
      document.removeEventListener('click', this.outsideClickHandler)
      this.outsideClickHandler = null
    }
    if (active.outsideClickHandler) {
      document.removeEventListener('click', active.outsideClickHandler)
      active.outsideClickHandler = null
    }
    releaseDomToPool(active.src, dom)
  }

  private resolveEventContext(container: HTMLElement): ImageWidgetEventContext {
    const active = boundWidgets.get(container) ?? this
    return {
      src: active.src,
      srcRaw: active.srcRaw,
      width: active.width,
      imageFrom: active.imageFrom,
      platform: active.platform,
      resolveChromeHandlers: () => active.resolveChromeHandlers(container),
      runImageAction: (action) => active.runImageAction(action),
      commitWidth: (width) => active.commitWidth(width)
    }
  }

  private bindEvents(container: HTMLElement, img: HTMLImageElement, resizeHandle: HTMLElement) {
    bindImageWidgetEvents(container, img, resizeHandle, () => this.resolveEventContext(container))
  }

  private runImageAction(action: ImageAction) {
    if (this.imageFrom === undefined || this.imageTo === undefined) return
    const payload = {
      from: this.imageFrom,
      to: this.imageTo,
      src: this.src,
      srcRaw: this.srcRaw || this.src
    }
    if (action !== 'removeMarkdown' && this.platform?.onImageAction) {
      this.platform.onImageAction(action, payload)
    } else {
      invokeImageAction(action, this.imageFrom, this.imageTo, this.src)
    }
  }

  private commitWidth(width?: number) {
    if (this.imageFrom === undefined || this.imageTo === undefined) return
    const newWidth = width ?? this.container!.offsetWidth
    invokeUpdateImageWidth(this.imageFrom, this.imageTo, newWidth)
  }

  override coordsAt(dom: HTMLElement, pos: number) {
    return resolveBlockImageCaretCoords(dom, pos)
  }

  ignoreEvent(): boolean {
    return false
  }
}
