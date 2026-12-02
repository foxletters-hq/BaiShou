import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import fs from 'node:fs/promises'
import os from 'node:os'
import nodePath from 'node:path'
import { VaultService, type IFileSystem } from '@baishou/core-mobile'

const { mockReconcileUserAvatar, mockNotifyThemeRefresh, mockNotifyUserProfileRefresh } =
  vi.hoisted(() => ({
    mockReconcileUserAvatar: vi.fn(async (..._args: unknown[]) => ({ changed: false })),
    mockNotifyThemeRefresh: vi.fn(),
    mockNotifyUserProfileRefresh: vi.fn()
  }))

vi.mock('../../providers/BaishouProvider', () => ({
  useBaishou: vi.fn(() => ({ dbReady: false, services: null }))
}))

vi.mock('../../lib/theme-events', () => ({
  notifyThemeRefresh: () => mockNotifyThemeRefresh(),
  subscribeThemeRefresh: vi.fn(() => () => {})
}))

vi.mock('../../lib/user-profile-refresh-signal', () => ({
  notifyUserProfileRefresh: () => mockNotifyUserProfileRefresh()
}))

vi.mock('../../lib/user-avatar-reconcile.util', () => ({
  reconcileUserAvatarProfileAfterStorageChange: (...args: unknown[]) =>
    mockReconcileUserAvatar(...args)
}))

vi.mock('../../utils/mobile-attachment-image-cache', () => ({
  clearAllAttachmentImageCaches: vi.fn()
}))

vi.mock('../../utils/mobile-diary-attachment-resolver', () => ({
  clearDiaryAttachmentAbsPathCache: vi.fn()
}))

vi.mock('../vault-file-watcher.service', () => ({
  vaultFileWatcher: {
    suspendRagSync: vi.fn(() => vi.fn())
  }
}))

vi.mock('../mobile-pending-embed-counts', () => ({
  clearMobileOrganizePendingSnapshot: vi.fn(),
  invalidateMobilePendingEmbedCountsCache: vi.fn(),
  notifyMobilePendingEmbedCountsChanged: vi.fn()
}))

vi.mock('../mobile-graph-data-changed', () => ({
  notifyGraphDataChanged: vi.fn()
}))

import { runMobileIncrementalAfterSync } from '../mobile-incremental-sync-after.util'

function createTempFsAdapter(): IFileSystem {
  const adapter: Partial<IFileSystem> = {
    exists: async (p: string) => {
      try {
        await fs.access(p)
        return true
      } catch {
        return false
      }
    },
    readFile: async (p: string) => fs.readFile(p, 'utf8'),
    writeFile: async (p: string, content: string) => {
      await fs.mkdir(nodePath.dirname(p), { recursive: true })
      await fs.writeFile(p, content, 'utf8')
    },
    mkdir: async (p: string, opts?: { recursive?: boolean }) => {
      await fs.mkdir(p, { recursive: opts?.recursive ?? true })
    },
    readdir: async (p: string) => fs.readdir(p),
    stat: async (p: string) => {
      const s = await fs.stat(p)
      return {
        isFile: s.isFile(),
        isDirectory: s.isDirectory(),
        size: s.size,
        mtimeMs: s.mtimeMs
      }
    },
    unlink: async (p: string) => fs.unlink(p),
    rm: async (p: string, opts?: { recursive?: boolean; force?: boolean }) => {
      await fs.rm(p, { recursive: opts?.recursive ?? false, force: opts?.force ?? false })
    },
    rename: async (src: string, dst: string) => fs.rename(src, dst),
    copyFile: async (src: string, dst: string) => fs.copyFile(src, dst)
  }
  return adapter as IFileSystem
}

describe('Mobile post-sync strictMode remote vault adoption and safe auto-switch', () => {
  let tempDir: string
  let localActiveVaultId: string | null
  let fileSystem: IFileSystem
  let vaultService: VaultService

  beforeEach(async () => {
    vi.clearAllMocks()
    tempDir = await fs.mkdtemp(nodePath.join(os.tmpdir(), 'baishou-mobile-adopt-'))
    localActiveVaultId = null
    fileSystem = createTempFsAdapter()
    const pathService = {
      getRootDirectory: async () => tempDir,
      getVaultDirectory: async (name: string) => nodePath.join(tempDir, name),
      getVaultSystemDirectory: async (name: string) => nodePath.join(tempDir, name, '.baishou'),
      getLocalActiveVaultId: async () => localActiveVaultId,
      setLocalActiveVaultId: async (id: string | null) => {
        localActiveVaultId = id
      }
    }
    vaultService = new VaultService(pathService as never, fileSystem)
    await vaultService.initRegistry()
    expect(await vaultService.isStrictRegistryMode()).toBe(true)
  })

  afterEach(async () => {
    await fs.rm(tempDir, { recursive: true, force: true }).catch(() => null)
  })

  async function seedRemoteVault(
    vaultName: string,
    vaultId: string,
    relFiles: string[]
  ): Promise<{ downloadedPaths: string[]; metaRaw: string }> {
    const metaRaw = JSON.stringify(
      { id: vaultId, displayName: vaultName, createdAt: '2026-01-10T00:00:00.000Z' },
      null,
      2
    )
    await fs.mkdir(nodePath.join(tempDir, vaultName, '.baishou'), { recursive: true })
    await fs.writeFile(nodePath.join(tempDir, vaultName, '.baishou', 'vault.json'), metaRaw, 'utf8')
    const downloadedPaths = [`${vaultName}/.baishou/vault.json`]
    for (const rel of relFiles) {
      const full = nodePath.join(tempDir, vaultName, rel)
      await fs.mkdir(nodePath.dirname(full), { recursive: true })
      await fs.writeFile(full, `# ${rel}`, 'utf8')
      downloadedPaths.push(`${vaultName}/${rel}`)
    }
    return { downloadedPaths, metaRaw }
  }

  it('adopts remote vault in strictMode preserving vault.json id, notifies UI, and auto-switches when Personal is empty', async () => {
    await fs.mkdir(nodePath.join(tempDir, 'LocalPhotos'), { recursive: true })
    await fs.writeFile(nodePath.join(tempDir, 'LocalPhotos', 'pic.jpg'), 'img')

    const { downloadedPaths, metaRaw } = await seedRemoteVault(
      'Personal3985',
      'vlt_9999000011112222',
      ['Journals/2026/11/2026-11-28.md', 'Journals/2026/11/2026-11-27.md']
    )

    const onVaultRegistryUpdated = vi.fn()
    const switchVault = vi.fn(async (name: string) => {
      await vaultService.switchVault(name)
    })
    const waitForVaultResync = vi.fn(async () => undefined)
    const syncJournalsBatch = vi.fn(async () => undefined)

    await runMobileIncrementalAfterSync(
      {
        uploaded: 0,
        downloaded: downloadedPaths.length,
        deletedLocal: 0,
        deletedRemote: 0,
        conflicts: 0,
        skipped: 0,
        failed: 0,
        downloadedPaths,
        deletedLocalPaths: [],
        deletedRemotePaths: [],
        uploadedPaths: [],
        conflictedPaths: [],
        failedPaths: []
      },
      {
        settingsManager: { get: vi.fn(async () => ({})) } as never,
        pathService: {
          getRootDirectory: vi.fn(async () => tempDir),
          getVaultDirectory: vi.fn(async (name: string) => nodePath.join(tempDir, name)),
          getActiveVaultNameForContext: vi.fn(async () => vaultService.getActiveVault()?.name ?? '')
        } as never,
        fileSystem,
        vaultService,
        bootstrapper: {
          getRegisteredDeps: () => ({ shadowIndexSyncService: { syncJournalsBatch } }),
          runSelectiveResync: vi.fn().mockResolvedValue(undefined)
        } as never,
        reportPostSync: vi.fn(),
        refreshCheckpointForPaths: vi.fn().mockResolvedValue(undefined),
        resolveActiveUserProfileSyncRelPath: vi.fn().mockResolvedValue(null),
        onVaultRegistryUpdated,
        switchVault,
        waitForVaultResync
      }
    )

    expect(vaultService.getAllVaults().find((v) => v.name === 'Personal3985')?.id).toBe(
      'vlt_9999000011112222'
    )
    expect(vaultService.vaultExists('LocalPhotos')).toBe(false)
    expect(
      await fs.readFile(nodePath.join(tempDir, 'Personal3985', '.baishou', 'vault.json'), 'utf8')
    ).toBe(metaRaw)
    expect(switchVault).toHaveBeenCalledWith('Personal3985')
    expect(waitForVaultResync).toHaveBeenCalledTimes(1)
    expect(onVaultRegistryUpdated).toHaveBeenCalledTimes(1)
    expect(syncJournalsBatch).not.toHaveBeenCalled()
  })

  it('registers remote vault and notifies UI without auto-switching when Personal already has user messages', async () => {
    await fs.mkdir(nodePath.join(tempDir, 'Personal', 'Sessions'), { recursive: true })
    await fs.writeFile(
      nodePath.join(tempDir, 'Personal', 'Sessions', 'sess-1.json'),
      JSON.stringify({ id: 'sess-1', messages: [{ id: 'u1', role: 'user', content: 'hi' }] })
    )

    const { downloadedPaths } = await seedRemoteVault('Personal3985', 'vlt_9999000011113333', [
      'Journals/2026/11/2026-11-28.md'
    ])

    const onVaultRegistryUpdated = vi.fn()
    const switchVault = vi.fn(async () => undefined)

    await runMobileIncrementalAfterSync(
      {
        uploaded: 0,
        downloaded: downloadedPaths.length,
        deletedLocal: 0,
        deletedRemote: 0,
        conflicts: 0,
        skipped: 0,
        failed: 0,
        downloadedPaths,
        deletedLocalPaths: [],
        deletedRemotePaths: [],
        uploadedPaths: [],
        conflictedPaths: [],
        failedPaths: []
      },
      {
        settingsManager: { get: vi.fn(async () => ({})) } as never,
        pathService: {
          getRootDirectory: vi.fn(async () => tempDir),
          getVaultDirectory: vi.fn(async (name: string) => nodePath.join(tempDir, name)),
          getActiveVaultNameForContext: vi.fn(async () => 'Personal')
        } as never,
        fileSystem,
        vaultService,
        bootstrapper: {
          getRegisteredDeps: () => ({
            shadowIndexSyncService: { syncJournalsBatch: vi.fn().mockResolvedValue(undefined) }
          }),
          runSelectiveResync: vi.fn().mockResolvedValue(undefined)
        } as never,
        reportPostSync: vi.fn(),
        refreshCheckpointForPaths: vi.fn().mockResolvedValue(undefined),
        resolveActiveUserProfileSyncRelPath: vi.fn().mockResolvedValue(null),
        onVaultRegistryUpdated,
        switchVault
      }
    )

    expect(vaultService.vaultExists('Personal3985')).toBe(true)
    expect(switchVault).not.toHaveBeenCalled()
    expect(onVaultRegistryUpdated).toHaveBeenCalledTimes(1)
    expect(vaultService.getActiveVault()?.name).toBe('Personal')
  })

  it('never auto-switches when Personal has a diary markdown or downloadedPaths contains Personal business files', async () => {
    await fs.mkdir(nodePath.join(tempDir, 'Personal', 'Journals', '2026', '11'), {
      recursive: true
    })
    await fs.writeFile(
      nodePath.join(tempDir, 'Personal', 'Journals', '2026', '11', '2026-11-29.md'),
      '# local diary'
    )
    const { downloadedPaths } = await seedRemoteVault('Personal3985', 'vlt_9999000011114444', [
      'Journals/2026/11/2026-11-28.md'
    ])
    const switchVault = vi.fn(async () => undefined)
    const onVaultRegistryUpdated = vi.fn()

    await runMobileIncrementalAfterSync(
      {
        uploaded: 0,
        downloaded: downloadedPaths.length,
        deletedLocal: 0,
        deletedRemote: 0,
        conflicts: 0,
        skipped: 0,
        failed: 0,
        downloadedPaths: [...downloadedPaths, 'Personal/Journals/2026/11/2026-11-29.md'],
        deletedLocalPaths: [],
        deletedRemotePaths: [],
        uploadedPaths: [],
        conflictedPaths: [],
        failedPaths: []
      },
      {
        settingsManager: { get: vi.fn(async () => ({})) } as never,
        pathService: {
          getRootDirectory: vi.fn(async () => tempDir),
          getVaultDirectory: vi.fn(async (name: string) => nodePath.join(tempDir, name)),
          getActiveVaultNameForContext: vi.fn(async () => 'Personal')
        } as never,
        fileSystem,
        vaultService,
        bootstrapper: {
          getRegisteredDeps: () => ({
            shadowIndexSyncService: { syncJournalsBatch: vi.fn().mockResolvedValue(undefined) }
          }),
          runSelectiveResync: vi.fn().mockResolvedValue(undefined)
        } as never,
        reportPostSync: vi.fn(),
        refreshCheckpointForPaths: vi.fn().mockResolvedValue(undefined),
        resolveActiveUserProfileSyncRelPath: vi.fn().mockResolvedValue(null),
        onVaultRegistryUpdated,
        switchVault
      }
    )

    expect(vaultService.vaultExists('Personal3985')).toBe(true)
    expect(switchVault).not.toHaveBeenCalled()
    expect(onVaultRegistryUpdated).toHaveBeenCalledTimes(1)
  })

  it('auto-switches to the newly registered remote vault with the most downloaded files on mobile', async () => {
    const small = await seedRemoteVault('SideNotes', 'vlt_8888000011112222', [
      'Journals/2026/11/2026-11-28.md'
    ])
    const main = await seedRemoteVault('Personal3985', 'vlt_8888000011113333', [
      'Journals/2026/11/2026-11-26.md',
      'Journals/2026/11/2026-11-27.md',
      'Journals/2026/11/2026-11-28.md'
    ])
    const downloadedPaths = [...small.downloadedPaths, ...main.downloadedPaths]
    const switchVault = vi.fn(async (name: string) => {
      await vaultService.switchVault(name)
    })
    const waitForVaultResync = vi.fn(async () => undefined)
    const onVaultRegistryUpdated = vi.fn()

    await runMobileIncrementalAfterSync(
      {
        uploaded: 0,
        downloaded: downloadedPaths.length,
        deletedLocal: 0,
        deletedRemote: 0,
        conflicts: 0,
        skipped: 0,
        failed: 0,
        downloadedPaths,
        deletedLocalPaths: [],
        deletedRemotePaths: [],
        uploadedPaths: [],
        conflictedPaths: [],
        failedPaths: []
      },
      {
        settingsManager: { get: vi.fn(async () => ({})) } as never,
        pathService: {
          getRootDirectory: vi.fn(async () => tempDir),
          getVaultDirectory: vi.fn(async (name: string) => nodePath.join(tempDir, name)),
          getActiveVaultNameForContext: vi.fn(async () => vaultService.getActiveVault()?.name ?? '')
        } as never,
        fileSystem,
        vaultService,
        reportPostSync: vi.fn(),
        refreshCheckpointForPaths: vi.fn().mockResolvedValue(undefined),
        resolveActiveUserProfileSyncRelPath: vi.fn().mockResolvedValue(null),
        onVaultRegistryUpdated,
        switchVault,
        waitForVaultResync
      }
    )

    expect(vaultService.vaultExists('SideNotes')).toBe(true)
    expect(vaultService.vaultExists('Personal3985')).toBe(true)
    expect(switchVault).toHaveBeenCalledWith('Personal3985')
    expect(waitForVaultResync).toHaveBeenCalledTimes(1)
    expect(onVaultRegistryUpdated).toHaveBeenCalledTimes(1)
  })
})
