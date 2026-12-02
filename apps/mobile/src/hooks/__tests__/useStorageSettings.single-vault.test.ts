import { describe, expect, it, vi } from 'vitest'
import type { FileStat, IFileSystem } from '@baishou/core-mobile'

vi.mock('@react-navigation/native', () => ({
  useFocusEffect: vi.fn()
}))

vi.mock('@baishou/ui/native', () => ({
  useNativeToast: vi.fn(),
  useDialog: vi.fn()
}))

vi.mock('../../providers/BaishouProvider', () => ({
  useBaishou: vi.fn()
}))

vi.mock('../../services/storage-permission.service', () => ({
  EXTERNAL_STORAGE_ROOT: 'file:///storage/emulated/0/BaiShou',
  hasStoragePermission: vi.fn().mockResolvedValue(true),
  isExternalStorageRequiredError: vi.fn().mockReturnValue(false),
  requestStoragePermission: vi.fn().mockResolvedValue(true)
}))

vi.mock('../../services/path.service', () => ({
  MobileStoragePathService: {
    setConfiguredRootUri: vi.fn()
  }
}))

vi.mock('../../services/storage-migration.service', () => ({
  copyStorageRootContents: vi.fn(),
  isPathInsideRoot: vi.fn().mockReturnValue(false),
  isSameStorageRoot: vi.fn().mockReturnValue(false),
  targetDirectoryHasData: vi.fn().mockResolvedValue(false),
  validateStorageDirectoryWritable: vi.fn().mockResolvedValue(undefined)
}))

vi.mock('../../services/pick-directory.service', () => ({
  pickUserDirectory: vi.fn()
}))

vi.mock('../../lib/onboarding-language.util', () => ({
  resolveMobileBootstrapUiLocale: vi.fn().mockResolvedValue('zh')
}))

vi.mock('../../services/mobile-bootstrapper.service', () => ({
  mobileDataBootstrapper: {
    registerDeps: vi.fn(),
    runWhenVaultReady: vi.fn().mockResolvedValue(undefined)
  }
}))

vi.mock('../../services/mobile-vault-resync.service', () => ({
  scheduleVaultEcosystemResync: vi.fn()
}))

vi.mock('../../services/mobile-vault-watcher.helpers', () => ({
  restartVaultWatchers: vi.fn().mockResolvedValue(undefined)
}))

vi.mock('../../services/mobile-vault-diary-stack.helpers', () => ({
  createVaultBoundDiaryStack: vi.fn()
}))

vi.mock('../../services/mobile-vault-runtime-lifecycle', () => ({
  prepareVaultSwitch: vi.fn().mockResolvedValue(undefined)
}))

import { resolveSingleVaultDirectorySelection } from '../useStorageSettings'
import { preferActiveVaultWithJournalsOnDisk } from '../../services/mobile-vault-bootstrap.helpers'
import {
  isDiaryStackBoundToVault,
  markBoundStackVaultPath,
  switchVaultRuntime
} from '../../services/mobile-vault-runtime-switch'

class InMemoryFs implements IFileSystem {
  private files = new Map<string, string>()
  private dirs = new Set<string>(['/'])

  private norm(p: string): string {
    return (
      p
        .replace(/^file:\/\//, '')
        .replace(/\\/g, '/')
        .replace(/\/+$/, '') || '/'
    )
  }

  async exists(p: string): Promise<boolean> {
    const n = this.norm(p)
    return this.files.has(n) || this.dirs.has(n)
  }

  async mkdir(p: string): Promise<void> {
    const parts = this.norm(p).split('/').filter(Boolean)
    let cur = ''
    for (const part of parts) {
      cur += '/' + part
      this.dirs.add(cur)
    }
  }

  async readFile(p: string): Promise<string> {
    const val = this.files.get(this.norm(p))
    if (val === undefined) throw new Error(`ENOENT: ${p}`)
    return val
  }

  async writeFile(p: string, data: string): Promise<void> {
    const n = this.norm(p)
    const parent = n.slice(0, n.lastIndexOf('/'))
    if (parent) await this.mkdir(parent)
    this.files.set(n, data)
  }

  async appendFile(p: string, data: string): Promise<void> {
    const prev = (await this.exists(p)) ? await this.readFile(p) : ''
    await this.writeFile(p, prev + data)
  }

  async copyFile(src: string, dest: string): Promise<void> {
    await this.writeFile(dest, await this.readFile(src))
  }

  async unlink(p: string): Promise<void> {
    this.files.delete(this.norm(p))
  }

  async readdir(p: string): Promise<string[]> {
    const dir = this.norm(p)
    const prefix = dir === '/' ? '/' : dir + '/'
    const out = new Set<string>()
    for (const f of this.files.keys()) {
      if (f.startsWith(prefix)) {
        const seg = f.slice(prefix.length).split('/')[0]
        if (seg) out.add(seg)
      }
    }
    for (const d of this.dirs) {
      if (d !== dir && d.startsWith(prefix)) {
        const seg = d.slice(prefix.length).split('/')[0]
        if (seg) out.add(seg)
      }
    }
    return Array.from(out)
  }

  async stat(p: string): Promise<FileStat> {
    const n = this.norm(p)
    if (this.files.has(n)) {
      return { isFile: true, isDirectory: false, size: this.files.get(n)!.length, mtimeMs: 1000 }
    }
    if (this.dirs.has(n)) {
      return { isFile: false, isDirectory: true }
    }
    throw new Error(`ENOENT: ${p}`)
  }

  async rename(oldPath: string, newPath: string): Promise<void> {
    await this.writeFile(newPath, await this.readFile(oldPath))
    await this.unlink(oldPath)
  }

  async rm(p: string): Promise<void> {
    const n = this.norm(p)
    const prefix = n + '/'
    for (const f of Array.from(this.files.keys())) {
      if (f === n || f.startsWith(prefix)) this.files.delete(f)
    }
    for (const d of Array.from(this.dirs)) {
      if (d === n || d.startsWith(prefix)) this.dirs.delete(d)
    }
  }
}

describe('Single-vault directory parent auto-detection & external path fallback (Item #9)', () => {
  it('auto-detects single vault folder via .baishou/vault.json and preserves file:// scheme', async () => {
    const fs = new InMemoryFs()
    await fs.writeFile(
      '/storage/emulated/0/Documents/my-vault/.baishou/vault.json',
      JSON.stringify({ id: 'vlt_default' })
    )

    const plainRes = await resolveSingleVaultDirectorySelection(
      fs,
      '/storage/emulated/0/Documents/my-vault'
    )
    expect(plainRes).toEqual({
      isSingleVault: true,
      parentRootPath: '/storage/emulated/0/Documents',
      vaultName: 'my-vault'
    })

    const uriRes = await resolveSingleVaultDirectorySelection(
      fs,
      'file:///storage/emulated/0/Documents/my-vault/'
    )
    expect(uriRes).toEqual({
      isSingleVault: true,
      parentRootPath: 'file:///storage/emulated/0/Documents',
      vaultName: 'my-vault'
    })
  })

  it('auto-detects legacy single vault folder via Journals/ + Assistants/ when vault_registry.json is absent', async () => {
    const fs = new InMemoryFs()
    await fs.mkdir('/storage/emulated/0/Documents/my-vault/Journals')
    await fs.mkdir('/storage/emulated/0/Documents/my-vault/Assistants')

    const res = await resolveSingleVaultDirectorySelection(
      fs,
      '/storage/emulated/0/Documents/my-vault'
    )
    expect(res).toEqual({
      isSingleVault: true,
      parentRootPath: '/storage/emulated/0/Documents',
      vaultName: 'my-vault'
    })
  })

  it('returns isSingleVault: false for multi-vault roots, unsafe device roots, and skip dirs', async () => {
    const fs = new InMemoryFs()
    await fs.writeFile('/storage/emulated/0/Documents/vault_registry.json', '[]')
    await fs.mkdir('/storage/emulated/0/Documents/Journals')
    await fs.mkdir('/storage/emulated/0/Documents/Assistants')

    // Multi-vault root has vault_registry.json -> must NOT promote to parent
    expect(await resolveSingleVaultDirectorySelection(fs, '/storage/emulated/0/Documents')).toEqual(
      { isSingleVault: false }
    )

    // Parent is /storage/emulated/0 (device root) -> must NOT mount entire phone storage as root
    await fs.writeFile('/storage/emulated/0/my-vault/.baishou/vault.json', '{"id":"vlt_1"}')
    expect(await resolveSingleVaultDirectorySelection(fs, '/storage/emulated/0/my-vault')).toEqual({
      isSingleVault: false
    })

    // Misplaced Journals folder inside a directory -> skip dir guard
    await fs.writeFile(
      '/storage/emulated/0/Documents/Journals/.baishou/vault.json',
      '{"id":"vlt_bad"}'
    )
    expect(
      await resolveSingleVaultDirectorySelection(fs, '/storage/emulated/0/Documents/Journals')
    ).toEqual({ isSingleVault: false })
  })

  it('falls back to internal Journals/ in preferActiveVaultWithJournalsOnDisk when external_paths.json points to an empty folder', async () => {
    const fs = new InMemoryFs()
    await fs.mkdir('/root/Personal/Journals')
    await fs.mkdir('/sdcard/empty-external-journals')
    await fs.writeFile('/root/vault/Journals/2026/11/2026-11-12.md', '# Sample Diary 1')
    await fs.writeFile('/root/vault/Journals/2026/11/2026-11-13.md', '# Sample Diary 2')

    const switchVault = vi.fn().mockResolvedValue(undefined)
    const vaultService = {
      getAllVaults: () => [
        { id: 'vlt_p', name: 'Personal', path: '/root/Personal' },
        { id: 'vlt_a', name: 'vault', path: '/root/vault' }
      ],
      getActiveVault: () => ({ id: 'vlt_p', name: 'Personal', path: '/root/Personal' }),
      switchVault
    }
    const pathService = {
      getExternalJournalsDirectory: vi.fn(async (name: string) =>
        name === 'vault' ? '/sdcard/empty-external-journals' : null
      ),
      getExternalSummariesDirectory: vi.fn(async () => null)
    }

    await preferActiveVaultWithJournalsOnDisk({
      vaultService: vaultService as any,
      fileSystem: fs,
      pathService: pathService as any
    })

    expect(switchVault).toHaveBeenCalledWith('vault')
  })

  it('throws when switchVaultRuntime targets a vault missing under current rootDir and tracks bound stack path accurately', async () => {
    const fs = new InMemoryFs()
    await fs.mkdir('/root/Personal')

    const personalVault = {
      id: 'vlt_p',
      name: 'Personal',
      path: '/root/Personal',
      createdAt: new Date(),
      lastAccessedAt: new Date()
    }
    const stack = { shadowRepo: { vaultId: 'vlt_p' } } as any

    expect(await isDiaryStackBoundToVault(stack, personalVault, '/root', fs)).toBe(false)
    markBoundStackVaultPath(stack, '/root/Personal')
    expect(await isDiaryStackBoundToVault(stack, personalVault, '/root', fs)).toBe(true)
    expect(await isDiaryStackBoundToVault(stack, personalVault, '/other-root', fs)).toBe(false)

    const vaultService = {
      getAllVaults: () => [
        personalVault,
        {
          id: 'vlt_a',
          name: 'vault',
          path: '/stale-root/vault',
          createdAt: new Date(),
          lastAccessedAt: new Date()
        }
      ],
      getActiveVault: () => personalVault,
      switchVault: vi.fn()
    }

    await expect(
      switchVaultRuntime('vault', {
        pathService: { getRootDirectory: async () => '/root' } as any,
        vaultService: vaultService as any,
        fileSystem: fs,
        bootstrapDeps: { sessionManager: {} } as any,
        watcherDeps: {} as any,
        currentStack: stack
      })
    ).rejects.toThrow(/Target vault directory does not exist under current storage root/)
    expect(vaultService.switchVault).not.toHaveBeenCalled()
  })
})
