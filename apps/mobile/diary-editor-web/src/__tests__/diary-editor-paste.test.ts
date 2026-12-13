import { describe, expect, it } from 'vitest'
import { extractClipboardFiles, isPasteImageFile } from '../diary-editor-paste'

describe('diary-editor-paste clipboard classification', () => {
  it('accepts image MIME types and rejects video/pdf files', () => {
    expect(isPasteImageFile({ name: 'a.png', type: 'image/png' })).toBe(true)
    expect(isPasteImageFile({ name: 'b.webp', type: 'application/octet-stream' })).toBe(true)
    expect(isPasteImageFile({ name: 'v.mp4', type: 'video/mp4' })).toBe(false)
    expect(isPasteImageFile({ name: 'd.pdf', type: 'application/pdf' })).toBe(false)
  })

  it('separates image files from unsupported non-image clipboard items', () => {
    const imgFile = { name: 'shot.png', type: 'image/png' } as File
    const videoFile = { name: 'demo.mp4', type: 'video/mp4' } as File
    const mockClipboard = {
      items: [
        { kind: 'string', getAsFile: () => null },
        { kind: 'file', getAsFile: () => imgFile },
        { kind: 'file', getAsFile: () => videoFile }
      ]
    } as unknown as DataTransfer

    const extracted = extractClipboardFiles(mockClipboard)
    expect(extracted.imageFiles).toEqual([imgFile])
    expect(extracted.hasUnsupportedFile).toBe(true)
  })
})
