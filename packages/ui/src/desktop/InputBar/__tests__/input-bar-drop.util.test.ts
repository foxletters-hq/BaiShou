import { describe, expect, it, vi } from 'vitest'
import {
  collectDroppedFiles,
  ingestDroppedAttachments,
  shouldAcceptAttachmentDrag
} from '../input-bar-drop.util'

function mockDataTransfer(params: { types?: string[]; files?: File[] }): DataTransfer {
  return {
    types: params.types ?? [],
    files: params.files ?? []
  } as unknown as DataTransfer
}

describe('input-bar-drop.util', () => {
  it('accepts OS files for companion intake', () => {
    const dt = mockDataTransfer({ types: ['Files'] })
    expect(shouldAcceptAttachmentDrag(dt, 'companion')).toBe(true)
  })

  it('rejects plain text drags', () => {
    const dt = mockDataTransfer({ types: ['text/plain'] })
    expect(shouldAcceptAttachmentDrag(dt, 'companion')).toBe(false)
  })

  it('collects dropped files', () => {
    const file = new File(['hi'], 'a.txt', { type: 'text/plain' })
    expect(collectDroppedFiles(mockDataTransfer({ files: [file] }))).toEqual([file])
  })

  it('companion intake converts dropped OS files via fileToAttachment', async () => {
    const file = new File(['hi'], 'a.txt', { type: 'text/plain' })
    const fileToAttachment = vi.fn(async (next: File) => ({
      id: 'os',
      fileName: next.name,
      filePath: '/tmp/a.txt',
      isImage: false,
      isPdf: false,
      isText: true
    }))

    const result = await ingestDroppedAttachments({
      dataTransfer: mockDataTransfer({ types: ['Files'], files: [file] }),
      intake: 'companion',
      fileToAttachment
    })

    expect(fileToAttachment).toHaveBeenCalledWith(file)
    expect(result).toEqual([
      {
        id: 'os',
        fileName: 'a.txt',
        filePath: '/tmp/a.txt',
        isImage: false,
        isPdf: false,
        isText: true
      }
    ])
  })
})
