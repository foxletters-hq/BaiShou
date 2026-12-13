import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { createNodeFileSystem, VaultService } from '@baishou/core-desktop'

const {
  mockNotifyVaultRegistryUpdated,
  mockSwitchVaultFast,
  mockWaitForVaultEcosystemResync,
  mockSelectiveResync,
  mockSyncJournalsBatch,
  mockHydrateSessions,
  mockImportSessions,
  mockResetSharedShadowSync,
  mockInvalidatePendingEmbedCountsCache,
  state
} = vi.hoisted(() => ({
  mockNotifyVaultRegistryUpdated: vi.fn(),
  mockSwitchVaultFast: vi.fn(),
  mockWaitForVaultEcosystemResync: vi.fn(async () => undefined),
  mockSelectiveResync: vi.fn(async (..._args: unknown[]) => undefined),
  mockSyncJournalsBatch: vi.fn(async (..._args: unknown[]) => undefined),
  mockHydrateSessions: vi.fn(async (..._args: unknown[]) => ({ hydrated: false })),
  mockImportSessions: vi.fn(async (..._args: unknown[]) => 0),
  mockResetSharedShadowSync: vi.fn(),
  mockInvalidatePendingEmbedCountsCache: vi.fn(),
  state: {
    vaultService: null as unknown as VaultService,
    rootDir: ''
  }
}))

vi.mock('electron', () => ({
  ipcMain: { handle: vi.fn() },
  BrowserWindow: {
    getAllWindows: vi.fn(() => [])
  }
}))

vi.mock('@baishou/database-desktop', () => ({
  alignShadowJournalVaultId: vi.fn(async () => undefined),
  shadowConnectionManager: {
    isConnected: vi.fn(() => false),
    getDb: vi.fn()
  }
}))

vi.mock('../vault.ipc', () => ({
  pathService: {
    getRootDirectory: vi.fn(async () => state.rootDir),
    getVaultDirectory: vi.fn(async (vaultName: string) => path.join(state.rootDir, vaultName)),
    getExternalJournalsDirectory: vi.fn(async () => null),
    getExternalSummariesDirectory: vi.fn(async () => null),
    purgeAgentAvatarBasenames: vi.fn(async () => undefined),
    mirrorGlobalAgentAvatarsIntoVaults: vi.fn(async () => undefined)
  },
  get vaultService() {
    return state.vaultService
  },
  notifyVaultRegistryUpdated: (...args: unknown[]) => mockNotifyVaultRegistryUpdated(...args),
  switchVaultFast: (...args: unknown[]) => mockSwitchVaultFast(...args)
}))

vi.mock('../incremental-sync-service.factory', () => ({
  getSyncService: vi.fn(),
  getOrchestrator: vi.fn()
}))

vi.mock('../../services/shadow-sync.registry', () => ({
  resetSharedShadowSync: (...args: unknown[]) => mockResetSharedShadowSync(...args)
}))

vi.mock('../../services/diary-watcher.service', () => ({
  diaryWatcher: {
    suspendRagSync: vi.fn(() => vi.fn())
  }
}))

vi.mock('../../services/summary-watcher.service', () => ({
  summaryWatcher: {
    suspendSyncEcho: vi.fn(() => vi.fn())
  }
}))

vi.mock('../../services/vault-resync.service', () => ({
  waitForVaultEcosystemResync: () => mockWaitForVaultEcosystemResync()
}))

vi.mock('../../services/bootstrapper.service', () => ({
  globalBootstrapper: {
    selectiveResyncAfterIncrementalSync: (...args: unknown[]) => mockSelectiveResync(...args)
  }
}))

vi.mock('../agent-helpers', () => ({
  getAgentManagers: () => ({
    sessionManager: {
      hydrateSessionsFromDiskIfNeeded: (...args: unknown[]) => mockHydrateSessions(...args),
      importSessionsFromDisk: (...args: unknown[]) => mockImportSessions(...args)
    }
  })
}))

vi.mock('../diary.ipc', () => ({
  getShadowSync: () => ({
    syncJournalsBatch: (...args: unknown[]) => mockSyncJournalsBatch(...args)
  })
}))

vi.mock('../../cache/desktop-main-cache-coordinator', () => ({
  emitSyncMutation: vi.fn()
}))

vi.mock('../../services/pending-embed-counts.service', () => ({
  invalidatePendingEmbedCountsCache: () => mockInvalidatePendingEmbedCountsCache()
}))

vi.mock('../../services/raw-data-source.runtime', () => ({
  runDerivedIndexHydration: vi.fn(async () => undefined)
}))

import { afterIncrementalSync } from '../incremental-sync-plan.ipc'

describe('Desktop afterIncrementalSync strictMode vault adoption and safe auto-switch', () => {
  let tempDir: string
  let localActiveVaultId: string | null

  beforeEach(async () => {
    vi.clearAllMocks()
    tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'baishou-desktop-adopt-'))
    state.rootDir = tempDir
    localActiveVaultId = null

    const mockVaultPathService = {
      getRootDirectory: async () => tempDir,
      getVaultDirectory: async (name: string) => path.join(tempDir, name),
      getVaultSystemDirectory: async (name: string) => path.join(tempDir, name, '.baishou'),
      getLocalActiveVaultId: async () => localActiveVaultId,
      setLocalActiveVaultId: async (id: string | null) => {
        localActiveVaultId = id
      }
    }
    state.vaultService = new VaultService(mockVaultPathService as never, createNodeFileSystem())
    await state.vaultService.initRegistry()
    expect(await state.vaultService.isStrictRegistryMode()).toBe(true)

    mockSwitchVaultFast.mockImplementation(async (targetName: string) => {
      await state.vaultService.switchVault(targetName)
      return state.vaultService.getActiveVault()
    })
  })

  afterEach(async () => {
    await fs.rm(tempDir, { recursive: true, force: true }).catch(() => null)
  })

  async function writeRemoteVaultFixture(
    vaultName: string,
    vaultId: string,
    journalFiles: string[]
  ): Promise<{ downloaded: string[]; metaRaw: string }> {
    const metaRaw = JSON.stringify(
      {
        id: vaultId,
        displayName: vaultName,
        createdAt: '2026-01-10T00:00:00.000Z'
      },
      null,
      2
    )
    await fs.mkdir(path.join(tempDir, vaultName, '.baishou'), { recursive: true })
    await fs.writeFile(path.join(tempDir, vaultName, '.baishou', 'vault.json'), metaRaw, 'utf8')
    const downloaded = [`${vaultName}/.baishou/vault.json`]

    for (const rel of journalFiles) {
      const fullPath = path.join(tempDir, vaultName, rel)
      await fs.mkdir(path.dirname(fullPath), { recursive: true })
      await fs.writeFile(fullPath, `# ${rel}`, 'utf8')
      downloaded.push(`${vaultName}/${rel}`)
    }
    return { downloaded, metaRaw }
  }

  it('adopts downloaded remote vault in strictMode, preserves remote vault.json id, ignores unrelated local folders, and auto-switches when Personal is empty', async () => {
    // 准备空默认 Personal 壳（含 0 消息会话与默认助手）+ 本地无关文件夹
    await fs.mkdir(path.join(tempDir, 'Personal', 'Sessions'), { recursive: true })
    await fs.writeFile(
      path.join(tempDir, 'Personal', 'Sessions', 's-empty.json'),
      JSON.stringify({ id: 's-empty', messages: [] })
    )
    await fs.mkdir(path.join(tempDir, 'UserLocalMovies'), { recursive: true })
    await fs.writeFile(path.join(tempDir, 'UserLocalMovies', 'movie.mp4'), 'bytes')

    const { downloaded, metaRaw } = await writeRemoteVaultFixture(
      'Personal3985',
      'vlt_3985000011112222',
      ['Journals/2026/11/2026-11-28.md', 'Journals/2026/11/2026-11-27.md']
    )

    await afterIncrementalSync({ downloaded, deletedLocal: [] })

    const adopted = state.vaultService.getAllVaults().find((v) => v.name === 'Personal3985')
    expect(adopted?.id).toBe('vlt_3985000011112222')
    expect(state.vaultService.vaultExists('UserLocalMovies')).toBe(false)

    // 远端下载的 vault.json 必须原样保留
    const diskMeta = await fs.readFile(
      path.join(tempDir, 'Personal3985', '.baishou', 'vault.json'),
      'utf8'
    )
    expect(diskMeta).toBe(metaRaw)

    expect(mockSwitchVaultFast).toHaveBeenCalledTimes(1)
    expect(mockSwitchVaultFast).toHaveBeenCalledWith('Personal3985')
    expect(mockWaitForVaultEcosystemResync).toHaveBeenCalledTimes(1)
    expect(mockNotifyVaultRegistryUpdated).toHaveBeenCalled()
    expect(state.vaultService.getActiveVault()?.name).toBe('Personal3985')
  })

  it('registers remote vault and notifies UI without auto-switching when Personal already has a diary markdown', async () => {
    await fs.mkdir(path.join(tempDir, 'Personal', 'Journals', '2026', '11'), { recursive: true })
    await fs.writeFile(
      path.join(tempDir, 'Personal', 'Journals', '2026', '11', '2026-11-29.md'),
      '# user diary'
    )

    const { downloaded } = await writeRemoteVaultFixture('Personal3985', 'vlt_3985000011113333', [
      'Journals/2026/11/2026-11-28.md'
    ])

    await afterIncrementalSync({ downloaded, deletedLocal: [] })

    expect(state.vaultService.vaultExists('Personal3985')).toBe(true)
    expect(mockSwitchVaultFast).not.toHaveBeenCalled()
    expect(mockNotifyVaultRegistryUpdated).toHaveBeenCalledTimes(1)
    expect(state.vaultService.getActiveVault()?.name).toBe('Personal')
  })

  it('never auto-switches when Personal already has a chat session containing a user message', async () => {
    await fs.mkdir(path.join(tempDir, 'Personal', 'Sessions'), { recursive: true })
    await fs.writeFile(
      path.join(tempDir, 'Personal', 'Sessions', 's-chat.json'),
      JSON.stringify({
        id: 's-chat',
        messages: [{ id: 'm1', role: 'user', content: 'hello' }]
      })
    )

    const { downloaded } = await writeRemoteVaultFixture('Personal3985', 'vlt_3985000011114444', [
      'Journals/2026/11/2026-11-28.md'
    ])

    await afterIncrementalSync({ downloaded, deletedLocal: [] })

    expect(state.vaultService.vaultExists('Personal3985')).toBe(true)
    expect(mockSwitchVaultFast).not.toHaveBeenCalled()
    expect(mockNotifyVaultRegistryUpdated).toHaveBeenCalledTimes(1)
    expect(state.vaultService.getActiveVault()?.name).toBe('Personal')
  })

  it('never auto-switches when downloaded files also contain Personal business files', async () => {
    await fs.mkdir(path.join(tempDir, 'Personal', 'Journals', '2026', '11'), { recursive: true })
    await fs.writeFile(
      path.join(tempDir, 'Personal', 'Journals', '2026', '11', '2026-11-28.md'),
      '# synced personal'
    )
    const { downloaded } = await writeRemoteVaultFixture('Personal3985', 'vlt_3985000011115555', [
      'Journals/2026/11/2026-11-28.md',
      'Journals/2026/11/2026-11-27.md'
    ])

    await afterIncrementalSync({
      downloaded: [...downloaded, 'Personal/Journals/2026/11/2026-11-28.md'],
      deletedLocal: []
    })

    expect(state.vaultService.vaultExists('Personal3985')).toBe(true)
    expect(mockSwitchVaultFast).not.toHaveBeenCalled()
    expect(mockNotifyVaultRegistryUpdated).toHaveBeenCalledTimes(1)
  })

  it('auto-switches to the newly registered remote vault with the most downloaded files', async () => {
    const first = await writeRemoteVaultFixture('Work', 'vlt_aaaa000011112222', [
      'Journals/2026/11/2026-11-28.md'
    ])
    const second = await writeRemoteVaultFixture('Personal3985', 'vlt_bbbb000011112222', [
      'Journals/2026/11/2026-11-26.md',
      'Journals/2026/11/2026-11-27.md',
      'Journals/2026/11/2026-11-28.md'
    ])

    await afterIncrementalSync({
      downloaded: [...first.downloaded, ...second.downloaded],
      deletedLocal: []
    })

    expect(state.vaultService.vaultExists('Work')).toBe(true)
    expect(state.vaultService.vaultExists('Personal3985')).toBe(true)
    expect(mockSwitchVaultFast).toHaveBeenCalledWith('Personal3985')
  })
})
