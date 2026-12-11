import i18n from 'i18next'
import { clampWidth } from '../utils/image-utils'

export interface ImageChromeActionHandlers {
  onPreview: () => void
  onSelectWidthRatio: (ratio: 0.5 | 0.75 | 1) => void
  onOpenFolder: () => void
  onRemoveMarkdown: () => void
  onContextAction: (action: 'copy' | 'open' | 'delete') => void
}

const DEFAULT_CONTENT_INNER_WIDTH = 748
const TOP_FLIP_THRESHOLD_PX = 44
const DEFAULT_IMAGE_CARET_LINE_HEIGHT_PX = 24
const WIDTH_RATIOS: readonly (0.5 | 0.75 | 1)[] = [0.5, 0.75, 1]

function resolveImageCaretLineHeight(dom: HTMLElement): number {
  if (typeof window === 'undefined' || typeof window.getComputedStyle !== 'function') {
    return DEFAULT_IMAGE_CARET_LINE_HEIGHT_PX
  }
  const target = dom.parentElement ?? dom
  const style = window.getComputedStyle(target)
  const parsedLineHeight = Number.parseFloat(style.lineHeight)
  if (Number.isFinite(parsedLineHeight) && parsedLineHeight > 0) {
    return parsedLineHeight
  }
  const parsedFontSize = Number.parseFloat(style.fontSize)
  if (Number.isFinite(parsedFontSize) && parsedFontSize > 0) {
    return parsedFontSize * 1.75
  }
  return DEFAULT_IMAGE_CARET_LINE_HEIGHT_PX
}

/**
 * 块级展示的行内图片 widget 若不覆写 coordsAt，CM6 会返回整张图片的矩形高度，
 * 光标停在图片前后（尤其是键盘弹出后的矮视口）会把整张图当作光标高度滚动，导致顶底往返跳动。
 * pos === 0 锚定图片顶部单行区域，pos > 0 锚定图片底部单行区域。
 */
export function resolveBlockImageCaretCoords(
  dom: HTMLElement,
  pos: number
): { left: number; right: number; top: number; bottom: number } | null {
  const rect = dom.getBoundingClientRect()
  if (
    rect.height <= 0 ||
    (rect.top === 0 && rect.bottom === 0 && rect.left === 0 && rect.right === 0)
  ) {
    return null
  }
  const caretHeight = Math.min(rect.height, resolveImageCaretLineHeight(dom))
  if (pos > 0) {
    return {
      left: rect.left,
      right: rect.left,
      top: rect.bottom - caretHeight,
      bottom: rect.bottom
    }
  }
  return {
    left: rect.left,
    right: rect.left,
    top: rect.top,
    bottom: rect.top + caretHeight
  }
}

export function resolveImagePresetWidth(container: HTMLElement, ratio: 0.5 | 0.75 | 1): number {
  const contentEl = container.closest('.cm-content') as HTMLElement | null
  let innerWidth = DEFAULT_CONTENT_INNER_WIDTH
  if (contentEl && contentEl.clientWidth > 0) {
    const computed =
      typeof window !== 'undefined' && typeof window.getComputedStyle === 'function'
        ? window.getComputedStyle(contentEl)
        : null
    const padLeft = computed ? parseFloat(computed.paddingLeft || '0') || 0 : 0
    const padRight = computed ? parseFloat(computed.paddingRight || '0') || 0 : 0
    const candidate = contentEl.clientWidth - padLeft - padRight
    if (candidate > 160) {
      innerWidth = candidate
    }
  }
  return clampWidth(Math.round(innerWidth * ratio))
}

export function updateImageActionBarPlacement(
  container: HTMLElement,
  linkBar: HTMLElement,
  imageFrom: number | undefined
): void {
  let flipBelow = imageFrom !== undefined && imageFrom <= 2
  if (container.isConnected) {
    const scroller = container.closest('.cm-scroller') as HTMLElement | null
    const containerRect = container.getBoundingClientRect()
    if (scroller && containerRect.height > 0) {
      const scrollerRect = scroller.getBoundingClientRect()
      if (scrollerRect.height > 0) {
        flipBelow = containerRect.top - scrollerRect.top < TOP_FLIP_THRESHOLD_PX
      }
    }
  }
  linkBar.classList.toggle('cm-image-link-bar--below', flipBelow)
}

export function syncImageActionBarDom(
  container: HTMLElement,
  linkBar: HTMLElement,
  options: {
    show: boolean
    src: string
    width: number | undefined
    imageFrom: number | undefined
  }
): void {
  linkBar.style.display = options.show ? 'flex' : 'none'
  const isLocalSrc = options.src.toLowerCase().startsWith('local://')
  const openBtn = linkBar.querySelector<HTMLElement>('[data-image-action="open"]')
  if (openBtn) {
    openBtn.style.display = isLocalSrc ? '' : 'none'
  }
  const openDivider = linkBar.querySelector<HTMLElement>('[data-image-open-divider]')
  if (openDivider) {
    openDivider.style.display = isLocalSrc ? '' : 'none'
  }

  for (const ratio of WIDTH_RATIOS) {
    const btn = linkBar.querySelector<HTMLElement>(`[data-width-ratio="${ratio}"]`)
    if (!btn) continue
    const targetWidth = resolveImagePresetWidth(container, ratio)
    const isActive = options.width !== undefined && Math.abs(options.width - targetWidth) <= 20
    btn.classList.toggle('is-active', isActive)
  }

  if (options.show) {
    updateImageActionBarPlacement(container, linkBar, options.imageFrom)
  }
}

export function createImageActionBarDom(getHandlers: () => ImageChromeActionHandlers): HTMLElement {
  const bar = document.createElement('div')
  bar.className = 'cm-image-link-bar'
  bar.setAttribute('role', 'toolbar')
  bar.addEventListener('mousedown', (e) => {
    e.preventDefault()
    e.stopPropagation()
  })
  bar.addEventListener('click', (e) => {
    e.stopPropagation()
  })

  const makeBtn = (
    label: string,
    extraClass: string,
    attrs: Record<string, string>,
    onClick: () => void
  ): HTMLButtonElement => {
    const btn = document.createElement('button')
    btn.type = 'button'
    btn.className = `cm-image-action-btn${extraClass ? ` ${extraClass}` : ''}`
    btn.textContent = label
    for (const [k, v] of Object.entries(attrs)) {
      btn.setAttribute(k, v)
    }
    btn.addEventListener('click', (e) => {
      e.preventDefault()
      e.stopPropagation()
      onClick()
    })
    return btn
  }

  const makeDivider = (attr?: string): HTMLSpanElement => {
    const div = document.createElement('span')
    div.className = 'cm-image-action-divider'
    div.setAttribute('aria-hidden', 'true')
    if (attr) div.setAttribute(attr, 'true')
    return div
  }

  bar.appendChild(
    makeBtn(
      i18n.t('diary.image_action_preview', '预览大图'),
      '',
      { 'data-image-action': 'preview' },
      () => getHandlers().onPreview()
    )
  )
  bar.appendChild(makeDivider())

  for (const ratio of WIDTH_RATIOS) {
    const pct = `${Math.round(ratio * 100)}%`
    bar.appendChild(
      makeBtn(pct, 'cm-image-width-btn', { 'data-width-ratio': String(ratio) }, () =>
        getHandlers().onSelectWidthRatio(ratio)
      )
    )
  }

  bar.appendChild(makeDivider())
  bar.appendChild(
    makeBtn(
      i18n.t('diary.image_action_open_folder', '打开目录'),
      '',
      { 'data-image-action': 'open' },
      () => getHandlers().onOpenFolder()
    )
  )
  bar.appendChild(makeDivider('data-image-open-divider'))
  bar.appendChild(
    makeBtn(
      i18n.t('diary.image_action_remove', '删除图片'),
      'danger',
      { 'data-image-action': 'remove' },
      () => getHandlers().onRemoveMarkdown()
    )
  )

  return bar
}

export function openImageContextMenu(
  event: MouseEvent,
  getHandlers: () => ImageChromeActionHandlers
): void {
  const existingMenu = document.querySelector('.cm-context-menu')
  if (existingMenu) existingMenu.remove()

  const menu = document.createElement('div')
  menu.className = 'cm-context-menu'
  menu.style.left = `${event.clientX}px`
  menu.style.top = `${event.clientY}px`

  const items: Array<{ label: string; isDanger?: boolean; onClick: () => void }> = [
    {
      label: i18n.t('diary.image_action_preview', '预览大图'),
      onClick: () => getHandlers().onPreview()
    },
    {
      label: i18n.t(
        'auto.packages.ui.src.shared.diary.codemirror.widgets.ImageWidget.L145',
        '复制图片'
      ),
      onClick: () => getHandlers().onContextAction('copy')
    },
    {
      label: i18n.t(
        'auto.packages.ui.src.shared.diary.codemirror.widgets.ImageWidget.L149',
        '打开所在文件夹'
      ),
      onClick: () => getHandlers().onContextAction('open')
    },
    {
      label: i18n.t(
        'auto.packages.ui.src.shared.diary.codemirror.widgets.ImageWidget.L153',
        '删除图片附件'
      ),
      isDanger: true,
      onClick: () => getHandlers().onContextAction('delete')
    }
  ]

  items.forEach((item) => {
    const btn = document.createElement('button')
    btn.className = `cm-context-menu-item ${item.isDanger ? 'danger' : ''}`
    btn.innerText = item.label
    btn.addEventListener('click', (ev) => {
      ev.stopPropagation()
      item.onClick()
      menu.remove()
    })
    menu.appendChild(btn)
  })

  document.body.appendChild(menu)

  const rect = menu.getBoundingClientRect()
  const windowWidth = window.innerWidth
  const windowHeight = window.innerHeight
  let newX = event.clientX
  let newY = event.clientY
  if (event.clientX + rect.width > windowWidth) {
    newX = Math.max(10, windowWidth - rect.width - 10)
  }
  if (event.clientY + rect.height > windowHeight) {
    newY = Math.max(10, windowHeight - rect.height - 10)
  }
  menu.style.left = `${newX}px`
  menu.style.top = `${newY}px`

  const closeMenu = () => {
    menu.remove()
    document.removeEventListener('click', closeMenu)
  }
  setTimeout(() => {
    document.addEventListener('click', closeMenu)
  }, 0)
}
