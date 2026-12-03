import { describe, expect, it } from 'vitest'
import { parseDiaryCmFromWebViewMessage } from '../types'

describe('parseDiaryCmFromWebViewMessage new bridge events', () => {
  it('parses editorMounted for dark-mode WebView mask reveal', () => {
    expect(parseDiaryCmFromWebViewMessage(JSON.stringify({ type: 'editorMounted' }))).toEqual({
      type: 'editorMounted'
    })
  })

  it('parses pasteImages and pasteUnsupportedFile for mobile clipboard paste', () => {
    const pasteMsg = parseDiaryCmFromWebViewMessage(
      JSON.stringify({
        type: 'pasteImages',
        payload: {
          images: [{ dataBase64: 'YWJj', mimeType: 'image/png', fileName: 'clip.png' }]
        }
      })
    )
    expect(pasteMsg).toEqual({
      type: 'pasteImages',
      payload: {
        images: [{ dataBase64: 'YWJj', mimeType: 'image/png', fileName: 'clip.png' }]
      }
    })

    expect(
      parseDiaryCmFromWebViewMessage(JSON.stringify({ type: 'pasteUnsupportedFile' }))
    ).toEqual({
      type: 'pasteUnsupportedFile'
    })
  })
})
