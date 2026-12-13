import { afterEach, describe, expect, it } from 'vitest'
import type { EditorView } from '@codemirror/view'
import { createDiaryCodeMirror } from '../createDiaryCodeMirror'
import { forceImageRefresh } from '../extensions/effects'
import { setPreviewFrozen } from '../extensions/livePreviewFreeze'
import {
  appendLocalImageRetryParam,
  isDiaryAttachmentRelativeSrc,
  isResolvedDiaryImageSrc,
  localProtocolSrcToFilePath,
  resolveDesktopDiaryAttachmentUrl
} from '../utils/diary-attachment-url.util'
import { buildImageMarkdown, parseImageMarkdown } from '../utils/image-utils'
import { ImageWidget } from '../widgets/ImageWidget'

describe('diary-attachment-url.util', () => {
  it('resolves attachment/ and ./attachment/ paths with URI encoding and no double-encoding', () => {
    expect(isDiaryAttachmentRelativeSrc('attachment/photo.jpg')).toBe(true)
    expect(isDiaryAttachmentRelativeSrc('./attachment/photo.jpg')).toBe(true)
    expect(isDiaryAttachmentRelativeSrc('<attachment/my photo.jpg>')).toBe(true)
    expect(isDiaryAttachmentRelativeSrc('https://example.com/photo.jpg')).toBe(false)

    expect(isResolvedDiaryImageSrc('./attachment/photo.jpg')).toBe(false)
    expect(isResolvedDiaryImageSrc('local:///Users/alice/photo.jpg')).toBe(true)

    expect(
      resolveDesktopDiaryAttachmentUrl(
        './attachment/photo#1?v=2%20test.jpg',
        '/Users/alice/Vaults/Personal/Journals/2026/11/attachment'
      )
    ).toBe(
      'local:///Users/alice/Vaults/Personal/Journals/2026/11/attachment/photo%231%3Fv%3D2%20test.jpg'
    )

    expect(
      resolveDesktopDiaryAttachmentUrl(
        'attachment/%E5%BE%AE%E4%BF%A1_1.jpg',
        'D:\\Alice Vault\\Journals\\2026\\11\\attachment'
      )
    ).toBe('local:///D:/Alice%20Vault/Journals/2026/11/attachment/%E5%BE%AE%E4%BF%A1_1.jpg')

    // 外部 URL 与 data URL 不得被误拼 local:/// 前缀
    expect(
      resolveDesktopDiaryAttachmentUrl('https://example.com/a.png', '/Users/alice/attachment')
    ).toBe('https://example.com/a.png')
    expect(
      resolveDesktopDiaryAttachmentUrl('data:image/png;base64,AA==', '/Users/alice/attachment')
    ).toBe('data:image/png;base64,AA==')
  })

  it('reconstructs POSIX and Windows local paths while stripping retry query params', () => {
    expect(
      localProtocolSrcToFilePath(
        'local:///Users/alice/Journals/2026/11/attachment/photo%231.jpg?baishou_img_r=3'
      )
    ).toBe('/Users/alice/Journals/2026/11/attachment/photo#1.jpg')

    expect(
      localProtocolSrcToFilePath('local://D/Alice%20Vault/attachment/a.png?baishou_img_r=2')
    ).toBe('D:/Alice Vault/attachment/a.png')

    expect(
      localProtocolSrcToFilePath('local:///D:/Alice%20Vault/attachment/a.png?baishou_img_r=2')
    ).toBe('D:/Alice Vault/attachment/a.png')

    expect(appendLocalImageRetryParam('local:///Users/alice/a.jpg', 2)).toBe(
      'local:///Users/alice/a.jpg?baishou_img_r=2'
    )
    expect(appendLocalImageRetryParam('https://example.com/a.jpg', 2)).toBe(
      'https://example.com/a.jpg'
    )
  })
})

describe('ImageWidget sync failure recovery and cache safety', () => {
  let parent: HTMLDivElement | null = null
  let view: EditorView | null = null

  afterEach(() => {
    view?.destroy()
    parent?.remove()
    view = null
    parent = null
  })

  it('never pools a broken img DOM node across destroy and remount', () => {
    const src = 'local:///Users/alice/Journals/2026/11/attachment/broken-first.jpg'
    const first = new ImageWidget(
      src,
      'broken-first.jpg',
      undefined,
      0,
      40,
      false,
      'attachment/broken-first.jpg',
      {
        resolveAttachmentUrl: (url) => url,
        interactionMode: 'mouse'
      }
    )
    const dom = first.toDOM()
    const img = dom.querySelector<HTMLImageElement>('img.cm-image-resizable')!
    img.dispatchEvent(new Event('error'))

    first.destroy(dom)
    dom.remove()

    const reopened = new ImageWidget(
      src,
      'broken-first.jpg',
      undefined,
      0,
      40,
      false,
      'attachment/broken-first.jpg',
      {
        resolveAttachmentUrl: (url) => url,
        interactionMode: 'mouse'
      }
    )
    const reopenedDom = reopened.toDOM()
    expect(reopenedDom).not.toBe(dom)
    expect(
      reopenedDom.querySelector<HTMLImageElement>('img.cm-image-resizable')?.dataset.imageLoadState
    ).toBe('pending')
    reopenedDom.remove()
  })

  it('evicts a pooled DOM node if an error event fires after it was detached', () => {
    const src = 'local:///Users/alice/Journals/2026/11/attachment/late-error.jpg'
    const first = new ImageWidget(
      src,
      'late-error.jpg',
      undefined,
      0,
      38,
      false,
      'attachment/late-error.jpg',
      {
        resolveAttachmentUrl: (url) => url,
        interactionMode: 'mouse'
      }
    )
    const dom = first.toDOM()
    const img = dom.querySelector<HTMLImageElement>('img.cm-image-resizable')!

    first.destroy(dom)
    dom.remove()
    // 离屏后再触发 404 error，应立即从复池剔除
    img.dispatchEvent(new Event('error'))

    const reopened = new ImageWidget(
      src,
      'late-error.jpg',
      undefined,
      0,
      38,
      false,
      'attachment/late-error.jpg',
      {
        resolveAttachmentUrl: (url) => url,
        interactionMode: 'mouse'
      }
    )
    const reopenedDom = reopened.toDOM()
    expect(reopenedDom).not.toBe(dom)
    reopenedDom.remove()
  })

  it('reloads broken images on forceImageRefresh (even when preview is frozen) without reloading healthy images', () => {
    parent = document.createElement('div')
    document.body.appendChild(parent)
    const basePath = '/Users/alice/Vaults/Personal/Journals/2026/11/attachment'

    view = createDiaryCodeMirror(parent, {
      content: '![healthy](attachment/ok.jpg)\n\n![syncing](attachment/pending.jpg)\n',
      platform: {
        resolveAttachmentUrl: (raw) => resolveDesktopDiaryAttachmentUrl(raw, basePath),
        interactionMode: 'mouse',
        scrollMode: 'viewport'
      }
    })

    const imgs = parent.querySelectorAll<HTMLImageElement>('img.cm-image-resizable')
    expect(imgs).toHaveLength(2)
    const healthyImg = imgs[0]!
    const brokenImg = imgs[1]!

    healthyImg.dispatchEvent(new Event('load'))
    brokenImg.dispatchEvent(new Event('error'))

    const healthySrcBefore = healthyImg.getAttribute('src')
    expect(healthySrcBefore).toBe(
      `local:///Users/alice/Vaults/Personal/Journals/2026/11/attachment/ok.jpg`
    )
    expect(brokenImg.dataset.imageLoadState).toBe('error')

    // 即使预览处于冻结态，显式附件到达刷新也不得被吞掉
    view.dispatch({ effects: setPreviewFrozen.of(true) })
    view.dispatch({ effects: forceImageRefresh.of(null) })

    const imgsAfter = parent.querySelectorAll<HTMLImageElement>('img.cm-image-resizable')
    expect(imgsAfter[0]).toBe(healthyImg)
    expect(imgsAfter[0]!.getAttribute('src')).toBe(healthySrcBefore)

    expect(imgsAfter[1]).toBe(brokenImg)
    expect(imgsAfter[1]!.dataset.imageLoadState).toBe('pending')
    expect(imgsAfter[1]!.getAttribute('src')).toBe(
      'local:///Users/alice/Vaults/Personal/Journals/2026/11/attachment/pending.jpg?baishou_img_r=1'
    )
  })

  it('parses and renders angle-bracket image destinations containing spaces', () => {
    const parsed = parseImageMarkdown('![photo](<attachment/my photo.png> | 320)')
    expect(parsed).toEqual({
      alt: 'photo',
      src: 'attachment/my photo.png',
      width: 320,
      from: 0,
      to: '![photo](<attachment/my photo.png> | 320)'.length
    })
    expect(buildImageMarkdown('photo', 'attachment/my photo.png', 320)).toBe(
      '![photo](<attachment/my photo.png> | 320)'
    )

    parent = document.createElement('div')
    document.body.appendChild(parent)
    view = createDiaryCodeMirror(parent, {
      content: '![photo](<attachment/my photo.png>)\n',
      platform: {
        resolveAttachmentUrl: (raw) =>
          resolveDesktopDiaryAttachmentUrl(raw, '/Users/alice/Journals/2026/11/attachment'),
        interactionMode: 'mouse',
        scrollMode: 'viewport'
      }
    })
    const img = parent.querySelector<HTMLImageElement>('img.cm-image-resizable')
    expect(img).not.toBeNull()
    expect(img!.getAttribute('src')).toBe(
      'local:///Users/alice/Journals/2026/11/attachment/my%20photo.png'
    )
  })
})
