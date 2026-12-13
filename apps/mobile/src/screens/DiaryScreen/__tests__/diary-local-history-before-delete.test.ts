import { describe, expect, it } from 'vitest'
import type { IFileSystem } from '@baishou/core-mobile'
import {
  getMobileDiarySnapshotPreview,
  listMobileDiarySnapshots
} from '../diary-local-history.util'
import {
  captureMobileDiaryBeforeDeleteSnapshot,
  restoreMobileLocalDiarySnapshotToDisk,
  scanMobileLocalDiaryHistoryEntries
} from '../diary-local-history-manage.util'

function createMemoryFs(): IFileSystem {
  const files = new Map<string, string>()
  const dirs = new Set<string>(['/sandbox'])

  return {
    async exists(path: string) {
      return files.has(path) || dirs.has(path)
    },
    async mkdir(path: string) {
      const parts = path.split('/').filter(Boolean)
      let acc = ''
      for (const p of parts) {
        acc += `/${p}`
        dirs.add(acc)
      }
    },
    async readFile(path: string) {
      const val = files.get(path)
      if (val === undefined) throw new Error(`ENOENT: ${path}`)
      return val
    },
    async writeFile(path: string, data: string) {
      files.set(path, data)
    },
    async readdir(dir: string) {
      const prefix = `${dir.replace(/\/+$/, '')}/`
      const out = new Set<string>()
      for (const k of files.keys()) {
        if (k.startsWith(prefix)) {
          const first = k.slice(prefix.length).split('/')[0]
          if (first) out.add(first)
        }
      }
      for (const d of dirs) {
        if (d.startsWith(prefix)) {
          const first = d.slice(prefix.length).split('/')[0]
          if (first) out.add(first)
        }
      }
      return Array.from(out)
    },
    async stat(path: string) {
      if (files.has(path)) {
        const val = files.get(path)!
        return { isFile: true, isDirectory: false, size: val.length, mtimeMs: Date.now() }
      }
      if (dirs.has(path)) {
        return { isFile: false, isDirectory: true, size: 0, mtimeMs: Date.now() }
      }
      throw new Error(`ENOENT: ${path}`)
    },
    async unlink(path: string) {
      files.delete(path)
    },
    async rmdir(path: string) {
      dirs.delete(path)
    }
  } as unknown as IFileSystem
}

describe('mobile diary before-delete snapshot retention & recovery', () => {
  it('captures before-delete snapshot, scans local history index, and restores deleted diary back to disk', async () => {
    const fs = createMemoryFs()
    const baseDir = '/sandbox/global'
    const syncRoot = '/sandbox/sync-root'

    const mockPathService = {
      getGlobalRegistryDirectory: async () => baseDir,
      getLocalActiveVaultId: async () => 'vault_mob_del',
      getActiveVaultNameForContext: async () => 'Personal',
      getJournalsBaseDirectory: async () => `${syncRoot}/Personal/Journals`
    } as unknown as Parameters<typeof captureMobileDiaryBeforeDeleteSnapshot>[0]['pathService']

    await captureMobileDiaryBeforeDeleteSnapshot({
      fileSystem: fs,
      pathService: mockPathService,
      diary: {
        date: '2026-11-23',
        content: '被误删前保留下来的移动端日记内容',
        tags: ['心情', '备忘'],
        weather: 'cloudy',
        mood: 'calm',
        isFavorite: true
      }
    })

    const scanned = await scanMobileLocalDiaryHistoryEntries({
      fileSystem: fs,
      baseDir
    })
    expect(scanned).toHaveLength(1)
    expect(scanned[0]).toMatchObject({
      vaultKey: 'vault_mob_del',
      dateKey: '2026-11-23',
      snapshotCount: 1
    })

    const listed = await listMobileDiarySnapshots({
      fileSystem: fs,
      baseDir,
      vaultKey: 'vault_mob_del',
      dateStr: '2026-11-23'
    })
    expect(listed).toHaveLength(1)
    expect(listed[0]?.summaryLabel).toBe('删除前保护快照')

    const preview = await getMobileDiarySnapshotPreview({
      fileSystem: fs,
      baseDir,
      vaultKey: 'vault_mob_del',
      dateStr: '2026-11-23',
      id: listed[0]!.id
    })
    expect(preview?.bodyContent).toBe('被误删前保留下来的移动端日记内容')

    const restored = await restoreMobileLocalDiarySnapshotToDisk({
      fileSystem: fs,
      syncRoot,
      relPath: 'Personal/Journals/2026/11/2026-11-23.md',
      dateKey: '2026-11-23',
      bodyContent: preview!.bodyContent,
      tags: preview!.tags,
      weather: preview!.weather,
      mood: preview!.mood,
      isFavorite: preview!.isFavorite
    })
    expect(restored.restoredRelPath).toBe('Personal/Journals/2026/11/2026-11-23.md')
    const restoredRaw = await fs.readFile(`${syncRoot}/${restored.restoredRelPath}`)
    expect(restoredRaw).toContain('date: 2026-11-23')
    expect(restoredRaw).toContain('weather: cloudy')
    expect(restoredRaw).toContain('mood: Peaceful')
    expect(restoredRaw).toContain('is_favorite: true')
    expect(restoredRaw).toContain('#心情 #备忘')
    expect(restoredRaw).toContain('被误删前保留下来的移动端日记内容')
  })
})
