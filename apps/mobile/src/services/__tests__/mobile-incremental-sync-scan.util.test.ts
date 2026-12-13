import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { IFileSystem } from '@baishou/core-mobile'
import { scanIncrementalSyncFilesForManifest } from '../mobile-incremental-sync-scan.util'

vi.mock('react-native', () => ({
  Platform: { OS: 'android' }
}))

const externalScanIncrementalSyncFiles = vi.fn()
const localScanIncrementalSyncFiles = vi.fn()

vi.mock('expo-baishou-server', () => ({
  externalScanIncrementalSyncFiles: (...args: unknown[]) =>
    externalScanIncrementalSyncFiles(...args),
  localScanIncrementalSyncFiles: (...args: unknown[]) => localScanIncrementalSyncFiles(...args),
  isLocalFsNativeAvailable: () => true
}))

vi.mock('../android-external-fs', () => ({
  isExternalStoragePath: (path: string) => path.startsWith('/storage/'),
  isAndroidAppSandboxPath: (path: string) => path.startsWith('/data/user/'),
  normalizeExternalStoragePath: (path: string) => path
}))

describe('scanIncrementalSyncFilesForManifest', () => {
  beforeEach(() => {
    externalScanIncrementalSyncFiles.mockReset()
    localScanIncrementalSyncFiles.mockReset()
  })

  it('外部存储原生扫描可用时直接返回结果', async () => {
    externalScanIncrementalSyncFiles.mockReturnValue([
      { relPath: 'a.md', size: 10, mtimeMs: 100, isFile: true }
    ])

    const files = await scanIncrementalSyncFilesForManifest(
      {} as IFileSystem,
      '/storage/emulated/0/BaiShou_Root'
    )

    expect(files).toHaveLength(1)
    expect(files[0]?.relPath).toBe('a.md')
    expect(externalScanIncrementalSyncFiles).toHaveBeenCalledWith(
      '/storage/emulated/0/BaiShou_Root'
    )
  })

  it('沙盒路径优先本地原生扫描', async () => {
    localScanIncrementalSyncFiles.mockReturnValue([
      { relPath: 'Personal/note.md', size: 5, mtimeMs: 50, isFile: true }
    ])

    const files = await scanIncrementalSyncFilesForManifest(
      {} as IFileSystem,
      '/data/user/0/com.app/files/BaiShou_Root'
    )

    expect(files).toHaveLength(1)
    expect(files[0]?.relPath).toBe('Personal/note.md')
    expect(localScanIncrementalSyncFiles).toHaveBeenCalled()
    expect(externalScanIncrementalSyncFiles).not.toHaveBeenCalled()
  })

  it('原生扫描返回空结果时回退 JS 扫描', async () => {
    externalScanIncrementalSyncFiles.mockReturnValue([])

    const fileSystem: IFileSystem = {
      readdir: async () => ['note.md'],
      stat: async (path: string) => ({
        isFile: path.endsWith('note.md'),
        isDirectory: false,
        size: 3,
        mtimeMs: 200
      }),
      exists: async () => true,
      readFile: async () => '',
      writeFile: async () => {},
      mkdir: async () => {},
      unlink: async () => {},
      rm: async () => {},
      appendFile: async () => {},
      copyFile: async () => {},
      rename: async () => {}
    }

    const files = await scanIncrementalSyncFilesForManifest(
      fileSystem,
      '/storage/emulated/0/BaiShou_Root'
    )

    expect(files).toHaveLength(1)
    expect(files[0]?.relPath).toBe('note.md')
  })

  it('原生扫描失败时回退 JS 扫描', async () => {
    externalScanIncrementalSyncFiles.mockImplementation(() => {
      throw new Error('native unavailable')
    })

    const fileSystem: IFileSystem = {
      readdir: async () => ['note.md'],
      stat: async (path: string) => ({
        isFile: path.endsWith('note.md'),
        isDirectory: false,
        size: 3,
        mtimeMs: 200
      }),
      exists: async () => true,
      readFile: async () => '',
      writeFile: async () => {},
      mkdir: async () => {},
      unlink: async () => {},
      rm: async () => {},
      appendFile: async () => {},
      copyFile: async () => {},
      rename: async () => {}
    }

    const files = await scanIncrementalSyncFilesForManifest(
      fileSystem,
      '/storage/emulated/0/BaiShou_Root'
    )

    expect(files).toHaveLength(1)
    expect(files[0]?.relPath).toBe('note.md')
  })

  it('原生扫描结果仍需经过 JS 规则二次过滤以兜底旧版原生包', async () => {
    externalScanIncrementalSyncFiles.mockReturnValue([
      { relPath: 'Personal/Graph/nodes/2026-07.jsonl', size: 120, mtimeMs: 100, isFile: true },
      { relPath: 'Personal/Graph/nodes.idmap.json', size: 42, mtimeMs: 100, isFile: true },
      {
        relPath: 'Personal/Graph/nodes/shards.manifest.json',
        size: 88,
        mtimeMs: 100,
        isFile: true
      },
      { relPath: 'Personal/Sessions/s1.json.tmp', size: 15, mtimeMs: 100, isFile: true },
      {
        relPath: 'Personal/Journals/2026-07-01.conflict-1700000000000.md',
        size: 12,
        mtimeMs: 100,
        isFile: true
      }
    ])

    const files = await scanIncrementalSyncFilesForManifest(
      {} as IFileSystem,
      '/storage/emulated/0/BaiShou_Root'
    )

    expect(files.map((f) => f.relPath)).toEqual(['Personal/Graph/nodes/2026-07.jsonl'])
  })

  it('存在 vault_registry.json 时通过白名单过滤未注册目录与根目录散落文件（原生结果二次兜底）', async () => {
    const registryJson = JSON.stringify([
      { id: 'v-personal', name: 'Personal', path: '/storage/emulated/0/BaiShou_Root/Personal' }
    ])
    const fileSystem: IFileSystem = {
      readdir: async () => [],
      stat: async () => ({ isFile: true, isDirectory: false, size: 10, mtimeMs: 100 }),
      exists: async (p: string) => p.endsWith('/vault_registry.json'),
      readFile: async (p: string) => (p.endsWith('/vault_registry.json') ? registryJson : ''),
      writeFile: async () => {},
      mkdir: async () => {},
      unlink: async () => {},
      rm: async () => {},
      appendFile: async () => {},
      copyFile: async () => {},
      rename: async () => {}
    }

    externalScanIncrementalSyncFiles.mockReturnValue([
      { relPath: 'vault_registry.json', size: 100, mtimeMs: 100, isFile: true },
      { relPath: '.baishou/settings/vault_overrides.json', size: 40, mtimeMs: 100, isFile: true },
      { relPath: '.agents/skills/demo/SKILL.md', size: 20, mtimeMs: 100, isFile: true },
      { relPath: 'Personal/Journals/a.md', size: 50, mtimeMs: 100, isFile: true },
      { relPath: 'MyPhotos/holiday.jpg', size: 1200, mtimeMs: 100, isFile: true },
      { relPath: 'stray-root.txt', size: 12, mtimeMs: 100, isFile: true }
    ])

    const files = await scanIncrementalSyncFilesForManifest(
      fileSystem,
      '/storage/emulated/0/BaiShou_Root'
    )

    expect(externalScanIncrementalSyncFiles).toHaveBeenCalledWith(
      '/storage/emulated/0/BaiShou_Root',
      ['Personal']
    )
    expect(files.map((f) => f.relPath)).toEqual([
      'vault_registry.json',
      '.baishou/settings/vault_overrides.json',
      '.agents/skills/demo/SKILL.md',
      'Personal/Journals/a.md'
    ])
  })

  it('JS 扫描回退路径在存在 vault_registry.json 时不进入未注册目录', async () => {
    externalScanIncrementalSyncFiles.mockImplementation(() => {
      throw new Error('native unavailable')
    })

    const registryJson = JSON.stringify([
      { id: 'v-personal', name: 'Personal', path: '/storage/emulated/0/BaiShou_Root/Personal' }
    ])
    const readdirCalls: string[] = []
    const root = '/storage/emulated/0/BaiShou_Root'
    const tree: Record<string, string[]> = {
      [root]: ['vault_registry.json', 'Personal', 'MyPhotos', 'stray.txt'],
      [`${root}/Personal`]: ['note.md'],
      [`${root}/MyPhotos`]: ['pic.jpg']
    }
    const dirSet = new Set([root, `${root}/Personal`, `${root}/MyPhotos`])

    const fileSystem: IFileSystem = {
      readdir: async (dir: string) => {
        readdirCalls.push(dir)
        return tree[dir] ?? []
      },
      stat: async (p: string) => ({
        isFile: !dirSet.has(p),
        isDirectory: dirSet.has(p),
        size: 10,
        mtimeMs: 100
      }),
      exists: async (p: string) => p === `${root}/vault_registry.json`,
      readFile: async (p: string) => (p === `${root}/vault_registry.json` ? registryJson : ''),
      writeFile: async () => {},
      mkdir: async () => {},
      unlink: async () => {},
      rm: async () => {},
      appendFile: async () => {},
      copyFile: async () => {},
      rename: async () => {}
    }

    const files = await scanIncrementalSyncFilesForManifest(fileSystem, root)

    expect(readdirCalls).not.toContain(`${root}/MyPhotos`)
    expect(files.map((f) => f.relPath).sort()).toEqual(['Personal/note.md', 'vault_registry.json'])
  })

  it('原生异步 Promise 扫描成功与拒绝时分别返回结果和回退 JS 扫描', async () => {
    externalScanIncrementalSyncFiles.mockResolvedValueOnce([
      { relPath: 'Personal/Journals/2026/07/01.md', size: 12, mtimeMs: 300, isFile: true }
    ])

    const asyncFiles = await scanIncrementalSyncFilesForManifest(
      {} as IFileSystem,
      '/storage/emulated/0/BaiShou_Root'
    )
    expect(asyncFiles.map((f) => f.relPath)).toEqual(['Personal/Journals/2026/07/01.md'])

    externalScanIncrementalSyncFiles.mockRejectedValueOnce(new Error('async scan failed'))
    const fileSystem: IFileSystem = {
      readdir: async () => ['fallback.md'],
      stat: async (path: string) => ({
        isFile: path.endsWith('fallback.md'),
        isDirectory: false,
        size: 8,
        mtimeMs: 400
      }),
      exists: async () => true,
      readFile: async () => '',
      writeFile: async () => {},
      mkdir: async () => {},
      unlink: async () => {},
      rm: async () => {},
      appendFile: async () => {},
      copyFile: async () => {},
      rename: async () => {}
    }

    const fallbackFiles = await scanIncrementalSyncFilesForManifest(
      fileSystem,
      '/storage/emulated/0/BaiShou_Root'
    )
    expect(fallbackFiles.map((f) => f.relPath)).toEqual(['fallback.md'])
  })
})
