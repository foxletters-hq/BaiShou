import { describe, expect, it } from 'vitest'
import type { IFileSystem } from '@baishou/core-mobile'
import {
  DEFAULT_DIARY_HISTORY_MAX_SNAPSHOTS,
  DIARY_HISTORY_MAX_SNAPSHOTS_STORAGE_KEY
} from '@baishou/shared'
import {
  CURRENT_SAVED_STATE_SNAPSHOT_ID,
  cacheMobileCloudSnapshots,
  captureMobileDiarySnapshot,
  getMobileDiarySnapshotPreview,
  getSnapshotFilePath,
  listMobileDiarySnapshots
} from '../diary-local-history.util'
import {
  clearMobileDiaryLocalSnapshots,
  deleteMobileDiaryLocalSnapshot,
  pruneMobileVaultSnapshotsToLimit,
  readDiaryHistoryMaxSnapshotsPreference,
  writeDiaryHistoryMaxSnapshotsPreference,
  type DiaryHistoryPreferenceStorage
} from '../diary-local-history-manage.util'

function createMemoryFs(): IFileSystem {
  const files = new Map<string, string>()
  const dirs = new Set<string>(['/sandbox'])

  return {
    async exists(path: string) {
      return files.has(path) || dirs.has(path)
    },
    async mkdir(path: string) {
      const parts = path.replace(/\/+$/, '').split('/').filter(Boolean)
      let cur = ''
      for (const seg of parts) {
        cur += `/${seg}`
        dirs.add(cur)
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
          const rest = k.slice(prefix.length)
          const slashIdx = rest.indexOf('/')
          out.add(slashIdx >= 0 ? rest.slice(0, slashIdx) : rest)
        }
      }
      for (const d of dirs) {
        if (d.startsWith(prefix)) {
          const rest = d.slice(prefix.length)
          if (rest && !rest.includes('/')) out.add(rest)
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
    async rm(path: string) {
      files.delete(path)
      dirs.delete(path)
    },
    async copyFile(src: string, dest: string) {
      const val = files.get(src)
      if (val === undefined) throw new Error(`ENOENT: ${src}`)
      files.set(dest, val)
    },
    async rename(oldPath: string, newPath: string) {
      const val = files.get(oldPath)
      if (val !== undefined) {
        files.set(newPath, val)
        files.delete(oldPath)
      }
    }
  } as IFileSystem
}

function createMemoryStorage(): DiaryHistoryPreferenceStorage & { raw: Map<string, string> } {
  const raw = new Map<string, string>()
  return {
    raw,
    async getItem(key: string) {
      return raw.get(key) ?? null
    },
    async setItem(key: string, value: string) {
      raw.set(key, value)
    }
  }
}

describe('mobile diary local history snapshots, retention pruning & deletion', () => {
  it('captures, deduplicates, coalesces burst saves, and previews snapshots', async () => {
    const fs = createMemoryFs()
    const t0 = new Date('2026-04-17T10:00:00.000Z')
    const t1 = new Date('2026-04-17T10:00:10.000Z')
    const t2 = new Date('2026-04-17T10:05:00.000Z')

    const first = await captureMobileDiarySnapshot({
      fileSystem: fs,
      baseDir: '/sandbox/.baishou_global',
      vaultKey: 'Personal',
      dateStr: '2026-04-17',
      content: '早上喝了埃塞俄比亚手冲咖啡',
      tags: ['生活'],
      weather: 'sunny',
      mood: 'happy',
      isFavorite: true,
      reason: 'before-edit',
      createdAt: t0
    })
    expect(first).not.toBeNull()

    const duplicate = await captureMobileDiarySnapshot({
      fileSystem: fs,
      baseDir: '/sandbox/.baishou_global',
      vaultKey: 'Personal',
      dateStr: '2026-04-17',
      content: '早上喝了埃塞俄比亚手冲咖啡',
      tags: ['生活'],
      weather: 'sunny',
      mood: 'happy',
      isFavorite: true,
      reason: 'save',
      createdAt: t1
    })
    expect(duplicate).toBeNull()

    const updated = await captureMobileDiarySnapshot({
      fileSystem: fs,
      baseDir: '/sandbox/.baishou_global',
      vaultKey: 'Personal',
      dateStr: '2026-04-17',
      content: '早上喝了埃塞俄比亚手冲咖啡，下午完成了移动端历史版本对齐。',
      tags: ['生活', '开发'],
      weather: 'sunny',
      mood: 'calm',
      isFavorite: true,
      reason: 'save',
      createdAt: t2
    })
    expect(updated).not.toBeNull()

    const list = await listMobileDiarySnapshots({
      fileSystem: fs,
      baseDir: '/sandbox/.baishou_global',
      vaultKey: 'Personal',
      dateStr: '2026-04-17'
    })
    expect(list).toHaveLength(2)
    expect(list[0]!.id).toBe(`local:${updated!.id}`)

    const preview = await getMobileDiarySnapshotPreview({
      fileSystem: fs,
      baseDir: '/sandbox/.baishou_global',
      vaultKey: 'Personal',
      dateStr: '2026-04-17',
      id: list[1]!.id
    })
    expect(preview).not.toBeNull()
    expect(preview!.editorContent).toContain('#生活')
    expect(preview!.editorContent).toContain('早上喝了埃塞俄比亚手冲咖啡')
    expect(preview!.weather).toBe('sunny')
    expect(preview!.isFavorite).toBe(true)
  })

  it('persists maxSnapshots preference and immediately prunes vault snapshots when lowered', async () => {
    const fs = createMemoryFs()
    const storage = createMemoryStorage()
    const baseDir = '/sandbox/.baishou_global'
    const vaultKey = 'Personal'

    expect(await readDiaryHistoryMaxSnapshotsPreference(storage)).toBe(
      DEFAULT_DIARY_HISTORY_MAX_SNAPSHOTS
    )
    const savedLimit = await writeDiaryHistoryMaxSnapshotsPreference(storage, 10)
    expect(savedLimit).toBe(10)
    expect(storage.raw.get(DIARY_HISTORY_MAX_SNAPSHOTS_STORAGE_KEY)).toBe('10')
    expect(await readDiaryHistoryMaxSnapshotsPreference(storage)).toBe(10)

    for (let i = 1; i <= 8; i++) {
      await captureMobileDiarySnapshot({
        fileSystem: fs,
        baseDir,
        vaultKey,
        dateStr: '2026-04-18',
        content: `第 ${i} 版日记内容记录（间隔超过合并窗口以确保独立快照）：${'文字'.repeat(20)}`,
        reason: 'save',
        createdAt: new Date(Date.UTC(2026, 3, 18, 10, i * 2, 0)),
        maxSnapshots: 10
      })
    }

    const beforePrune = await listMobileDiarySnapshots({
      fileSystem: fs,
      baseDir,
      vaultKey,
      dateStr: '2026-04-18'
    })
    expect(beforePrune).toHaveLength(8)

    await writeDiaryHistoryMaxSnapshotsPreference(storage, 5)
    const pruneRes = await pruneMobileVaultSnapshotsToLimit({
      fileSystem: fs,
      baseDir,
      vaultKey,
      maxSnapshots: 5
    })
    expect(pruneRes.prunedCount).toBe(3)

    const afterPrune = await listMobileDiarySnapshots({
      fileSystem: fs,
      baseDir,
      vaultKey,
      dateStr: '2026-04-18'
    })
    expect(afterPrune).toHaveLength(5)
    // 最新第 8 版应完整保留，最旧的 1..3 版被裁剪
    const newestPreview = await getMobileDiarySnapshotPreview({
      fileSystem: fs,
      baseDir,
      vaultKey,
      dateStr: '2026-04-18',
      id: afterPrune[0]!.id
    })
    expect(newestPreview?.bodyContent).toContain('第 8 版')
  })

  it('deletes single local/backup snapshots and clears all local snapshots for a date', async () => {
    const fs = createMemoryFs()
    const baseDir = '/sandbox/.baishou_global'
    const syncRoot = '/sandbox/BaiShou_Root'
    const vaultKey = 'Personal'

    await captureMobileDiarySnapshot({
      fileSystem: fs,
      baseDir,
      vaultKey,
      dateStr: '2026-04-19',
      content: '第一条本机快照正文',
      reason: 'before-edit',
      createdAt: new Date('2026-04-19T08:00:00.000Z')
    })
    await captureMobileDiarySnapshot({
      fileSystem: fs,
      baseDir,
      vaultKey,
      dateStr: '2026-04-19',
      content: '第二条本机快照正文（补充了更多细节与感悟）',
      reason: 'save',
      createdAt: new Date('2026-04-19T09:00:00.000Z')
    })
    await captureMobileDiarySnapshot({
      fileSystem: fs,
      baseDir,
      vaultKey,
      dateStr: '2026-04-20',
      content: '另一天（04-20）的独立快照，不应受 04-19 清空影响',
      reason: 'save',
      createdAt: new Date('2026-04-20T09:00:00.000Z')
    })

    const bakDir = `${syncRoot}/.baishou/cloud-restore-backups`
    await fs.mkdir(bakDir, { recursive: true })
    const backupFileName = '1713520000000_Personal__Journals__2026__04__2026-04-19.md'
    await fs.writeFile(`${bakDir}/${backupFileName}`, '备份文件里的独特旧版本内容')

    const initial = await listMobileDiarySnapshots({
      fileSystem: fs,
      baseDir,
      vaultKey,
      dateStr: '2026-04-19',
      syncRoot
    })
    expect(initial).toHaveLength(3)

    // 单删第一条 local 快照
    const firstLocal = initial.find((item) => item.id.startsWith('local:'))!
    const deleted = await deleteMobileDiaryLocalSnapshot({
      fileSystem: fs,
      baseDir,
      vaultKey,
      dateStr: '2026-04-19',
      id: firstLocal.id,
      syncRoot
    })
    expect(deleted).toBe(true)

    const afterSingleDelete = await listMobileDiarySnapshots({
      fileSystem: fs,
      baseDir,
      vaultKey,
      dateStr: '2026-04-19',
      syncRoot
    })
    expect(afterSingleDelete).toHaveLength(2)

    // 一键清空 2026-04-19 的剩余本机快照与备份文件
    const clearRes = await clearMobileDiaryLocalSnapshots({
      fileSystem: fs,
      baseDir,
      vaultKey,
      dateStr: '2026-04-19',
      syncRoot
    })
    expect(clearRes.clearedCount).toBe(2)
    expect(await fs.exists(getSnapshotFilePath(baseDir, vaultKey, '2026-04-19'))).toBe(false)
    expect(await fs.exists(`${bakDir}/${backupFileName}`)).toBe(false)

    const afterClear = await listMobileDiarySnapshots({
      fileSystem: fs,
      baseDir,
      vaultKey,
      dateStr: '2026-04-19',
      syncRoot
    })
    expect(afterClear).toHaveLength(0)

    // 2026-04-20 的快照完好无损
    const otherDay = await listMobileDiarySnapshots({
      fileSystem: fs,
      baseDir,
      vaultKey,
      dateStr: '2026-04-20',
      syncRoot
    })
    expect(otherDay).toHaveLength(1)
  })

  it('injects local:current fallback when saved journal has no matching snapshot, previews it directly, and blocks deletion', async () => {
    const fs = createMemoryFs()
    const baseDir = '/sandbox/.baishou_global'
    const syncRoot = '/sandbox/BaiShou_Root'
    const vaultKey = 'Personal'
    const journalPath = `${syncRoot}/Personal/Journals/2026/04/2026-04-22.md`

    await fs.writeFile(
      journalPath,
      ['---', 'date: 2026-04-22', '---', '', '#随记', '傍晚在海边散步吹风。'].join('\n')
    )
    await captureMobileDiarySnapshot({
      fileSystem: fs,
      baseDir,
      vaultKey,
      dateStr: '2026-04-22',
      content: '中午草稿（不同于当前落盘内容）',
      reason: 'before-edit',
      createdAt: new Date('2026-04-22T04:00:00.000Z')
    })

    const list = await listMobileDiarySnapshots({
      fileSystem: fs,
      baseDir,
      vaultKey,
      dateStr: '2026-04-22',
      syncRoot,
      journalFilePath: journalPath
    })
    expect(list).toHaveLength(2)
    expect(list[0]!.id).toBe(CURRENT_SAVED_STATE_SNAPSHOT_ID)
    expect(list[0]!.summaryLabel).toBe('当前已保存状态')
    expect(list[0]!.isCurrentDisk).toBe(true)
    expect(Date.parse(list[0]!.createdAt)).toBeGreaterThanOrEqual(Date.parse(list[1]!.createdAt))

    const preview = await getMobileDiarySnapshotPreview({
      fileSystem: fs,
      baseDir,
      vaultKey,
      dateStr: '2026-04-22',
      id: CURRENT_SAVED_STATE_SNAPSHOT_ID,
      syncRoot,
      journalFilePath: journalPath
    })
    expect(preview).not.toBeNull()
    expect(preview!.id).toBe(CURRENT_SAVED_STATE_SNAPSHOT_ID)
    expect(preview!.editorContent).toContain('#随记')
    expect(preview!.editorContent).toContain('傍晚在海边散步吹风。')

    const deleted = await deleteMobileDiaryLocalSnapshot({
      fileSystem: fs,
      baseDir,
      vaultKey,
      dateStr: '2026-04-22',
      id: CURRENT_SAVED_STATE_SNAPSHOT_ID,
      syncRoot
    })
    expect(deleted).toBe(false)
    expect(await fs.exists(journalPath)).toBe(true)
  })

  it('ranks semantically matched disk snapshot first without injecting duplicate local:current', async () => {
    const fs = createMemoryFs()
    const baseDir = '/sandbox/.baishou_global'
    const syncRoot = '/sandbox/BaiShou_Root'
    const vaultKey = 'Personal'
    const journalPath = `${syncRoot}/Personal/Journals/2026/04/2026-04-23.md`

    const matched = await captureMobileDiarySnapshot({
      fileSystem: fs,
      baseDir,
      vaultKey,
      dateStr: '2026-04-23',
      content: '当前最终留在磁盘的版本',
      tags: ['旅行'],
      reason: 'save',
      createdAt: new Date('2026-04-23T08:00:00.000Z')
    })
    await captureMobileDiarySnapshot({
      fileSystem: fs,
      baseDir,
      vaultKey,
      dateStr: '2026-04-23',
      content: '另一份时间戳更晚但未落盘的草稿版本',
      tags: ['旅行'],
      reason: 'before-edit',
      createdAt: new Date('2026-04-23T11:00:00.000Z')
    })
    await fs.writeFile(
      journalPath,
      ['---', 'date: 2026-04-23', '---', '', '#旅行', '当前最终留在磁盘的版本'].join('\r\n')
    )

    const list = await listMobileDiarySnapshots({
      fileSystem: fs,
      baseDir,
      vaultKey,
      dateStr: '2026-04-23',
      syncRoot,
      journalFilePath: journalPath
    })
    expect(list).toHaveLength(2)
    expect(list.some((item) => item.id === CURRENT_SAVED_STATE_SNAPSHOT_ID)).toBe(false)
    expect(list[0]!.id).toBe(`local:${matched!.id}`)
    expect(list[0]!.isCurrentDisk).toBe(true)
  })

  it('does not coalesce rapid save when metadata changes and supports cloud cache backfill within maxSnapshots', async () => {
    const fs = createMemoryFs()
    const baseDir = '/sandbox/.baishou_global'
    const vaultKey = 'Personal'
    const t0 = new Date('2026-11-16T01:26:40.000Z')

    const s1 = await captureMobileDiarySnapshot({
      fileSystem: fs,
      baseDir,
      vaultKey,
      dateStr: '2026-11-16',
      content: '正文完全不变',
      weather: 'sunny',
      reason: 'save',
      createdAt: t0
    })
    const s2 = await captureMobileDiarySnapshot({
      fileSystem: fs,
      baseDir,
      vaultKey,
      dateStr: '2026-11-16',
      content: '正文完全不变',
      weather: 'rainy',
      reason: 'save',
      createdAt: new Date(t0.getTime() + 5_000)
    })
    expect(s1).not.toBeNull()
    expect(s2).not.toBeNull()

    const added = await cacheMobileCloudSnapshots({
      fileSystem: fs,
      baseDir,
      vaultKey,
      dateStr: '2026-11-16',
      maxSnapshots: 3,
      items: [
        {
          rawMarkdown: '---\ndate: 2026-11-16\n---\n\n云端更早版本 r1',
          createdAt: '2026-11-14T05:10:52.000Z',
          clientMtimeMs: Date.parse('2026-11-14T05:10:52.000Z')
        },
        {
          rawMarkdown: '---\ndate: 2026-11-16\n---\n\n云端更早版本 r2',
          createdAt: '2026-11-14T05:11:59.000Z',
          clientMtimeMs: Date.parse('2026-11-14T05:11:59.000Z')
        }
      ]
    })
    expect(added).toBe(2)

    const listed = await listMobileDiarySnapshots({
      fileSystem: fs,
      baseDir,
      vaultKey,
      dateStr: '2026-11-16'
    })
    // 4 items capped to maxSnapshots = 3
    expect(listed).toHaveLength(3)
    expect(listed.some((item) => item.id === `local:${s2!.id}`)).toBe(true)
    expect(listed.some((item) => item.id === `local:${s1!.id}`)).toBe(true)
  })
})
