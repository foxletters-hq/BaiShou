import { describe, expect, it } from 'vitest'
import type { IFileSystem } from '../../fs/file-system.types'
import type { IStoragePathService } from '../../vault/storage-path.types'
import {
  extractAttachmentMediaPathsFromMarkdown,
  parseJournalMarkdown
} from '../journal-markdown.parser'
import {
  mergeDiaryAttachmentMediaPaths,
  saveChatImageToDiaryWithFs
} from '../save-chat-image-to-diary.util'

function createInMemoryEnv(initialFiles: Record<string, string> = {}) {
  const files = new Map<string, string>()
  const dirs = new Set<string>(['/vault'])

  const norm = (p: string) => p.replace(/\\/g, '/').replace(/\/+$/, '')

  for (const [k, v] of Object.entries(initialFiles)) {
    const normalized = norm(k)
    files.set(normalized, v)
    const parts = normalized.split('/')
    for (let i = 1; i < parts.length; i += 1) {
      dirs.add(parts.slice(0, i).join('/') || '/')
    }
  }

  const fileSystem = {
    async exists(p: string) {
      const n = norm(p)
      return files.has(n) || dirs.has(n)
    },
    async readdir(dir: string) {
      const prefix = `${norm(dir)}/`
      const names = new Set<string>()
      for (const f of files.keys()) {
        if (f.startsWith(prefix)) {
          const first = f.slice(prefix.length).split('/')[0]
          if (first) names.add(first)
        }
      }
      for (const d of dirs) {
        if (d.startsWith(prefix)) {
          const first = d.slice(prefix.length).split('/')[0]
          if (first) names.add(first)
        }
      }
      return Array.from(names)
    },
    async mkdir(dir: string) {
      const n = norm(dir)
      const parts = n.split('/')
      for (let i = 1; i <= parts.length; i += 1) {
        dirs.add(parts.slice(0, i).join('/') || '/')
      }
    },
    async copyFile(src: string, dest: string) {
      const content = files.get(norm(src))
      if (content === undefined) {
        throw new Error(`ENOENT: ${src}`)
      }
      files.set(norm(dest), content)
    },
    async stat(p: string) {
      const n = norm(p)
      if (files.has(n)) {
        return { isFile: true, isDirectory: false, size: files.get(n)!.length, mtimeMs: 1000 }
      }
      if (dirs.has(n)) {
        return { isFile: false, isDirectory: true, size: 0, mtimeMs: 1000 }
      }
      throw new Error(`ENOENT: ${p}`)
    }
  } as unknown as IFileSystem

  const pathService = {
    async getAttachmentsBaseDirectory() {
      return '/vault/Attachments'
    },
    async getDiaryAttachmentDirectory(date: Date) {
      const yyyy = date.getFullYear()
      const mm = String(date.getMonth() + 1).padStart(2, '0')
      return `/vault/Journals/${yyyy}/${mm}/attachment`
    }
  } as unknown as IStoragePathService

  return { fileSystem, pathService, files }
}

describe('saveChatImageToDiaryWithFs', () => {
  it('copies exact session attachment into diary attachment folder and returns markdown', async () => {
    const { fileSystem, pathService, files } = createInMemoryEnv({
      '/vault/Attachments/sess-1/cat_1760000000000.png': 'PNG_BYTES'
    })

    const res = await saveChatImageToDiaryWithFs({
      pathService,
      fileSystem,
      sessionId: 'sess-1',
      date: '2026-11-12',
      imageFileName: 'cat_1760000000000.png',
      alt: '橘猫晒太阳'
    })

    expect(res).toEqual({
      ok: true,
      fileName: 'cat_1760000000000.png',
      markdown: '![橘猫晒太阳](attachment/cat_1760000000000.png)',
      relativeMediaPath: 'attachment/cat_1760000000000.png'
    })
    expect(files.get('/vault/Journals/2026/11/attachment/cat_1760000000000.png')).toBe('PNG_BYTES')
  })

  it('resolves timestamped file when model passes original stem name and avoids overwrite collisions', async () => {
    const { fileSystem, pathService, files } = createInMemoryEnv({
      '/vault/Attachments/sess-1/lunch_1760000000999.jpg': 'NEW_JPG',
      '/vault/Journals/2026/11/attachment/lunch_1760000000999.jpg': 'EXISTING_JPG'
    })

    const res = await saveChatImageToDiaryWithFs({
      pathService,
      fileSystem,
      sessionId: 'sess-1',
      date: '2026-11-12',
      imageFileName: 'lunch_1760000000999.jpg'
    })

    expect(res.ok).toBe(true)
    if (res.ok) {
      expect(res.fileName).toBe('lunch_1760000000999_1.jpg')
      expect(files.get('/vault/Journals/2026/11/attachment/lunch_1760000000999.jpg')).toBe(
        'EXISTING_JPG'
      )
      expect(files.get('/vault/Journals/2026/11/attachment/lunch_1760000000999_1.jpg')).toBe(
        'NEW_JPG'
      )
    }

    const stemRes = await saveChatImageToDiaryWithFs({
      pathService,
      fileSystem,
      sessionId: 'sess-1',
      date: '2026-11-12',
      imageFileName: 'lunch.jpg'
    })
    expect(stemRes.ok).toBe(true)
  })

  it('rejects non-image extensions such as video files and path traversal attempts', async () => {
    const { fileSystem, pathService, files } = createInMemoryEnv({
      '/vault/Attachments/sess-1/clip.mp4': 'MP4_BYTES'
    })

    const videoRes = await saveChatImageToDiaryWithFs({
      pathService,
      fileSystem,
      sessionId: 'sess-1',
      date: '2026-11-12',
      imageFileName: 'clip.mp4'
    })
    expect(videoRes.ok).toBe(false)

    const traversalRes = await saveChatImageToDiaryWithFs({
      pathService,
      fileSystem,
      sessionId: '../Journals',
      date: '2026-11-12',
      imageFileName: '../../secret.png'
    })
    expect(traversalRes.ok).toBe(false)

    // URL-sensitive characters (#, %, ?, &) are sanitized so cross-platform markdown links never break
    files.set('/vault/Attachments/sess-1/pic#1_100%_1760000000123.png', 'SAFE_PNG')
    const urlUnsafeRes = await saveChatImageToDiaryWithFs({
      pathService,
      fileSystem,
      sessionId: 'sess-1',
      date: '2026-11-18',
      imageFileName: 'pic#1_100%_1760000000123.png',
      alt: '特殊名'
    })
    expect(urlUnsafeRes.ok).toBe(true)
    if (urlUnsafeRes.ok) {
      expect(urlUnsafeRes.fileName).toBe('pic_1_100__1760000000123.png')
      expect(urlUnsafeRes.markdown).toBe('![特殊名](attachment/pic_1_100__1760000000123.png)')
    }
  })
})

describe('extractAttachmentMediaPathsFromMarkdown & mergeDiaryAttachmentMediaPaths', () => {
  it('extracts inline attachment image paths and merges into journal parse & save mediaPaths', () => {
    const md =
      '# 晚饭\n\n今天吃拉面\n\n![拉面](attachment/ramen_1.jpg)\n![甜点|320](attachment/cake.webp)'
    expect(extractAttachmentMediaPathsFromMarkdown(md)).toEqual([
      'attachment/ramen_1.jpg',
      'attachment/cake.webp'
    ])

    const parsed = parseJournalMarkdown(md, '2026-11-12')
    expect(parsed?.mediaPaths).toEqual(['attachment/ramen_1.jpg', 'attachment/cake.webp'])

    expect(mergeDiaryAttachmentMediaPaths(['attachment/old.png'], md)).toEqual([
      'attachment/old.png',
      'attachment/ramen_1.jpg',
      'attachment/cake.webp'
    ])
  })
})
