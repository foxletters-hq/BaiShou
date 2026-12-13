import { describe, expect, it } from 'vitest'
import type { IFileSystem, IStoragePathService } from '@baishou/core-mobile'
import { backupIncrementalLocalFile } from '../mobile-incremental-engine-file.ops'
import { listMobileDiarySnapshots } from '../../screens/DiaryScreen/diary-local-history.util'

function createMemFs(initial: Record<string, string> = {}): IFileSystem {
  const files = new Map<string, string>(Object.entries(initial))
  const dirs = new Set<string>()
  const ensureParents = (p: string) => {
    const parts = p.split('/').filter(Boolean)
    let cur = ''
    for (let i = 0; i < parts.length - 1; i++) {
      cur += `/${parts[i]}`
      dirs.add(cur)
    }
  }
  for (const key of files.keys()) ensureParents(key)

  return {
    exists: async (p: string) => files.has(p) || dirs.has(p),
    mkdir: async (p: string) => {
      dirs.add(p)
      ensureParents(p)
    },
    readFile: async (p: string) => {
      const val = files.get(p)
      if (val === undefined) throw new Error(`ENOENT: ${p}`)
      return val
    },
    writeFile: async (p: string, content: string) => {
      ensureParents(p)
      files.set(p, content)
    },
    copyFile: async (src: string, dest: string) => {
      const val = files.get(src)
      if (val === undefined) throw new Error(`ENOENT: ${src}`)
      ensureParents(dest)
      files.set(dest, val)
    },
    unlink: async (p: string) => {
      files.delete(p)
    },
    readdir: async (dir: string) => {
      const prefix = dir.endsWith('/') ? dir : `${dir}/`
      const out = new Set<string>()
      for (const k of files.keys()) {
        if (!k.startsWith(prefix)) continue
        const rest = k.slice(prefix.length)
        const first = rest.split('/')[0]
        if (first) out.add(first)
      }
      return Array.from(out)
    },
    stat: async (p: string) => {
      const val = files.get(p)
      return {
        size: val ? new TextEncoder().encode(val).byteLength : 0,
        mtimeMs: 1_763_000_000_000,
        isDirectory: () => dirs.has(p) && !files.has(p)
      }
    }
  } as unknown as IFileSystem
}

describe('backupIncrementalLocalFile mobile diary history integration', () => {
  it('saves local diary content into diary_history and sync-conflict-backups before overwrite so DiaryHistoryModal can list and restore it', async () => {
    const syncRoot = '/app/storage'
    const globalRegistryDir = '/app/global'
    const relPath = 'DemoSpace/Journals/2026/11/2026-11-13.md'
    const fullPath = `${syncRoot}/${relPath}`
    const localMarkdown = '---\ndate: 2026-11-13\nweather: sunny\n---\n\n移动端冲突前原始内容'

    const memFs = createMemFs({
      [`${syncRoot}/vault_registry.json`]: JSON.stringify([
        { id: 'vault-demo-id', name: 'DemoSpace' }
      ]),
      [fullPath]: localMarkdown
    })

    const pathService = {
      getGlobalRegistryDirectory: async () => globalRegistryDir,
      getRootDirectory: async () => syncRoot
    } as unknown as IStoragePathService

    await backupIncrementalLocalFile(memFs, fullPath, syncRoot, relPath, {
      pathService,
      reason: 'sync-conflict'
    })

    // 验证写入了移动端 diary_history 且可被日记历史版本界面列出
    const snapshots = await listMobileDiarySnapshots({
      fileSystem: memFs,
      baseDir: globalRegistryDir,
      vaultKey: 'vault-demo-id',
      dateStr: '2026-11-13',
      syncRoot
    })
    expect(snapshots).toHaveLength(1)
    expect(snapshots[0]?.reason).toBe('sync-conflict')
    expect(snapshots[0]?.summaryLabel).toBe('同步冲突覆盖前备份')

    // 验证同步根安全磁盘备份目录也留存了原文件副本
    const diskBackups = await memFs.readdir(`${syncRoot}/.baishou/sync-conflict-backups`)
    expect(diskBackups.some((f) => f.endsWith('2026-11-13.md'))).toBe(true)
  })
})
