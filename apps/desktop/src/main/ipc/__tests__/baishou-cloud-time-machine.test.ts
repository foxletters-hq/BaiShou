import * as fs from 'node:fs/promises'
import * as os from 'node:os'
import * as path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  DiaryHistoryLatestProtectedError,
  buildCloudHeadVersionId,
  type BaiShouCloudFileVersionItemDto,
  type BaiShouCloudSyncFileItemDto
} from '@baishou/shared'

const mockCloudRuntime = {
  loggedIn: true,
  syncReady: true,
  subscriptionStatus: 'active' as string | null,
  syncFiles: [] as BaiShouCloudSyncFileItemDto[],
  listFilesError: null as Error | null,
  versionsByPath: new Map<string, BaiShouCloudFileVersionItemDto[]>(),
  pruneCalls: [] as Array<Record<string, unknown>>
}

let mockSyncRoot = ''
let mockHistoryBaseDir = ''
let mockVaults: Array<{ id: string; name: string; path: string }> = []
let mockActiveVaultId = 'vault-personal'

const mockPreviewCloudFn = vi.fn()
const mockDeleteCloudFn = vi.fn()
const mockRestoreCloudFn = vi.fn()
const mockAfterIncrementalSync = vi.fn()

vi.mock('electron', () => ({
  app: { getPath: () => os.tmpdir() },
  BrowserWindow: {
    fromWebContents: () => null,
    getAllWindows: () => []
  },
  ipcMain: { handle: vi.fn() }
}))

vi.mock('../../services/baishou-cloud-session.store', () => ({
  baishouCloudSessionStore: {
    isSyncReady: () => mockCloudRuntime.syncReady,
    getSubscriptionStatus: () => mockCloudRuntime.subscriptionStatus,
    getSessionState: () => ({
      loggedIn: mockCloudRuntime.loggedIn,
      unlocked: mockCloudRuntime.syncReady,
      subscriptionStatus: mockCloudRuntime.subscriptionStatus
    }),
    createIncrementalSyncClient: () => ({
      setVaultPath: vi.fn(),
      listAllSyncFiles: async () => {
        if (mockCloudRuntime.listFilesError) throw mockCloudRuntime.listFilesError
        return mockCloudRuntime.syncFiles
      }
    }),
    createApiClient: () => ({
      pruneSyncVersions: async (body: Record<string, unknown>) => {
        mockCloudRuntime.pruneCalls.push(body)
        return { prunedCount: 2, freedBytes: 1024, historyUsedBytes: 0 }
      }
    })
  }
}))

vi.mock('../baishou-cloud-versions.helper', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../baishou-cloud-versions.helper')>()
  return {
    ...actual,
    listCloudFileVersionsByRelPath: vi.fn(async (relPath: string) => {
      return mockCloudRuntime.versionsByPath.get(relPath) ?? []
    }),
    previewCloudFileVersionContent: (...args: unknown[]) => mockPreviewCloudFn(...args),
    deleteCloudFileVersion: (...args: unknown[]) => mockDeleteCloudFn(...args),
    restoreCloudFileVersionToLocal: (...args: unknown[]) => mockRestoreCloudFn(...args)
  }
})

vi.mock('../incremental-sync-plan.ipc', () => ({
  afterIncrementalSync: (...args: unknown[]) => mockAfterIncrementalSync(...args)
}))

vi.mock('../diary.ipc', () => ({
  getDiaryManager: vi.fn(() => ({
    reloadByDateFromDisk: vi.fn().mockResolvedValue(null),
    findByDate: vi.fn().mockResolvedValue(null)
  }))
}))

vi.mock('../../services/diary-local-history.service', async (importOriginal) => {
  const mod = await importOriginal<typeof import('../../services/diary-local-history.service')>()
  return {
    ...mod,
    diaryLocalHistoryService: new mod.DiaryLocalHistoryService({
      baseDirResolver: () => mockHistoryBaseDir
    })
  }
})

vi.mock('../vault.ipc', async () => {
  const { createNodeFileSystem } = await import('@baishou/core-desktop')
  return {
    fileSystem: createNodeFileSystem(),
    notifyVaultRegistryUpdated: vi.fn(),
    pathService: {
      getRootDirectory: async () => mockSyncRoot,
      getActiveVaultPath: async () =>
        mockVaults.find((v) => v.id === mockActiveVaultId)?.path ?? null
    },
    resolveActiveVault: () => {
      const found = mockVaults.find((v) => v.id === mockActiveVaultId) ?? mockVaults[0]
      return { id: found?.id ?? 'vault-personal', name: found?.name ?? 'Personal' }
    },
    resolveActiveVaultId: () => mockActiveVaultId,
    vaultService: {
      getAllVaults: () => mockVaults,
      getActiveVault: () => mockVaults.find((v) => v.id === mockActiveVaultId) ?? null,
      syncRegistryWithDisk: vi.fn().mockResolvedValue([])
    }
  }
})

import { diaryLocalHistoryService } from '../../services/diary-local-history.service'
import {
  deleteDesktopTimeMachineVersion,
  listDesktopTimeMachineEntryVersions,
  loadDesktopTimeMachineIndex,
  previewDesktopTimeMachineVersion,
  purgeDesktopTimeMachineHistory,
  restoreDesktopTimeMachineVersion
} from '../baishou-cloud-time-machine.helper'

describe('Desktop Time Machine IPC helper (multi-vault index, ghost-cache guard, restore & purge)', () => {
  beforeEach(async () => {
    mockSyncRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'baishou-tm-root-'))
    mockHistoryBaseDir = await fs.mkdtemp(path.join(os.tmpdir(), 'baishou-tm-hist-'))
    mockVaults = [
      { id: 'vault-personal', name: 'Personal', path: path.join(mockSyncRoot, 'Personal') },
      { id: 'vault-work', name: 'Work', path: path.join(mockSyncRoot, 'Work') }
    ]
    mockActiveVaultId = 'vault-personal'
    mockCloudRuntime.loggedIn = true
    mockCloudRuntime.syncReady = true
    mockCloudRuntime.subscriptionStatus = 'active'
    mockCloudRuntime.syncFiles = []
    mockCloudRuntime.listFilesError = null
    mockCloudRuntime.versionsByPath.clear()
    mockCloudRuntime.pruneCalls = []
    mockPreviewCloudFn.mockReset()
    mockDeleteCloudFn.mockReset().mockResolvedValue({ prunedCount: 1, freedBytes: 256 })
    mockRestoreCloudFn.mockReset()
    mockAfterIncrementalSync.mockReset().mockResolvedValue(undefined)
  })

  afterEach(async () => {
    await fs.rm(mockSyncRoot, { recursive: true, force: true }).catch(() => undefined)
    await fs.rm(mockHistoryBaseDir, { recursive: true, force: true }).catch(() => undefined)
  })

  it('merges cloud files with local multi-vault snapshots, filters empty cloud tombstones, and degrades gracefully offline', async () => {
    // Work 小窝有一篇仅本机快照且磁盘已删除的日记
    await diaryLocalHistoryService.captureSnapshot({
      vaultId: 'vault-work',
      dateStr: '2026-10-12',
      content: '工作复盘初稿',
      reason: 'before-delete'
    })

    // Personal 小窝磁盘上存在一篇正常日记
    const activeJournalPath = path.join(
      mockSyncRoot,
      'Personal',
      'Journals',
      '2026',
      '11',
      '2026-11-16.md'
    )
    await fs.mkdir(path.dirname(activeJournalPath), { recursive: true })
    await fs.writeFile(activeJournalPath, '---\ndate: 2026-11-16\n---\n\n今日随记正文', 'utf8')
    await diaryLocalHistoryService.captureSnapshot({
      vaultId: 'vault-personal',
      dateStr: '2026-11-16',
      content: '今日随记正文',
      reason: 'save'
    })

    mockCloudRuntime.syncFiles = [
      {
        filename: 'Personal/Journals/2026/11/2026-11-16.md',
        filePath: 'Personal/Journals/2026/11/2026-11-16.md',
        size: 128,
        contentSha256: 'aa',
        revision: 2,
        changedAtHeadRevision: 2,
        encryptionIvHex: '11',
        isDeleted: false,
        hasArchivedVersions: true,
        lastModified: '2026-11-16T09:00:00.000Z'
      },
      {
        // 空同步墓碑：isDeleted=true 且 hasArchivedVersions=false，且无本机快照 -> 必须过滤
        filename: 'GhostVault/Journals/2026/09/2026-09-01.md',
        filePath: 'GhostVault/Journals/2026/09/2026-09-01.md',
        size: 0,
        contentSha256: 'bb',
        revision: 3,
        changedAtHeadRevision: 3,
        encryptionIvHex: null,
        isDeleted: true,
        hasArchivedVersions: false,
        lastModified: '2026-09-01T09:00:00.000Z'
      },
      {
        // 无标准 YYYY-MM-DD 日期的杂散 .md 与溢出非法日期 -> 必须被共享索引过滤
        filename: 'Personal/Journals/test.md',
        filePath: 'Personal/Journals/test.md',
        size: 64,
        contentSha256: 'cc',
        revision: 1,
        changedAtHeadRevision: 1,
        encryptionIvHex: '22',
        isDeleted: false,
        hasArchivedVersions: true,
        lastModified: '2026-11-10T09:00:00.000Z'
      },
      {
        filename: 'Personal/Journals/2026/02/2026-02-31.md',
        filePath: 'Personal/Journals/2026/02/2026-02-31.md',
        size: 64,
        contentSha256: 'dd',
        revision: 1,
        changedAtHeadRevision: 1,
        encryptionIvHex: '33',
        isDeleted: false,
        hasArchivedVersions: true,
        lastModified: '2026-02-28T09:00:00.000Z'
      }
    ]

    const res = await loadDesktopTimeMachineIndex()
    expect(res.cloudError).toBeNull()
    expect(res.groups.map((g) => g.vaultName)).toEqual(['Personal', 'Work'])

    const personalEntry = res.groups[0]!.entries[0]!
    expect(res.groups[0]!.entries).toHaveLength(1)
    expect(personalEntry.dateKey).toBe('2026-11-16')
    expect(personalEntry.isDeleted).toBe(false)
    expect(personalEntry.hasCloud).toBe(true)
    expect(personalEntry.hasLocal).toBe(true)

    const workEntry = res.groups[1]!.entries[0]!
    expect(workEntry.dateKey).toBe('2026-10-12')
    expect(workEntry.isDeleted).toBe(true)
    expect(workEntry.hasCloud).toBe(false)
    expect(workEntry.hasLocal).toBe(true)

    // 模拟断网报错时，依然能降级返回本机两座小窝的历史快照
    mockCloudRuntime.listFilesError = new Error('fetch failed')
    const offlineRes = await loadDesktopTimeMachineIndex()
    expect(offlineRes.cloudError).toContain('fetch failed')
    expect(offlineRes.groups).toHaveLength(2)
  })

  it('never writes 1970-01-01.json ghost cache on undated entries, while allowing legacy 1970-01-01.json to be listed and purged', async () => {
    mockPreviewCloudFn.mockResolvedValue({
      editorContent: '未注明日期的灵感随笔',
      charCount: 10,
      rawMarkdown: '未注明日期的灵感随笔',
      createdAt: '2026-11-15T08:00:00.000Z'
    })

    for (const nonDateKey of [null, '', '灵感随笔']) {
      const preview = await previewDesktopTimeMachineVersion({
        vaultKey: 'vault-personal',
        vaultDirName: 'Personal',
        vaultName: 'Personal',
        relPath: 'Personal/Journals/灵感随笔.md',
        dateKey: nonDateKey,
        versionId:
          'cloud:Personal%2FJournals%2F%E7%81%B5%E6%84%9F%E9%9A%8F%E7%AC%94.md::ver-undated-1'
      })
      expect(preview?.editorContent).toBe('未注明日期的灵感随笔')
    }

    const vaultHistoryDir = path.join(mockHistoryBaseDir, 'vault-personal')
    const filesAfterUndated = await fs.readdir(vaultHistoryDir).catch(() => [] as string[])
    expect(filesAfterUndated).not.toContain('1970-01-01.json')
    expect(filesAfterUndated).toEqual([])

    // 标准 YYYY-MM-DD 日期预览后正常回填缓存
    await previewDesktopTimeMachineVersion({
      vaultKey: 'vault-personal',
      vaultDirName: 'Personal',
      vaultName: 'Personal',
      relPath: 'Personal/Journals/2026/11/2026-11-15.md',
      dateKey: '2026-11-15',
      versionId: 'cloud:Personal%2FJournals%2F2026%2F11%2F2026-11-15.md::ver-dated-1'
    })
    expect(await fs.readdir(vaultHistoryDir)).toEqual(['2026-11-15.json'])

    // 若本机升级前已遗留旧版 1970-01-01.json 幽灵缓存，可被正常列出并通过彻底清除销毁
    await diaryLocalHistoryService.captureSnapshot({
      vaultId: 'vault-personal',
      dateStr: '1970-01-01',
      content: '旧版遗留幽灵快照内容',
      reason: 'cloud-sync'
    })
    expect(await fs.readdir(vaultHistoryDir)).toContain('1970-01-01.json')

    const legacyDetail = await listDesktopTimeMachineEntryVersions({
      vaultKey: 'vault-personal',
      vaultDirName: 'Personal',
      vaultName: 'Personal',
      relPath: 'Personal/Journals/1970/01/1970-01-01.md',
      dateKey: '1970-01-01'
    })
    expect(legacyDetail.versions).toHaveLength(1)

    await purgeDesktopTimeMachineHistory({
      vaultKey: 'vault-personal',
      vaultDirName: 'Personal',
      vaultName: 'Personal',
      relPath: 'Personal/Journals/1970/01/1970-01-01.md',
      dateKey: '1970-01-01'
    })
    expect(await fs.readdir(vaultHistoryDir)).not.toContain('1970-01-01.json')
  })

  it('restores deleted local-only diary across vaults and backs up existing active diary before overwrite', async () => {
    const snap = await diaryLocalHistoryService.captureSnapshot({
      vaultId: 'vault-work',
      dateStr: '2026-10-20',
      content: '找回的工作周记正文',
      tags: ['复盘'],
      weather: 'sunny',
      reason: 'before-delete'
    })
    expect(snap).not.toBeNull()

    const restored = await restoreDesktopTimeMachineVersion({
      vaultKey: 'vault-work',
      vaultDirName: 'Work',
      vaultName: 'Work',
      relPath: 'Work/Journals/2026/10/2026-10-20.md',
      dateKey: '2026-10-20',
      versionId: `local:${snap!.id}`,
      localVersionId: `local:${snap!.id}`,
      isDeletedEntry: true
    })

    const written = await fs.readFile(restored.localFilePath, 'utf8')
    expect(written).toContain('date: 2026-10-20')
    expect(written).toContain('找回的工作周记正文')
    expect(mockAfterIncrementalSync).toHaveBeenCalledWith({
      downloaded: ['Work/Journals/2026/10/2026-10-20.md'],
      deletedLocal: []
    })

    // 覆盖已有文件前自动拍摄 before-restore 保护快照
    await fs.writeFile(
      restored.localFilePath,
      '---\ndate: 2026-10-20\n---\n\n恢复前正在编辑的新内容',
      'utf8'
    )
    await restoreDesktopTimeMachineVersion({
      vaultKey: 'vault-work',
      vaultDirName: 'Work',
      vaultName: 'Work',
      relPath: 'Work/Journals/2026/10/2026-10-20.md',
      dateKey: '2026-10-20',
      versionId: `local:${snap!.id}`,
      localVersionId: `local:${snap!.id}`,
      isDeletedEntry: false
    })

    const snapshotsAfterOverwrite = await diaryLocalHistoryService.listSnapshots({
      vaultId: 'vault-work',
      dateStr: '2026-10-20'
    })
    expect(snapshotsAfterOverwrite.some((item) => item.reason === 'before-restore')).toBe(true)
  })

  it('protects active latest & cloud-head on single delete, and purges cloud + vault-scoped backups cleanly', async () => {
    const relPath = 'Personal/Journals/2026/11/2026-11-18.md'
    const diskPath = path.join(mockSyncRoot, relPath)
    await fs.mkdir(path.dirname(diskPath), { recursive: true })
    await fs.writeFile(diskPath, '---\ndate: 2026-11-18\n---\n\n最新版本正文', 'utf8')

    const oldLocal = await diaryLocalHistoryService.captureSnapshot({
      vaultId: 'vault-personal',
      dateStr: '2026-11-18',
      content: '较早的本地旧版本',
      reason: 'before-edit',
      createdAt: new Date('2026-11-18T08:00:00.000Z')
    })

    const headVerId = buildCloudHeadVersionId(relPath, 3)
    mockCloudRuntime.versionsByPath.set(relPath, [
      {
        versionId: headVerId,
        revision: 3,
        sizeBytes: 120,
        contentSha256: 'sha256-head',
        encryptionIvHex: 'iv1',
        modifiedByDevice: 'desktop',
        isLatestGuaranteed: true,
        expiresAt: null,
        createdAt: '2026-11-18T10:00:00.000Z'
      },
      {
        versionId: 'ver-archived-1',
        revision: 2,
        sizeBytes: 100,
        contentSha256: 'sha256-old',
        encryptionIvHex: 'iv2',
        modifiedByDevice: 'desktop',
        isLatestGuaranteed: false,
        expiresAt: null,
        createdAt: '2026-11-18T08:05:00.000Z'
      }
    ])

    const detail = await listDesktopTimeMachineEntryVersions({
      vaultKey: 'vault-personal',
      vaultDirName: 'Personal',
      vaultName: 'Personal',
      relPath,
      dateKey: '2026-11-18'
    })
    expect(detail.isDeletedEntry).toBe(false)
    expect(detail.currentDiskContent).toContain('最新版本正文')

    await expect(
      deleteDesktopTimeMachineVersion({
        vaultKey: 'vault-personal',
        vaultDirName: 'Personal',
        vaultName: 'Personal',
        relPath,
        dateKey: '2026-11-18',
        versionId: detail.versions[0]!.id
      })
    ).rejects.toBeInstanceOf(DiaryHistoryLatestProtectedError)

    const delRes = await deleteDesktopTimeMachineVersion({
      vaultKey: 'vault-personal',
      vaultDirName: 'Personal',
      vaultName: 'Personal',
      relPath,
      dateKey: '2026-11-18',
      versionId: `local:${oldLocal!.id}`,
      localVersionId: `local:${oldLocal!.id}`,
      cloudVersionId: `cloud:${encodeURIComponent(relPath)}::ver-archived-1`
    })
    expect(delRes.deletedCloud).toBe(true)
    expect(delRes.deletedLocal).toBe(true)

    // 验证彻底清除仅删除目标小窝的恢复备份，绝不误删其他小窝同日备份
    const bakDir = path.join(mockSyncRoot, '.baishou', 'cloud-restore-backups')
    await fs.mkdir(bakDir, { recursive: true })
    const personalBak = path.join(bakDir, '1700000001_Personal__Journals__2026__11__2026-11-18.md')
    const workSameDateBak = path.join(bakDir, '1700000002_Work__Journals__2026__11__2026-11-18.md')
    await fs.writeFile(personalBak, 'bak-personal', 'utf8')
    await fs.writeFile(workSameDateBak, 'bak-work', 'utf8')

    await purgeDesktopTimeMachineHistory({
      vaultKey: 'vault-personal',
      vaultDirName: 'Personal',
      vaultName: 'Personal',
      relPath,
      dateKey: '2026-11-18',
      archivedCloudVersionIds: ['ver-archived-1']
    })

    expect(mockCloudRuntime.pruneCalls[0]).toMatchObject({
      filePath: relPath,
      keepLatestOne: false,
      keepCount: 0
    })
    const remainingBaks = await fs.readdir(bakDir)
    expect(remainingBaks).toEqual(['1700000002_Work__Journals__2026__11__2026-11-18.md'])
  })

  it('marks cloud-active remote vault entry as non-deleted even when not yet synced onto local disk', async () => {
    const remoteOnlyRelPath = 'DemoSpace_2/Journals/2026/11/2026-11-01.md'
    const remoteHeadId = buildCloudHeadVersionId(remoteOnlyRelPath, 1)
    mockCloudRuntime.versionsByPath.set(remoteOnlyRelPath, [
      {
        versionId: remoteHeadId,
        revision: 1,
        sizeBytes: 320,
        contentSha256: 'sha256-remote-head',
        encryptionIvHex: 'iv-remote',
        modifiedByDevice: 'mobile-android',
        isLatestGuaranteed: true,
        expiresAt: null,
        createdAt: '2026-11-01T09:30:00.000Z'
      }
    ])

    const activeRemoteDetail = await listDesktopTimeMachineEntryVersions({
      vaultKey: 'DemoSpace_2',
      vaultDirName: 'DemoSpace_2',
      vaultName: 'DemoSpace_2',
      relPath: remoteOnlyRelPath,
      dateKey: '2026-11-01'
    })
    expect(activeRemoteDetail.currentDiskContent).toBeNull()
    expect(activeRemoteDetail.versions).toHaveLength(1)
    expect(activeRemoteDetail.versions[0]?.isCloudHead).toBe(true)
    expect(activeRemoteDetail.isDeletedEntry).toBe(false)

    // 当云端仅剩历史归档快照（无在线 head）且本机无文件时，才应判定为已删除
    const deletedRemoteRelPath = 'DemoSpace_2/Journals/2026/10/2026-10-01.md'
    mockCloudRuntime.versionsByPath.set(deletedRemoteRelPath, [
      {
        versionId: 'ver-deleted-only-1',
        revision: 2,
        sizeBytes: 210,
        contentSha256: 'sha256-archived',
        encryptionIvHex: 'iv-archived',
        modifiedByDevice: 'mobile-android',
        isLatestGuaranteed: true,
        expiresAt: null,
        createdAt: '2026-10-01T12:00:00.000Z'
      }
    ])

    const deletedRemoteDetail = await listDesktopTimeMachineEntryVersions({
      vaultKey: 'DemoSpace_2',
      vaultDirName: 'DemoSpace_2',
      vaultName: 'DemoSpace_2',
      relPath: deletedRemoteRelPath,
      dateKey: '2026-10-01'
    })
    expect(deletedRemoteDetail.isDeletedEntry).toBe(true)
  })

  it('isolates Time Machine index from foreign local snapshots belonging to other storage roots or previous accounts', async () => {
    await diaryLocalHistoryService.captureSnapshot({
      vaultId: 'vault-personal',
      dateStr: '2026-12-01',
      content: '当前账号的小窝日记',
      reason: 'save'
    })
    await diaryLocalHistoryService.captureSnapshot({
      vaultId: 'vlt_foreign_other_account_999',
      dateStr: '2026-11-28',
      content: '其他存储根目录或历史账号的私密日记快照',
      reason: 'before-edit'
    })

    const res = await loadDesktopTimeMachineIndex()
    expect(res.groups.map((g) => g.vaultKey)).toEqual(['vault-personal'])
    expect(res.groups.some((g) => g.vaultKey === 'vlt_foreign_other_account_999')).toBe(false)
  })
})
