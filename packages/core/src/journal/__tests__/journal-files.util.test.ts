import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { createNodeFileSystem } from '../../fs/create-node-file-system'
import {
  collectJournalPathsByDateInTree,
  findJournalFileInTree,
  isJournalPathUnderSkippedDir,
  journalMarkdownExistsInTree,
  resolveGraphExtractDiaryPath,
  resolveJournalFilePath,
  resolveShadowJournalAbsolutePath
} from '../journal-files.util'

describe('journal-files.util', () => {
  let tempDir: string
  const fileSystem = createNodeFileSystem()

  beforeEach(async () => {
    tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'journal-files-'))
  })

  afterEach(async () => {
    await fs.rm(tempDir, { recursive: true, force: true }).catch(() => null)
  })

  it('detects nested yyyy/MM/yyyy-MM-dd.md layout', async () => {
    const journalsDir = path.join(tempDir, 'Journals', '2024', '06')
    await fs.mkdir(journalsDir, { recursive: true })
    await fs.writeFile(path.join(journalsDir, '2024-06-15.md'), '# hi')

    expect(await journalMarkdownExistsInTree(fileSystem, path.join(tempDir, 'Journals'))).toBe(true)
  })

  it('returns false for empty Journals directory', async () => {
    await fs.mkdir(path.join(tempDir, 'Journals'), { recursive: true })
    expect(await journalMarkdownExistsInTree(fileSystem, path.join(tempDir, 'Journals'))).toBe(
      false
    )
  })

  it('journalMarkdownExistsInTree early-exits once first journal file is found without scanning sibling dirs', async () => {
    const journalsRoot = path.join(tempDir, 'Journals')
    await fs.writeFile(path.join(tempDir, '.keep'), '')
    await fs.mkdir(path.join(journalsRoot, '2024', '06'), { recursive: true })
    await fs.mkdir(path.join(journalsRoot, '2025', '01'), { recursive: true })
    await fs.writeFile(path.join(journalsRoot, '2024-06-01.md'), '# flat')
    await fs.writeFile(path.join(journalsRoot, '2024', '06', '2024-06-15.md'), '# nested')
    await fs.writeFile(path.join(journalsRoot, '2025', '01', '2025-01-01.md'), '# sibling')

    const spyFs = createNodeFileSystem()
    const readdirSpy = vi.spyOn(spyFs, 'readdir')

    expect(await journalMarkdownExistsInTree(spyFs, journalsRoot)).toBe(true)
    // 命中根目录的 2024-06-01.md 后应立刻返回，不再递归扫描子目录
    expect(readdirSpy).toHaveBeenCalledTimes(1)
  })

  it('collectJournalPathsByDateInTree skips Archives subdirectory', async () => {
    const journalsRoot = path.join(tempDir, 'Journals')
    await fs.mkdir(path.join(journalsRoot, '2024', '06'), { recursive: true })
    await fs.writeFile(path.join(journalsRoot, '2024', '06', '2024-06-01.md'), '# diary')
    await fs.mkdir(path.join(journalsRoot, 'Archives', 'Weekly', '2025'), { recursive: true })
    await fs.writeFile(
      path.join(journalsRoot, 'Archives', 'Weekly', '2025', '2025-01-06.md'),
      '# summary'
    )

    const collected = await collectJournalPathsByDateInTree(fileSystem, journalsRoot)

    expect(collected.fileCount).toBe(1)
    expect(collected.pathsByDate.size).toBe(1)
    expect(collected.pathsByDate.has('2024-06-01')).toBe(true)
    expect(collected.pathsByDate.has('2025-01-06')).toBe(false)
  })

  it('isJournalPathUnderSkippedDir detects Archives in path', () => {
    expect(
      isJournalPathUnderSkippedDir('D:\\notes\\2.日记\\Archives\\Weekly\\2025\\2025-01-06.md')
    ).toBe(true)
    expect(isJournalPathUnderSkippedDir('/vault/Journals/2024/06/2024-06-01.md')).toBe(false)
  })

  it('collectJournalPathsByDateInTree dedupes duplicate dates and prefers canonical layout', async () => {
    const journalsRoot = path.join(tempDir, 'Journals')
    const canonicalDir = path.join(journalsRoot, '2024', '06')
    await fs.mkdir(canonicalDir, { recursive: true })
    await fs.writeFile(path.join(journalsRoot, '2024-06-01.md'), '# flat')
    await fs.writeFile(path.join(canonicalDir, '2024-06-01.md'), '# canonical')

    const collected = await collectJournalPathsByDateInTree(fileSystem, journalsRoot)

    expect(collected.fileCount).toBe(2)
    expect(collected.pathsByDate.size).toBe(1)
    const preferred = collected.pathsByDate.get('2024-06-01')!
    expect(preferred.replace(/\\/g, '/')).toBe(
      path.resolve(canonicalDir, '2024-06-01.md').replace(/\\/g, '/')
    )
  })

  it('resolveShadowJournalAbsolutePath inverts shadow relative path from journal base parent', () => {
    const journalsBase = 'D:\\notes\\生活记录\\2.日记'
    const shadowPath = '2.日记/2024/06/2024-06-01.md'
    expect(
      path.resolve(resolveShadowJournalAbsolutePath(journalsBase, shadowPath)).replace(/\\/g, '/')
    ).toBe(
      path
        .resolve('D:\\notes\\生活记录', '2.日记', '2024', '06', '2024-06-01.md')
        .replace(/\\/g, '/')
    )
  })

  it('resolveGraphExtractDiaryPath resolves external Obsidian 2.日记 layout via getJournalsBaseDirectory', async () => {
    const vaultDir = path.join(tempDir, 'Vaults', 'Personal')
    const externalJournals = path.join(tempDir, 'Obsidian', '2.日记')
    const targetFile = path.join(externalJournals, '2026', '10', '2026-10-19.md')
    await fs.mkdir(path.dirname(targetFile), { recursive: true })
    await fs.writeFile(targetFile, '# 2026-10-19')

    const resolved = await resolveGraphExtractDiaryPath({
      filePath: '2.日记/2026/10/2026-10-19.md',
      pathService: {
        getActiveVaultPath: async () => vaultDir,
        getJournalsBaseDirectory: async () => externalJournals
      },
      fs: fileSystem,
      dateStr: '2026-10-19'
    })

    expect(path.resolve(resolved)).toBe(path.resolve(targetFile))
  })

  it('collectJournalPathsByDateInTree skips stat on matched diary files, skipped dirs, and .nomedia', async () => {
    const journalsRoot = path.join(tempDir, 'Journals')
    await fs.mkdir(path.join(journalsRoot, '2026', '11'), { recursive: true })
    await fs.writeFile(path.join(journalsRoot, '.nomedia'), '')
    await fs.writeFile(path.join(journalsRoot, '2026', '11', '2026-11-24.md'), '# diary 1')
    await fs.writeFile(path.join(journalsRoot, '2026', '11', '2026-11-25.md'), '# diary 2')
    await fs.mkdir(path.join(journalsRoot, 'Archives', 'Weekly'), { recursive: true })
    await fs.writeFile(path.join(journalsRoot, 'Archives', 'Weekly', '2026-11-24.md'), '# summary')

    const statSpy = vi.spyOn(fileSystem, 'stat')
    try {
      const collected = await collectJournalPathsByDateInTree(fileSystem, journalsRoot)

      expect(collected.fileCount).toBe(2)
      expect(collected.pathsByDate.size).toBe(2)
      const statPaths = statSpy.mock.calls.map(([p]) => String(p).replace(/\\/g, '/'))
      expect(
        statPaths.some((p) => p.endsWith('2026-11-24.md') || p.endsWith('2026-11-25.md'))
      ).toBe(false)
      expect(statPaths.some((p) => p.endsWith('/Archives') || p.endsWith('/.nomedia'))).toBe(false)
      expect(statPaths.some((p) => p.endsWith('/2026'))).toBe(true)
      expect(statPaths.some((p) => p.endsWith('/2026/11'))).toBe(true)
    } finally {
      statSpy.mockRestore()
    }
  })

  it('resolveJournalFilePath locates diaries in custom external subdirectories without hint and skips Archives', async () => {
    const workspaceRoot = path.join(tempDir, 'external-workspace')
    const nestedDiary = path.join(workspaceRoot, 'diary', '2026-12-01.md')
    const deepNestedDiary = path.join(workspaceRoot, 'notes', 'nested', '2026-12-02.md')
    const archiveCopy = path.join(workspaceRoot, 'Archives', 'Weekly', '2026-12-03.md')
    await fs.mkdir(path.dirname(nestedDiary), { recursive: true })
    await fs.mkdir(path.dirname(deepNestedDiary), { recursive: true })
    await fs.mkdir(path.dirname(archiveCopy), { recursive: true })
    await fs.writeFile(nestedDiary, '---\ndate: 2026-12-01\n---\n\n子目录日记')
    await fs.writeFile(deepNestedDiary, '---\ndate: 2026-12-02\n---\n\n深层子目录日记')
    await fs.writeFile(archiveCopy, '# summary')

    const found1 = await resolveJournalFilePath(fileSystem, workspaceRoot, '2026-12-01')
    const found2 = await findJournalFileInTree(fileSystem, workspaceRoot, '2026-12-02')
    const skipped = await resolveJournalFilePath(fileSystem, workspaceRoot, '2026-12-03')

    expect(path.resolve(found1!)).toBe(path.resolve(nestedDiary))
    expect(path.resolve(found2!)).toBe(path.resolve(deepNestedDiary))
    expect(skipped).toBeNull()
  })

  it('resolveJournalFilePath ignores mismatched date hint and resolves trailing-slash base paths', async () => {
    const workspaceRoot = path.join(tempDir, 'external-workspace')
    const oldDiary = path.join(workspaceRoot, 'diary', '2026-11-28.md')
    const newDiary = path.join(workspaceRoot, 'diary', '2026-11-29.md')
    await fs.mkdir(path.dirname(oldDiary), { recursive: true })
    await fs.writeFile(oldDiary, 'old')
    await fs.writeFile(newDiary, 'new')

    // 传入旧日期 hint 时绝不能误返回旧日期文件
    const resolved = await resolveJournalFilePath(
      fileSystem,
      `${workspaceRoot}${path.sep}`,
      '2026-11-29',
      oldDiary
    )
    expect(path.resolve(resolved!)).toBe(path.resolve(newDiary))

    const inverted = resolveShadowJournalAbsolutePath(
      `${workspaceRoot}${path.sep}`,
      'external-workspace/diary/2026-11-29.md'
    )
    expect(path.resolve(inverted)).toBe(path.resolve(newDiary))
  })
})
