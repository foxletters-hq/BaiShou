import * as crypto from 'node:crypto'
import * as fs from 'node:fs/promises'
import * as os from 'node:os'
import * as path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  DiaryHistoryLatestProtectedError,
  buildCloudHeadVersionId,
  type BaiShouCloudFileVersionItemDto
} from '@baishou/shared'

type IpcHandler = (event: { sender: unknown }, args?: unknown) => Promise<unknown>

const ipcHandlers = new Map<string, IpcHandler>()
const mockCloudState = {
  syncReady: true,
  relPaths: ['Personal/Journals/2026/10/2026-10-04.md'],
  versions: [] as BaiShouCloudFileVersionItemDto[],
  activeDiskFile: null as { filePath: string; rawMarkdown: string; mtimeMs: number } | null
}
const mockPreviewCloudFn = vi.fn()
const mockDeleteCloudFn = vi.fn()
const mockDownloadForCacheFn = vi.fn()
const mockFetchCloudMaxFn = vi.fn()
const mockSyncCloudMaxFn = vi.fn()

vi.mock('electron', () => ({
  app: {
    getPath: () => os.tmpdir()
  },
  BrowserWindow: {
    fromWebContents: () => null
  },
  ipcMain: {
    handle: vi.fn((channel: string, handler: IpcHandler) => {
      ipcHandlers.set(channel, handler)
    })
  }
}))

vi.mock('../../services/baishou-cloud-session.store', () => ({
  baishouCloudSessionStore: {
    isSyncReady: () => mockCloudState.syncReady,
    onAuthCleared: vi.fn(() => () => undefined)
  }
}))

vi.mock('../baishou-cloud-versions.helper', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../baishou-cloud-versions.helper')>()
  return {
    ...actual,
    collectCloudHistoryMergeCandidates: vi.fn(async () => {
      if (!mockCloudState.syncReady) return []
      return mockCloudState.versions.map((v) => ({
        id: `cloud:${encodeURIComponent(mockCloudState.relPaths[0]!)}::${v.versionId}`,
        createdAt:
          typeof v.clientMtimeMs === 'number'
            ? new Date(v.clientMtimeMs).toISOString()
            : v.createdAt,
        sizeBytes: v.sizeBytes,
        summaryLabel: `r${v.revision}`,
        plainHash: v.clientContentHash ?? null,
        clientMtimeMs: v.clientMtimeMs ?? null,
        isCloudHead: v.versionId.startsWith('head~r'),
        revision: v.revision
      }))
    }),
    downloadCloudFileVersionsForLocalCache: (...args: unknown[]) => mockDownloadForCacheFn(...args),
    fetchCloudHistoryMaxVersions: (...args: unknown[]) => mockFetchCloudMaxFn(...args),
    syncCloudHistoryMaxVersions: (...args: unknown[]) => mockSyncCloudMaxFn(...args),
    previewCloudFileVersionContent: (...args: unknown[]) => mockPreviewCloudFn(...args),
    restoreCloudFileVersionToLocal: vi.fn(),
    deleteCloudFileVersion: (...args: unknown[]) => mockDeleteCloudFn(...args),
    readActiveLocalJournalDiskFile: vi.fn(async () => mockCloudState.activeDiskFile)
  }
})

vi.mock('../diary.ipc', () => ({
  getDiaryManager: vi.fn()
}))

let mockHistoryBaseDir = ''
vi.mock('../../services/diary-local-history.service', async (importOriginal) => {
  const mod = await importOriginal<typeof import('../../services/diary-local-history.service')>()
  return {
    ...mod,
    diaryLocalHistoryService: new mod.DiaryLocalHistoryService({
      baseDirResolver: () => mockHistoryBaseDir
    })
  }
})

vi.mock('../vault.ipc', () => ({
  resolveActiveVaultId: () => 'vault_ipc_test',
  pathService: {
    getActiveVaultPath: async () => null
  }
}))

import { diaryLocalHistoryService } from '../../services/diary-local-history.service'
import { getDiaryManager } from '../diary.ipc'
import { registerDiaryHistoryIPC } from '../diary-history.ipc'

describe('registerDiaryHistoryIPC (merge, latest protection & dual delete)', () => {
  beforeEach(async () => {
    mockHistoryBaseDir = await fs.mkdtemp(path.join(os.tmpdir(), 'baishou-history-ipc-'))
    ipcHandlers.clear()
    mockCloudState.syncReady = true
    mockCloudState.relPaths = ['Personal/Journals/2026/10/2026-10-04.md']
    mockCloudState.versions = []
    mockCloudState.activeDiskFile = null
    mockPreviewCloudFn.mockReset()
    mockDeleteCloudFn.mockReset()
    mockDownloadForCacheFn.mockReset()
    mockFetchCloudMaxFn.mockReset()
    mockSyncCloudMaxFn.mockReset()
    mockDownloadForCacheFn.mockResolvedValue([])
    mockFetchCloudMaxFn.mockResolvedValue(null)
    mockSyncCloudMaxFn.mockImplementation(async (maxVersions: number) => ({
      status: 'synced',
      maxVersions,
      prunedCount: 0
    }))
    // Reset cached maxSnapshots/pendingCloudSync per test
    await diaryLocalHistoryService.setMaxSnapshots({ maxSnapshots: 5, pendingCloudSync: false })
    mockDeleteCloudFn.mockImplementation(async (args?: { versionId?: string }) => {
      if (args?.versionId) {
        mockCloudState.versions = mockCloudState.versions.filter(
          (v) => v.versionId !== args.versionId
        )
      }
      return { prunedCount: 1, freedBytes: 256 }
    })
    vi.mocked(getDiaryManager).mockReturnValue(undefined as never)
    registerDiaryHistoryIPC()
  })

  afterEach(async () => {
    if (mockHistoryBaseDir) {
      await fs.rm(mockHistoryBaseDir, { recursive: true, force: true })
    }
  })

  it('merges same-version local + cloud snapshots, reads preview locally in 0ms, blocks latest deletion, and dual-deletes non-latest merged items', async () => {
    const relPath = 'Personal/Journals/2026/10/2026-10-04.md'
    const t1Ms = Date.parse('2026-10-04T10:00:00.000Z')
    const t2Ms = Date.parse('2026-10-04T11:00:00.000Z')

    // Old revision v1 saved locally + archived on cloud (clientMtimeMs proximity match)
    await diaryLocalHistoryService.captureSnapshot({
      vaultId: 'vault_ipc_test',
      dateStr: '2026-10-04',
      content: `第一版已同步内容 ${'甲'.repeat(25)}`,
      tags: ['纪念'],
      reason: 'save',
      createdAt: new Date(t1Ms + 15)
    })

    // Latest revision v2 matches active on-disk .md file (exact 32-bit MD5 clientContentHash match)
    const v2DiskMarkdown = [
      '---',
      'id: 88',
      'date: 2026-10-04',
      'updated_at: 2026-10-04T11:00:00.120Z',
      '---',
      '',
      `#纪念\n第二版最新同步内容 ${'乙'.repeat(30)}`
    ].join('\n')
    const v2DiskMd5 = crypto.createHash('md5').update(v2DiskMarkdown, 'utf8').digest('hex')
    mockCloudState.activeDiskFile = {
      filePath: 'D:/mock/2026-10-04.md',
      rawMarkdown: v2DiskMarkdown,
      mtimeMs: t2Ms + 120
    }

    await diaryLocalHistoryService.captureSnapshot({
      vaultId: 'vault_ipc_test',
      dateStr: '2026-10-04',
      content: `第二版最新同步内容 ${'乙'.repeat(30)}`,
      tags: ['纪念'],
      reason: 'save',
      createdAt: new Date(t2Ms + 130)
    })

    mockCloudState.versions = [
      {
        versionId: buildCloudHeadVersionId(relPath, 2),
        revision: 2,
        sizeBytes: Buffer.byteLength(v2DiskMarkdown, 'utf8'),
        contentSha256: 'cipher-sha-r2',
        encryptionIvHex: 'aa'.repeat(12),
        clientContentHash: v2DiskMd5,
        clientMtimeMs: t2Ms + 50_000, // Even with drifted mtime, exact disk MD5 pairs v2!
        modifiedByDevice: 'Windows Desktop',
        isLatestGuaranteed: true,
        expiresAt: null,
        createdAt: '2026-10-04T11:00:50.000Z'
      },
      {
        versionId: 'ver-uuid-r1',
        revision: 1,
        sizeBytes: 210,
        contentSha256: 'cipher-sha-r1',
        encryptionIvHex: 'bb'.repeat(12),
        clientContentHash: 'unmatched-legacy-md5',
        clientMtimeMs: t1Ms,
        modifiedByDevice: 'Windows Desktop',
        isLatestGuaranteed: false,
        expiresAt: null,
        createdAt: '2026-10-04T10:00:00.000Z'
      }
    ]

    const listHandler = ipcHandlers.get('diary:list-history')!
    const previewHandler = ipcHandlers.get('diary:preview-history')!
    const deleteHandler = ipcHandlers.get('diary:delete-history')!

    const timeline = (await listHandler({ sender: null }, '2026-10-04')) as Array<{
      id: string
      sources: string[]
      localVersionId?: string
      cloudVersionId?: string
      isLatest: boolean
      isCloudHead?: boolean
    }>

    expect(timeline).toHaveLength(2)
    expect(timeline[0]?.sources).toEqual(['local', 'cloud'])
    expect(timeline[0]?.isLatest).toBe(true)
    expect(timeline[0]?.isCloudHead).toBe(true)
    expect(timeline[0]?.id).toBe(timeline[0]?.localVersionId)

    expect(timeline[1]?.sources).toEqual(['local', 'cloud'])
    expect(timeline[1]?.isLatest).toBe(false)
    expect(timeline[1]?.cloudVersionId).toContain('ver-uuid-r1')

    // Previewing merged item hits local 0ms snapshot without calling cloud decryption
    const preview = (await previewHandler(
      { sender: null },
      {
        dateStr: '2026-10-04',
        versionId: timeline[0]!.id,
        localVersionId: timeline[0]!.localVersionId,
        cloudVersionId: timeline[0]!.cloudVersionId
      }
    )) as { source: string; editorContent: string }
    expect(preview.source).toBe('local')
    expect(preview.editorContent).toContain('第二版最新同步内容')
    expect(mockPreviewCloudFn).not.toHaveBeenCalled()

    // Deleting latest item (timeline[0]) is blocked by DiaryHistoryLatestProtectedError
    await expect(
      deleteHandler(
        { sender: null },
        {
          dateStr: '2026-10-04',
          versionId: timeline[0]!.id,
          localVersionId: timeline[0]!.localVersionId,
          cloudVersionId: timeline[0]!.cloudVersionId
        }
      )
    ).rejects.toThrow(DiaryHistoryLatestProtectedError)
    expect(mockDeleteCloudFn).not.toHaveBeenCalled()

    // Deleting non-latest merged item (timeline[1]) deletes BOTH local snapshot and cloud archive
    const delRes = (await deleteHandler(
      { sender: null },
      {
        dateStr: '2026-10-04',
        versionId: timeline[1]!.id,
        localVersionId: timeline[1]!.localVersionId,
        cloudVersionId: timeline[1]!.cloudVersionId
      }
    )) as { deleted: boolean; source: string }
    expect(delRes).toMatchObject({ deleted: true, source: 'both' })
    expect(mockDeleteCloudFn).toHaveBeenCalledWith({
      relPath,
      versionId: 'ver-uuid-r1'
    })
  })

  it('always injects protected local:current when no snapshot matches saved diary, previews in 0ms, and supports safe batch deletion', async () => {
    const relPath = 'Personal/Journals/2026/10/2026-10-05.md'
    mockCloudState.relPaths = [relPath]
    const currentBody = `当前已保存的最新正文内容 ${'丙'.repeat(24)}`
    const olderBody = `较早修改前草稿内容 ${'丁'.repeat(24)}`
    const diskMd = [
      '---',
      'id: 99',
      'date: 2026-10-05',
      'updated_at: 2026-10-05T14:00:00.000Z',
      '---',
      '',
      `#随笔\n${currentBody}`
    ].join('\n')
    const diskMd5 = crypto.createHash('md5').update(diskMd, 'utf8').digest('hex')

    vi.mocked(getDiaryManager).mockReturnValue({
      findByDate: vi.fn(async () => ({
        id: 99,
        date: new Date('2026-10-05T00:00:00'),
        content: currentBody,
        tags: ['随笔'],
        weather: '',
        mood: '',
        isFavorite: false,
        updatedAt: new Date('2026-10-05T14:00:00.000Z')
      }))
    } as never)

    mockCloudState.activeDiskFile = {
      filePath: 'D:/mock/2026-10-05.md',
      rawMarkdown: diskMd,
      mtimeMs: Date.parse('2026-10-05T14:00:00.000Z')
    }

    const oldSnap = await diaryLocalHistoryService.captureSnapshot({
      vaultId: 'vault_ipc_test',
      dateStr: '2026-10-05',
      content: olderBody,
      tags: ['随笔'],
      reason: 'before-edit',
      createdAt: new Date('2026-10-05T15:00:00.000Z')
    })

    mockCloudState.versions = [
      {
        versionId: buildCloudHeadVersionId(relPath, 5),
        revision: 5,
        sizeBytes: Buffer.byteLength(diskMd, 'utf8'),
        contentSha256: 'sha-r5',
        encryptionIvHex: 'cc'.repeat(12),
        clientContentHash: diskMd5,
        clientMtimeMs: Date.parse('2026-10-05T16:00:00.000Z'),
        modifiedByDevice: 'Windows Desktop',
        isLatestGuaranteed: true,
        expiresAt: null,
        createdAt: '2026-10-05T16:00:00.000Z'
      },
      {
        versionId: 'ver-uuid-r4',
        revision: 4,
        sizeBytes: 180,
        contentSha256: 'sha-r4',
        encryptionIvHex: 'dd'.repeat(12),
        clientContentHash: 'old-hash-r4',
        clientMtimeMs: Date.parse('2026-10-05T13:00:00.000Z'),
        modifiedByDevice: 'Windows Desktop',
        isLatestGuaranteed: false,
        expiresAt: null,
        createdAt: '2026-10-05T13:00:00.000Z'
      }
    ]

    const listHandler = ipcHandlers.get('diary:list-history')!
    const previewHandler = ipcHandlers.get('diary:preview-history')!
    const deleteHandler = ipcHandlers.get('diary:delete-history')!
    const batchDeleteHandler = ipcHandlers.get('diary:batch-delete-history')!

    const timeline = (await listHandler({ sender: null }, '2026-10-05')) as Array<{
      id: string
      sources: string[]
      localVersionId?: string
      cloudVersionId?: string
      summaryLabel?: string
      isLatest: boolean
      isCloudHead?: boolean
    }>

    expect(timeline).toHaveLength(3)
    expect(timeline[0]).toMatchObject({
      id: 'local:current',
      localVersionId: 'local:current',
      sources: ['local', 'cloud'],
      isLatest: true,
      isCloudHead: true
    })
    expect(timeline[0]?.summaryLabel).toContain('当前已保存状态')

    const currentPreview = (await previewHandler(
      { sender: null },
      { dateStr: '2026-10-05', versionId: 'local:current', localVersionId: 'local:current' }
    )) as { source: string; editorContent: string }
    expect(currentPreview.source).toBe('local')
    expect(currentPreview.editorContent).toContain(currentBody)
    expect(mockPreviewCloudFn).not.toHaveBeenCalled()

    await expect(
      deleteHandler({ sender: null }, { dateStr: '2026-10-05', versionId: 'local:current' })
    ).rejects.toThrow(DiaryHistoryLatestProtectedError)

    const batchRes = (await batchDeleteHandler(
      { sender: null },
      {
        dateStr: '2026-10-05',
        items: [
          {
            versionId: 'local:current',
            localVersionId: 'local:current',
            cloudVersionId: timeline[0]!.cloudVersionId
          },
          { versionId: `local:${oldSnap!.id}`, localVersionId: `local:${oldSnap!.id}` },
          {
            versionId: timeline[2]!.id,
            cloudVersionId: timeline[2]!.cloudVersionId
          }
        ]
      }
    )) as { deletedCount: number; deletedIds: string[]; skippedProtectedIds: string[] }

    expect(batchRes.deletedCount).toBe(2)
    expect(batchRes.skippedProtectedIds).toEqual(['local:current'])
    expect(mockDeleteCloudFn).toHaveBeenCalledTimes(1)
    expect(mockDeleteCloudFn).toHaveBeenCalledWith({
      relPath,
      versionId: 'ver-uuid-r4'
    })

    const afterBatch = (await listHandler({ sender: null }, '2026-10-05')) as Array<{ id: string }>
    expect(afterBatch.map((x) => x.id)).toEqual(['local:current'])
  })

  it('keeps an existing semantically-matching local snapshot pinned at timeline[0]', async () => {
    const body = `已落盘且有快照的语义一致内容 ${'戊'.repeat(24)}`
    const snap1 = await diaryLocalHistoryService.captureSnapshot({
      vaultId: 'vault_ipc_test',
      dateStr: '2026-10-06',
      content: body,
      tags: ['工作'],
      reason: 'save',
      createdAt: new Date('2026-10-06T09:00:00.000Z')
    })
    await diaryLocalHistoryService.captureSnapshot({
      vaultId: 'vault_ipc_test',
      dateStr: '2026-10-06',
      content: `另一份时间戳更晚但并非当前主正文的快照 ${'己'.repeat(24)}`,
      tags: ['工作'],
      reason: 'before-edit',
      createdAt: new Date('2026-10-06T12:00:00.000Z')
    })
    vi.mocked(getDiaryManager).mockReturnValue({
      findByDate: vi.fn(async () => ({
        id: 100,
        date: new Date('2026-10-06T00:00:00'),
        content: body,
        tags: ['工作'],
        updatedAt: new Date('2026-10-06T09:00:00.000Z')
      }))
    } as never)

    const listHandler = ipcHandlers.get('diary:list-history')!
    const timeline = (await listHandler({ sender: null }, '2026-10-06')) as Array<{
      id: string
      isLatest: boolean
      summaryLabel?: string
    }>
    expect(timeline).toHaveLength(2)
    expect(timeline[0]?.id).toBe(`local:${snap1!.id}`)
    expect(timeline[0]?.summaryLabel).toBe('保存前快照')
    expect(timeline[0]?.isLatest).toBe(true)
    expect(timeline[1]?.isLatest).toBe(false)
  })

  it('prevents before-edit r3 from hijacking isLatest ahead of synced cloudHead r4 and backfills r1/r2 local snapshots', async () => {
    const relPath = 'Personal/Journals/2026/11/2026-11-16.md'
    mockCloudState.relPaths = [relPath]
    const body = '今日散步与咖啡思考，两百字定稿正文内容。'
    const mkRaw = (updatedAt: string, text: string) =>
      ['---', 'id: 42', 'date: 2026-11-16', `updated_at: ${updatedAt}`, '---', '', text].join('\n')
    const md5Of = (raw: string) => crypto.createHash('md5').update(raw, 'utf8').digest('hex')

    const r1Raw = mkRaw('2026-11-14T05:10:52.000Z', '最早初稿记录')
    const r2Raw = mkRaw('2026-11-14T05:11:59.000Z', '补充傍晚散步')
    const r3Raw = mkRaw('2026-11-14T05:15:00.000Z', body)
    const r4Raw = mkRaw('2026-11-16T01:26:47.000Z', body)

    // Pre-save state was r3Raw when before-edit snapshot was captured at 01:26:47
    mockCloudState.activeDiskFile = {
      filePath: 'D:/mock/2026-11-16.md',
      rawMarkdown: r3Raw,
      mtimeMs: Date.parse('2026-11-14T05:15:00.000Z')
    }
    await diaryLocalHistoryService.captureSnapshot({
      vaultId: 'vault_ipc_test',
      dateStr: '2026-11-16',
      content: body,
      reason: 'before-edit',
      createdAt: new Date('2026-11-16T01:26:47.400Z')
    })

    // Disk and DB are now at r4 (metadata/updated_at saved & synced to cloud head~r4 at 01:26:47.100)
    mockCloudState.activeDiskFile = {
      filePath: 'D:/mock/2026-11-16.md',
      rawMarkdown: r4Raw,
      mtimeMs: Date.parse('2026-11-16T01:26:47.100Z')
    }
    vi.mocked(getDiaryManager).mockReturnValue({
      findByDate: vi.fn(async () => ({
        id: 42,
        date: new Date('2026-11-16T00:00:00'),
        content: body,
        tags: [],
        updatedAt: new Date('2026-11-16T01:26:47.100Z')
      }))
    } as never)

    mockCloudState.versions = [
      {
        versionId: buildCloudHeadVersionId(relPath, 4),
        revision: 4,
        sizeBytes: Buffer.byteLength(r4Raw, 'utf8'),
        contentSha256: 'sha-r4',
        encryptionIvHex: 'aa'.repeat(12),
        clientContentHash: md5Of(r4Raw),
        clientMtimeMs: Date.parse('2026-11-16T01:26:47.100Z'),
        modifiedByDevice: null,
        isLatestGuaranteed: true,
        expiresAt: null,
        createdAt: '2026-11-16T01:26:47.100Z'
      },
      {
        versionId: 'ver-r3',
        revision: 3,
        sizeBytes: Buffer.byteLength(r3Raw, 'utf8'),
        contentSha256: 'sha-r3',
        encryptionIvHex: 'bb'.repeat(12),
        clientContentHash: md5Of(r3Raw),
        clientMtimeMs: Date.parse('2026-11-14T05:15:00.000Z'),
        modifiedByDevice: 'desktop-54b448c6',
        isLatestGuaranteed: false,
        expiresAt: null,
        createdAt: '2026-11-14T05:15:00.000Z'
      },
      {
        versionId: 'ver-r2',
        revision: 2,
        sizeBytes: Buffer.byteLength(r2Raw, 'utf8'),
        contentSha256: 'sha-r2',
        encryptionIvHex: 'cc'.repeat(12),
        clientContentHash: md5Of(r2Raw),
        clientMtimeMs: Date.parse('2026-11-14T05:11:59.000Z'),
        modifiedByDevice: 'desktop-54b448c6',
        isLatestGuaranteed: false,
        expiresAt: null,
        createdAt: '2026-11-14T05:11:59.000Z'
      },
      {
        versionId: 'ver-r1',
        revision: 1,
        sizeBytes: Buffer.byteLength(r1Raw, 'utf8'),
        contentSha256: 'sha-r1',
        encryptionIvHex: 'dd'.repeat(12),
        clientContentHash: md5Of(r1Raw),
        clientMtimeMs: Date.parse('2026-11-14T05:10:52.000Z'),
        modifiedByDevice: 'desktop-54b448c6',
        isLatestGuaranteed: false,
        expiresAt: null,
        createdAt: '2026-11-14T05:10:52.000Z'
      }
    ]

    mockDownloadForCacheFn.mockImplementation(async (targets: Array<{ compositeId: string }>) => {
      const rawByVer: Record<
        string,
        { rawMarkdown: string; createdAt: string; clientMtimeMs: number; cloudPlainHash: string }
      > = {
        'ver-r2': {
          rawMarkdown: r2Raw,
          createdAt: '2026-11-14T05:11:59.000Z',
          clientMtimeMs: Date.parse('2026-11-14T05:11:59.000Z'),
          cloudPlainHash: md5Of(r2Raw)
        },
        'ver-r1': {
          rawMarkdown: r1Raw,
          createdAt: '2026-11-14T05:10:52.000Z',
          clientMtimeMs: Date.parse('2026-11-14T05:10:52.000Z'),
          cloudPlainHash: md5Of(r1Raw)
        }
      }
      return targets
        .map((t) => {
          const vid = t.compositeId.split('::')[1]!
          return rawByVer[vid] ?? null
        })
        .filter((x): x is NonNullable<typeof x> => Boolean(x))
    })

    const listHandler = ipcHandlers.get('diary:list-history')!
    const previewHandler = ipcHandlers.get('diary:preview-history')!
    const timeline = (await listHandler({ sender: null }, '2026-11-16')) as Array<{
      id: string
      sources: string[]
      localVersionId?: string
      cloudVersionId?: string
      sizeBytes: number
      isLatest: boolean
      isCloudHead?: boolean
    }>

    expect(timeline).toHaveLength(4)
    expect(timeline[0]).toMatchObject({
      id: 'local:current',
      localVersionId: 'local:current',
      cloudVersionId: `cloud:${encodeURIComponent(relPath)}::${buildCloudHeadVersionId(relPath, 4)}`,
      sources: ['local', 'cloud'],
      sizeBytes: Buffer.byteLength(r4Raw, 'utf8'),
      isLatest: true,
      isCloudHead: true
    })
    expect(timeline[1]).toMatchObject({
      cloudVersionId: `cloud:${encodeURIComponent(relPath)}::ver-r3`,
      sources: ['local', 'cloud'],
      isLatest: false
    })
    expect(timeline[1]?.isCloudHead).toBeUndefined()
    expect(timeline[2]).toMatchObject({
      cloudVersionId: `cloud:${encodeURIComponent(relPath)}::ver-r2`,
      sources: ['local', 'cloud'],
      isLatest: false
    })
    expect(timeline[3]).toMatchObject({
      cloudVersionId: `cloud:${encodeURIComponent(relPath)}::ver-r1`,
      sources: ['local', 'cloud'],
      isLatest: false
    })
    // Only single head & single latest across entire timeline
    expect(timeline.filter((x) => x.isLatest)).toHaveLength(1)
    expect(timeline.filter((x) => x.isCloudHead)).toHaveLength(1)

    // Backfilled r2 previews directly from local cache at 0ms without calling mockPreviewCloudFn
    const r2Preview = (await previewHandler(
      { sender: null },
      {
        dateStr: '2026-11-16',
        versionId: timeline[2]!.id,
        localVersionId: timeline[2]!.localVersionId,
        cloudVersionId: timeline[2]!.cloudVersionId
      }
    )) as { source: string; editorContent: string }
    expect(r2Preview.source).toBe('local')
    expect(r2Preview.editorContent).toContain('补充傍晚散步')
    expect(mockPreviewCloudFn).not.toHaveBeenCalled()
  })

  it('syncs unified maxSnapshots to cloud on update, reconciles cloud authority on fetch, and flushes pending offline changes when back online', async () => {
    const getSettings = ipcHandlers.get('diary:get-history-settings')!
    const setSettings = ipcHandlers.get('diary:set-history-settings')!

    // Populate 6 local snapshots under maxSnapshots=10
    await setSettings({ sender: null }, { maxSnapshots: 10 })
    const baseMs = Date.parse('2026-11-18T08:00:00.000Z')
    for (let i = 1; i <= 6; i += 1) {
      await diaryLocalHistoryService.captureSnapshot({
        vaultId: 'vault_ipc_test',
        dateStr: '2026-11-18',
        content: `11-18 第 ${i} 版 ${'星'.repeat(i * 25)}`,
        reason: 'save',
        createdAt: new Date(baseMs + i * 60_000)
      })
    }

    // 1. Online lowering to 3 updates cloud + prunes both local and cloud
    mockSyncCloudMaxFn.mockResolvedValueOnce({
      status: 'synced',
      maxVersions: 3,
      prunedCount: 4,
      freedBytes: 2048,
      historyUsedBytes: 1024
    })
    const setRes = (await setSettings({ sender: null }, { maxSnapshots: 3 })) as {
      maxSnapshots: number
      prunedCount: number
      localPrunedCount: number
      cloudPrunedCount: number
      cloudSyncStatus: string
    }
    expect(mockSyncCloudMaxFn).toHaveBeenLastCalledWith(3)
    expect(setRes).toEqual({
      maxSnapshots: 3,
      prunedCount: 7,
      localPrunedCount: 3,
      cloudPrunedCount: 4,
      cloudSyncStatus: 'synced'
    })
    expect(
      await diaryLocalHistoryService.listSnapshots({
        vaultId: 'vault_ipc_test',
        dateStr: '2026-11-18'
      })
    ).toHaveLength(3)

    // 2. Another device updates cloud maxVersions to 2 -> desktop reconciles down to 2
    mockFetchCloudMaxFn.mockResolvedValueOnce(2)
    const reconciled = (await getSettings({ sender: null })) as {
      maxSnapshots: number
      cloudSyncStatus: string
    }
    expect(reconciled).toEqual({ maxSnapshots: 2, cloudSyncStatus: 'synced' })
    expect(
      await diaryLocalHistoryService.listSnapshots({
        vaultId: 'vault_ipc_test',
        dateStr: '2026-11-18'
      })
    ).toHaveLength(2)

    // 3. Offline change marks pendingCloudSync, then flushes to cloud once back online
    mockSyncCloudMaxFn.mockResolvedValueOnce({ status: 'pending' })
    const offlineRes = (await setSettings({ sender: null }, { maxSnapshots: 20 })) as {
      maxSnapshots: number
      cloudSyncStatus: string
    }
    expect(offlineRes.maxSnapshots).toBe(20)
    expect(offlineRes.cloudSyncStatus).toBe('pending')

    mockSyncCloudMaxFn.mockResolvedValueOnce({ status: 'synced', maxVersions: 20, prunedCount: 0 })
    const flushed = (await getSettings({ sender: null })) as {
      maxSnapshots: number
      cloudSyncStatus: string
    }
    expect(mockSyncCloudMaxFn).toHaveBeenLastCalledWith(20)
    expect(flushed).toEqual({ maxSnapshots: 20, cloudSyncStatus: 'synced' })
  })
})
