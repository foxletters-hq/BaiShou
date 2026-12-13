import { clampWidth, IMAGE_SIZE_CONFIG } from '../utils/image-utils'
import {
  appendLocalImageRetryParam,
  isResolvedDiaryImageSrc
} from '../utils/diary-attachment-url.util'
import type { ImageAction } from '../extensions/effects'
import type { DiaryCmPlatform } from '../types'
import {
  openImageContextMenu,
  syncImageActionBarDom,
  type ImageChromeActionHandlers
} from './image-widget-chrome'

const LONG_PRESS_DELAY_MS = 600
const TOUCH_MOVE_SLOP_PX = 10
const SYNTHETIC_CLICK_DEDUPE_MS = 450

export interface ImageWidgetEventContext {
  readonly src: string
  readonly srcRaw: string
  readonly width: number | undefined
  readonly imageFrom: number | undefined
  readonly platform: DiaryCmPlatform | undefined
  resolveChromeHandlers: () => ImageChromeActionHandlers
  runImageAction: (action: ImageAction) => void
  commitWidth: (width?: number) => void
}

function activateTouchImageTap(active: ImageWidgetEventContext, img: HTMLImageElement): void {
  if (img.dataset.imageLoadState === 'error' && isResolvedDiaryImageSrc(active.src)) {
    img.dataset.imageLoadState = 'pending'
    img.src = appendLocalImageRetryParam(active.src, Date.now())
    return
  }
  if (isResolvedDiaryImageSrc(active.src)) {
    active.platform?.onExternalImagePreview?.(active.src)
    return
  }
  if (active.srcRaw) {
    active.platform?.resolveAttachmentUrl?.(active.srcRaw)
  }
}

export function bindImageWidgetEvents(
  container: HTMLElement,
  img: HTMLImageElement,
  resizeHandle: HTMLElement,
  getActive: () => ImageWidgetEventContext
): void {
  let longPressTimer: ReturnType<typeof setTimeout> | null = null
  let touchStartPos: { x: number; y: number } | null = null
  let touchMoved = false
  let longPressTriggered = false
  let lastTouchHandledAt = -Infinity

  const clearLongPress = () => {
    if (longPressTimer) {
      clearTimeout(longPressTimer)
      longPressTimer = null
    }
  }

  img.addEventListener('contextmenu', (e) => {
    const active = getActive()
    const interactionMode = active.platform?.interactionMode ?? 'mouse'
    if (interactionMode !== 'mouse') return
    if (!active.src.toLowerCase().startsWith('local://')) return

    e.preventDefault()
    e.stopPropagation()
    openImageContextMenu(e, () => active.resolveChromeHandlers())
  })

  img.addEventListener('mousedown', (e) => {
    const active = getActive()
    if ((active.platform?.interactionMode ?? 'mouse') === 'touch') {
      // 阻止触摸后合成的 mousedown 让外层 contenteditable 获得焦点并滚向挂载默认文末选区
      e.preventDefault()
    }
  })

  img.addEventListener('click', (e) => {
    e.stopPropagation()
    const active = getActive()
    const interactionMode = active.platform?.interactionMode ?? 'mouse'
    if (interactionMode === 'touch') {
      e.preventDefault()
      if (Date.now() - lastTouchHandledAt < SYNTHETIC_CLICK_DEDUPE_MS) {
        return
      }
      activateTouchImageTap(active, img)
      return
    }

    if (img.dataset.imageLoadState === 'error' && isResolvedDiaryImageSrc(active.src)) {
      img.dataset.imageLoadState = 'pending'
      img.src = appendLocalImageRetryParam(active.src, Date.now())
    }
    const linkBar = container.querySelector<HTMLElement>('.cm-image-link-bar')
    if (linkBar) {
      syncImageActionBarDom(container, linkBar, {
        show: true,
        src: active.src,
        width: active.width,
        imageFrom: active.imageFrom
      })
    }
    container.classList.add('cm-image-active')
  })

  img.addEventListener('dblclick', (e) => {
    e.stopPropagation()
    e.preventDefault()
    const active = getActive()
    const interactionMode = active.platform?.interactionMode ?? 'mouse'
    if (interactionMode === 'mouse') {
      active.platform?.onExternalImagePreview?.(active.src)
    }
  })

  img.addEventListener(
    'touchstart',
    (e) => {
      const active = getActive()
      if ((active.platform?.interactionMode ?? 'mouse') !== 'touch') return
      clearLongPress()
      if (e.touches.length !== 1) {
        touchStartPos = null
        touchMoved = true
        longPressTriggered = false
        return
      }
      const touch = e.touches[0]!
      touchStartPos = { x: touch.clientX, y: touch.clientY }
      touchMoved = false
      longPressTriggered = false
      longPressTimer = setTimeout(() => {
        longPressTimer = null
        longPressTriggered = true
        lastTouchHandledAt = Date.now()
        getActive().runImageAction('delete')
      }, LONG_PRESS_DELAY_MS)
    },
    { passive: true }
  )

  img.addEventListener(
    'touchmove',
    (e) => {
      if (!touchStartPos || e.touches.length !== 1) {
        touchMoved = true
        clearLongPress()
        return
      }
      const touch = e.touches[0]
      if (
        !touch ||
        Math.hypot(touch.clientX - touchStartPos.x, touch.clientY - touchStartPos.y) >=
          TOUCH_MOVE_SLOP_PX
      ) {
        touchMoved = true
        clearLongPress()
      }
    },
    { passive: true }
  )

  img.addEventListener(
    'touchend',
    (e) => {
      clearLongPress()
      const active = getActive()
      if ((active.platform?.interactionMode ?? 'mouse') !== 'touch') return

      const endTouch = e.changedTouches[0]
      const exceededSlop =
        endTouch && touchStartPos
          ? Math.hypot(endTouch.clientX - touchStartPos.x, endTouch.clientY - touchStartPos.y) >=
            TOUCH_MOVE_SLOP_PX
          : false

      if (longPressTriggered) {
        touchStartPos = null
        touchMoved = false
        longPressTriggered = false
        lastTouchHandledAt = Date.now()
        if (e.cancelable) e.preventDefault()
        return
      }

      if (!touchMoved && !exceededSlop && touchStartPos !== null) {
        touchStartPos = null
        touchMoved = false
        lastTouchHandledAt = Date.now()
        // 短按图片本体：在 touchend 直接阻断 WebView 合成鼠标聚焦与键盘唤起，纯净触发大图预览
        if (e.cancelable) e.preventDefault()
        activateTouchImageTap(active, img)
        return
      }

      touchStartPos = null
      touchMoved = false
    },
    { passive: false }
  )

  img.addEventListener('touchcancel', () => {
    clearLongPress()
    touchStartPos = null
    touchMoved = false
    longPressTriggered = false
  })

  bindMouseResize(container, resizeHandle, getActive)
}

function bindMouseResize(
  container: HTMLElement,
  resizeHandle: HTMLElement,
  getActive: () => ImageWidgetEventContext
): void {
  let startX = 0
  let startWidth = 0

  resizeHandle.addEventListener('mousedown', (e) => {
    const active = getActive()
    if ((active.platform?.interactionMode ?? 'mouse') !== 'mouse') return
    e.preventDefault()
    e.stopPropagation()
    startX = e.clientX
    startWidth = container.offsetWidth

    const onMouseMove = (ev: MouseEvent) => {
      const delta = ev.clientX - startX
      const newWidth = clampWidth(startWidth + delta)
      container.style.width = `${newWidth}px`
    }

    const onMouseUp = () => {
      document.removeEventListener('mousemove', onMouseMove)
      document.removeEventListener('mouseup', onMouseUp)
      getActive().commitWidth(container.offsetWidth)
    }

    document.addEventListener('mousemove', onMouseMove)
    document.addEventListener('mouseup', onMouseUp)
  })

  container.addEventListener('wheel', (e) => {
    const active = getActive()
    if ((active.platform?.interactionMode ?? 'mouse') !== 'mouse') return
    if (e.ctrlKey || e.metaKey) {
      e.preventDefault()
      const delta = e.deltaY > 0 ? -IMAGE_SIZE_CONFIG.step : IMAGE_SIZE_CONFIG.step
      const currentWidth = container.offsetWidth
      const newWidth = clampWidth(currentWidth + delta)
      container.style.width = `${newWidth}px`
      active.commitWidth(newWidth)
    }
  })
}
