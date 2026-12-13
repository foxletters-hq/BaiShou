import { describe, expect, it } from 'vitest'
import type { IFileSystem } from '@baishou/core-mobile'
import { captureMobileDiarySnapshot, listMobileDiarySnapshots } from '../diary-local-history.util'
import { pruneMobileVaultSnapshotsToLimit } from '../diary-local-history-manage.util'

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
    async unlink(path: string) {
      files.delete(path)
    }
  } as IFileSystem
}

describe('pruneMobileVaultSnapshotsToLimit across vaults and restore backups', () => {
  it('prunes all vaults plus .baishou/cloud-restore-backups and caps listed items to maxSnapshots', async () => {
    const fs = createMemoryFs()
    const baseDir = '/sandbox/.baishou_global'
    const syncRoot = '/sandbox/BaiShou_Root'

    for (let i = 1; i <= 6; i++) {
      await captureMobileDiarySnapshot({
        fileSystem: fs,
        baseDir,
        vaultKey: 'VaultA',
        dateStr: '2026-11-20',
        content: `VaultA 第 ${i} 版内容 ${'甲'.repeat(i * 25)}`,
        reason: 'save',
        createdAt: new Date(Date.UTC(2026, 10, 20, 8, i * 2, 0)),
        maxSnapshots: 10
      })
      await captureMobileDiarySnapshot({
        fileSystem: fs,
        baseDir,
        vaultKey: 'VaultB',
        dateStr: '2026-11-20',
        content: `VaultB 第 ${i} 版内容 ${'乙'.repeat(i * 25)}`,
        reason: 'save',
        createdAt: new Date(Date.UTC(2026, 10, 20, 9, i * 2, 0)),
        maxSnapshots: 10
      })
    }

    const bakDir = `${syncRoot}/.baishou/cloud-restore-backups`
    await fs.mkdir(bakDir, { recursive: true })
    for (let i = 1; i <= 5; i++) {
      const ts = Date.UTC(2026, 10, 20, 7, i * 2, 0)
      await fs.writeFile(
        `${bakDir}/${ts}_VaultA__Journals__2026__11__2026-11-20.md`,
        `---\ndate: 2026-11-20\n---\n\n恢复备份内容 ${i} ${'丙'.repeat(i * 15)}`
      )
    }

    // Prune all vaults + restore backups down to 3 (VaultA -3, VaultB -3, backups 5 -> 2 = -3 => total 9)
    const pruned = await pruneMobileVaultSnapshotsToLimit({
      fileSystem: fs,
      baseDir,
      vaultKey: 'VaultA',
      pruneAllVaults: true,
      syncRoot,
      maxSnapshots: 3
    })
    expect(pruned.prunedCount).toBe(9)

    const remainingBackups = await fs.readdir(bakDir)
    expect(remainingBackups).toHaveLength(2)

    const listedA = await listMobileDiarySnapshots({
      fileSystem: fs,
      baseDir,
      vaultKey: 'VaultA',
      dateStr: '2026-11-20',
      syncRoot,
      maxSnapshots: 3
    })
    const listedB = await listMobileDiarySnapshots({
      fileSystem: fs,
      baseDir,
      vaultKey: 'VaultB',
      dateStr: '2026-11-20',
      syncRoot,
      maxSnapshots: 3
    })
    expect(listedA).toHaveLength(3)
    expect(listedB).toHaveLength(3)
  })
})
