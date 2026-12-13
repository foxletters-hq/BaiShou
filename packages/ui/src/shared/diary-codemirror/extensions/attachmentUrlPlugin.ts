import { EditorView, ViewPlugin, ViewUpdate } from '@codemirror/view'
import { forceImageRefresh } from './effects'

const UNPROCESSED_ATTACHMENTS_SELECTOR =
  'img[src^="attachment/"]:not([data-processed]), img[src^="./attachment/"]:not([data-processed]), video[src^="attachment/"]:not([data-processed]), video[src^="./attachment/"]:not([data-processed]), audio[src^="attachment/"]:not([data-processed]), audio[src^="./attachment/"]:not([data-processed]), a[href^="attachment/"]:not([data-processed]), a[href^="./attachment/"]:not([data-processed])'

export function attachmentUrlPlugin(resolveUrl: (fileName: string) => string) {
  return ViewPlugin.fromClass(
    class {
      private timerId: ReturnType<typeof setTimeout> | null = null
      pendingAfterComposition = false
      private destroyed = false

      constructor(view: EditorView) {
        this.schedule(view)
      }

      update(update: ViewUpdate) {
        const needsRefresh = update.transactions.some((t) =>
          t.effects.some((e) => e.is(forceImageRefresh))
        )
        if (needsRefresh) {
          resetProcessedFlags(update.view)
          this.pendingAfterComposition = false
          this.schedule(update.view)
          return
        }
        if (update.view.composing) {
          if (update.docChanged) {
            this.pendingAfterComposition = true
          }
          return
        }
        if (update.docChanged || update.viewportChanged || this.pendingAfterComposition) {
          this.pendingAfterComposition = false
          this.schedule(update.view)
        }
      }

      schedule(view: EditorView) {
        if (this.destroyed) return
        if (this.timerId !== null) {
          clearTimeout(this.timerId)
        }
        this.timerId = setTimeout(() => {
          this.timerId = null
          if (!this.destroyed) {
            processAttachments(view, resolveUrl)
          }
        }, 50)
      }

      destroy() {
        this.destroyed = true
        this.pendingAfterComposition = false
        if (this.timerId !== null) {
          clearTimeout(this.timerId)
          this.timerId = null
        }
      }
    },
    {
      eventHandlers: {
        compositionend(_event, view) {
          if (this.pendingAfterComposition) {
            this.pendingAfterComposition = false
            this.schedule(view)
          }
          return false
        }
      }
    }
  )
}

function resetProcessedFlags(view: EditorView) {
  const dom = view.dom
  dom.querySelectorAll('[data-processed="true"]').forEach((el) => {
    const htmlEl = el as HTMLElement
    delete htmlEl.dataset.processed
    if (htmlEl instanceof HTMLImageElement && htmlEl.dataset.originalSrc) {
      htmlEl.src = htmlEl.dataset.originalSrc
    }
    if (htmlEl instanceof HTMLVideoElement && htmlEl.dataset.originalSrc) {
      htmlEl.src = htmlEl.dataset.originalSrc
    }
    if (htmlEl instanceof HTMLAudioElement && htmlEl.dataset.originalSrc) {
      htmlEl.src = htmlEl.dataset.originalSrc
    }
    if (htmlEl instanceof HTMLAnchorElement && htmlEl.dataset.originalHref) {
      htmlEl.href = htmlEl.dataset.originalHref
    }
  })
}

function processAttachments(view: EditorView, resolveUrl: (fileName: string) => string) {
  const candidates = view.dom.querySelectorAll(UNPROCESSED_ATTACHMENTS_SELECTOR)
  if (candidates.length === 0) return

  candidates.forEach((el) => {
    if (el instanceof HTMLImageElement) {
      if (el.classList.contains('cm-image-resizable') || el.dataset.processed) return
      const rawSrc = el.getAttribute('src')
      if (!rawSrc) return
      el.dataset.originalSrc = rawSrc
      el.dataset.processed = 'true'
      el.src = resolveUrl(rawSrc)
      Object.assign(el.style, {
        cursor: 'pointer',
        maxWidth: '100%',
        height: 'auto',
        borderRadius: '8px'
      })
      return
    }

    if (el instanceof HTMLVideoElement) {
      if (el.dataset.processed) return
      const rawSrc = el.getAttribute('src')
      if (!rawSrc) return
      el.dataset.originalSrc = rawSrc
      el.dataset.processed = 'true'
      el.src = resolveUrl(rawSrc)
      Object.assign(el.style, { maxWidth: '100%', borderRadius: '8px' })
      return
    }

    if (el instanceof HTMLAudioElement) {
      if (el.dataset.processed) return
      const rawSrc = el.getAttribute('src')
      if (!rawSrc) return
      el.dataset.originalSrc = rawSrc
      el.dataset.processed = 'true'
      el.src = resolveUrl(rawSrc)
      ;(el as HTMLElement).style.width = '100%'
      return
    }

    if (el instanceof HTMLAnchorElement) {
      if (el.dataset.processed) return
      const rawHref = el.getAttribute('href')
      if (!rawHref) return
      el.dataset.originalHref = rawHref
      el.dataset.processed = 'true'
      el.href = resolveUrl(rawHref)
      el.target = '_blank'
      Object.assign(el.style, {
        color: 'var(--color-primary)',
        textDecoration: 'none',
        display: 'inline-flex',
        alignItems: 'center',
        gap: '4px',
        padding: '2px 6px',
        borderRadius: '4px',
        background: 'var(--bg-secondary)'
      })
    }
  })
}
