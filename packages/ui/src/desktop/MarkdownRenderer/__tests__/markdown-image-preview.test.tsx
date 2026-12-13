import React from 'react'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render } from '@testing-library/react'
import { DialogProvider } from '../../Dialog'
import { MarkdownRenderer } from '../MarkdownRenderer'

const here = dirname(fileURLToPath(import.meta.url))
const markdownCss = readFileSync(join(here, '..', 'MarkdownRenderer.module.css'), 'utf8')
const uiDiaryCardSrc = readFileSync(join(here, '../../DiaryCard/index.tsx'), 'utf8')

afterEach(() => {
  cleanup()
})

function renderWithProviders(ui: React.ReactElement) {
  return render(<DialogProvider>{ui}</DialogProvider>)
}

describe('MarkdownRenderer image preview control & DiaryCard click passthrough', () => {
  it('opens ImagePreview overlay when clicking an image by default (enableImagePreview=true)', () => {
    const { getByAltText } = renderWithProviders(
      <MarkdownRenderer content="##### 08:35\n![拉提](https://example.com/latte.png)" />
    )

    const img = getByAltText('拉提')
    expect(img.classList.contains('image-preview-trigger')).toBe(true)
    expect(document.body.querySelector('.image-preview-overlay')).toBeNull()

    fireEvent.click(img)
    expect(document.body.querySelector('.image-preview-overlay')).not.toBeNull()
  })

  it('does not open ImagePreview and bubbles click to outer container when enableImagePreview=false', () => {
    const onCardClick = vi.fn()
    const { getByAltText } = renderWithProviders(
      <div onClick={onCardClick} style={{ cursor: 'pointer' }}>
        <MarkdownRenderer
          content="##### 08:35\n![拉提](attachment/latte.png | 320)"
          basePath="D:/Notes/2026/08/attachment"
          showCodeCopy={false}
          enableImagePreview={false}
        />
      </div>
    )

    const img = getByAltText('拉提') as HTMLImageElement
    expect(img.classList.contains('image-preview-trigger')).toBe(false)
    expect(img.classList.contains('previewPassthroughImg')).toBe(true)
    expect(img.getAttribute('src')).toBe('local:///D:/Notes/2026/08/attachment/latte.png')
    expect(img.style.width).toBe('320px')

    fireEvent.click(img)

    expect(onCardClick).toHaveBeenCalledTimes(1)
    expect(document.body.querySelector('.image-preview-overlay')).toBeNull()
  })

  it('inherits outer card cursor instead of zoom cursor in previewPassthroughImg stylesheet', () => {
    expect(markdownCss).toMatch(/\.previewPassthroughImg\s*\{\s*cursor:\s*inherit;\s*\}/)
  })

  it('disables image preview inside UI desktop DiaryCard markdown snippet', () => {
    expect(uiDiaryCardSrc).toContain('<MarkdownRenderer')
    expect(uiDiaryCardSrc).toContain('enableImagePreview={false}')
  })

  it('defers mounting img for relative diary attachment/ paths until basePath resolves to prevent local://attachment/ 404', () => {
    const { container, rerender, getByAltText } = render(
      <DialogProvider>
        <MarkdownRenderer
          content="![晨雾](attachment/morning-mist.jpg)"
          enableImagePreview={false}
        />
      </DialogProvider>
    )

    expect(container.querySelector('img')).toBeNull()
    expect(container.querySelector('[data-pending-diary-attachment]')).not.toBeNull()

    rerender(
      <DialogProvider>
        <MarkdownRenderer
          content="![晨雾](attachment/morning-mist.jpg)"
          basePath="/tmp/vault/Journals/2026/11/attachment"
          enableImagePreview={false}
        />
      </DialogProvider>
    )

    const img = getByAltText('晨雾') as HTMLImageElement
    expect(img.getAttribute('src')).toBe(
      'local:///tmp/vault/Journals/2026/11/attachment/morning-mist.jpg'
    )
  })
})
