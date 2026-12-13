import { describe, expect, it, vi } from 'vitest'
import { FileSyncServiceImpl, formatYamlFrontmatterScalar } from '../file-sync.service'
import { parseJournalMarkdown } from '../journal-markdown.parser'
import { DiaryService } from '../diary.service'
import type { IFileSystem } from '../../fs/file-system.types'
import type { IStoragePathService } from '../../vault/storage-path.types'
import { parseDateStr } from '@baishou/shared'

function createMemoryFs() {
  const files = new Map<string, string>()
  const fs: IFileSystem = {
    exists: vi.fn(async (p: string) => files.has(p)),
    readFile: vi.fn(async (p: string) => {
      const val = files.get(p)
      if (val === undefined) throw new Error(`ENOENT: ${p}`)
      return val
    }),
    writeFile: vi.fn(async (p: string, data: string) => {
      files.set(p, data)
    }),
    unlink: vi.fn(async (p: string) => {
      files.delete(p)
    }),
    mkdir: vi.fn(async () => undefined),
    readdir: vi.fn(async () => []),
    stat: vi.fn(async () => ({
      isDirectory: () => false,
      isFile: () => true,
      size: 0,
      mtimeMs: Date.now()
    }))
  } as unknown as IFileSystem
  return { files, fs }
}

const pathServiceStub = {
  getJournalsBaseDirectory: vi.fn(async () => '/vault/Journals')
} as unknown as IStoragePathService

describe('Diary frontmatter title round-trip', () => {
  it('omits title from frontmatter when unset or blank and never alters filename', async () => {
    const { files, fs } = createMemoryFs()
    const sync = new FileSyncServiceImpl(pathServiceStub, fs)

    await sync.writeJournal({
      date: parseDateStr('2026-05-10'),
      title: '   ',
      content: '今天没有起标题'
    })

    const expectedPath = '/vault/Journals/2026/05/2026-05-10.md'
    const raw = files.get(expectedPath)
    expect(raw).toBeDefined()
    expect(raw).not.toContain('title:')

    const parsed = parseJournalMarkdown(raw!, '2026-05-10')
    expect(parsed?.title).toBeUndefined()
  })

  it('round-trips titles with colons, quotes, hashes, and collapses newlines', async () => {
    const { files, fs } = createMemoryFs()
    const sync = new FileSyncServiceImpl(pathServiceStub, fs)

    const trickyTitle = '周记: "深夜散步" #1\n第二行'
    expect(formatYamlFrontmatterScalar('简单标题')).toBe('简单标题')
    expect(formatYamlFrontmatterScalar('含冒号: 标题')).toBe('"含冒号: 标题"')

    await sync.writeJournal({
      date: parseDateStr('2026-05-11'),
      title: trickyTitle,
      content: '正文内容'
    })

    const expectedPath = '/vault/Journals/2026/05/2026-05-11.md'
    const raw = files.get(expectedPath)
    expect(raw).toContain('title: "周记: \\"深夜散步\\" #1 第二行"')

    const readBack = await sync.readJournal(parseDateStr('2026-05-11'))
    expect(readBack?.title).toBe('周记: "深夜散步" #1 第二行')
    expect(readBack?.content).toBe('正文内容')
  })

  it('preserves existing title when DiaryService.update omits title, and clears it when passed empty string', async () => {
    const { files, fs } = createMemoryFs()
    const fileSync = new FileSyncServiceImpl(pathServiceStub, fs)
    const date = parseDateStr('2026-05-12')

    await fileSync.writeJournal({
      id: 42,
      date,
      title: '原本的标题',
      content: '初始正文'
    })

    const shadowRepo = {
      findById: vi.fn(async () => ({
        id: 42,
        date: '2026-05-12',
        filePath: 'Journals/2026/05/2026-05-12.md'
      })),
      findByDate: vi.fn(async () => null)
    } as any
    const shadowSync = {
      primeWrittenSnapshot: vi.fn(),
      syncJournal: vi.fn(async () => ({
        meta: { id: 42, date, preview: '更新正文', tags: [] },
        isChanged: true
      }))
    } as any
    const vaultIndex = { upsert: vi.fn(), remove: vi.fn() } as any

    const service = new DiaryService(shadowRepo, fileSync, shadowSync, vaultIndex)

    // 1. 不传 title 时必须保留已有标题（保护用户标题不被 AI 追加覆盖）
    const afterAppend = await service.update(42, { content: '初始正文\n\n追加段落' })
    expect(afterAppend.title).toBe('原本的标题')
    expect(files.get('/vault/Journals/2026/05/2026-05-12.md')).toContain('title: 原本的标题')

    // 2. 显式传空串时允许清空标题并从 frontmatter 移除
    const afterClear = await service.update(42, { content: '初始正文\n\n追加段落', title: '' })
    expect(afterClear.title).toBeUndefined()
    expect(files.get('/vault/Journals/2026/05/2026-05-12.md')).not.toContain('title:')
  })
})
