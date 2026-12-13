import fs from 'node:fs'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'

vi.mock('react-native', () => ({
  Platform: { OS: 'android' }
}))

vi.mock('@react-native-async-storage/async-storage', () => ({
  default: {
    getItem: vi.fn(async () => null),
    setItem: vi.fn(async () => {}),
    removeItem: vi.fn(async () => {})
  }
}))

vi.mock('../../../cache/mobile-cache-coordinator', () => ({
  emitSyncMutation: vi.fn()
}))

import {
  BaiShouCloudHeadProtectedError,
  DiaryHistoryLatestProtectedError,
  buildCloudHeadVersionId,
  i18n,
  md5HexCrossPlatform
} from '@baishou/shared'
import type { IFileSystem } from '@baishou/core-mobile'
import {
  mobileBaiShouCloudSessionStore,
  type MobilePersistedCloudSession
} from '../../../services/mobile-baishou-cloud-session.store'
import { pruneMobileCloudFileVersion } from '../../../services/mobile-baishou-cloud-versions.service'
import {
  buildMobileMergedDiaryHistoryTimeline,
  deleteMobileHistoryVersionItem,
  previewMobileHistoryVersionItem
} from '../diary-history-timeline.util'
import {
  CURRENT_SAVED_STATE_SNAPSHOT_ID,
  cacheMobileCloudSnapshots,
  captureMobileDiarySnapshot,
  listMobileDiarySnapshots
} from '../diary-local-history.util'
import { clearMobileDiaryLocalSnapshots } from '../diary-local-history-manage.util'

function createSimpleFs(): IFileSystem {
  const files = new Map<string, string>()
  const dirs = new Set<string>(['/sandbox'])
  return {
    async exists(p: string) {
      return files.has(p) || dirs.has(p)
    },
    async mkdir(p: string) {
      dirs.add(p)
    },
    async readFile(p: string) {
      const v = files.get(p)
      if (v === undefined) throw new Error(`ENOENT: ${p}`)
      return v
    },
    async writeFile(p: string, data: string) {
      files.set(p, data)
    },
    async readdir(dir: string) {
      const prefix = `${dir.replace(/\/+$/, '')}/`
      const out: string[] = []
      for (const k of files.keys()) {
        if (k.startsWith(prefix)) {
          const rest = k.slice(prefix.length)
          if (!rest.includes('/')) out.push(rest)
        }
      }
      return out
    },
    async unlink(p: string) {
      files.delete(p)
    }
  } as unknown as IFileSystem
}

const mockUnlockedSession: MobilePersistedCloudSession = {
  apiBaseUrl: 'https://cloud.example.com',
  deviceId: 'dev_test_01',
  user: null,
  accessToken: 'tok_valid',
  refreshToken: 'ref_valid',
  dekHex: 'a'.repeat(64)
}

describe('mobile cloud history version prune & DiaryAppBar interpolation parity', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('rejects deleting cloud-head live main file before issuing network request', async () => {
    vi.spyOn(mobileBaiShouCloudSessionStore, 'ensureLoaded').mockResolvedValue(mockUnlockedSession)
    vi.spyOn(mobileBaiShouCloudSessionStore, 'peekCached').mockReturnValue(mockUnlockedSession)
    const fetchSpy = vi.spyOn(globalThis, 'fetch')

    await expect(
      pruneMobileCloudFileVersion({
        versionId: 'cloud-head:Personal/Journals/2026/04/2026-04-17.md',
        filePath: 'Personal/Journals/2026/04/2026-04-17.md'
      })
    ).rejects.toBeInstanceOf(BaiShouCloudHeadProtectedError)

    expect(fetchSpy).not.toHaveBeenCalled()
  })

  it('posts versionId and normalized filePath to /v1/sync/versions/prune for cloud archive versions', async () => {
    vi.spyOn(mobileBaiShouCloudSessionStore, 'ensureLoaded').mockResolvedValue(mockUnlockedSession)
    vi.spyOn(mobileBaiShouCloudSessionStore, 'peekCached').mockReturnValue(mockUnlockedSession)
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(
        JSON.stringify({
          ok: true,
          data: { prunedCount: 1, freedBytes: 1024, historyUsedBytes: 2048 }
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      )
    )

    const result = await pruneMobileCloudFileVersion({
      versionId: 'ver_archive_001',
      filePath: 'Personal\\Journals\\2026\\04\\2026-04-17.md'
    })

    expect(result).toEqual({
      prunedCount: 1,
      freedBytes: 1024,
      historyUsedBytes: 2048
    })
    expect(fetchSpy).toHaveBeenCalledTimes(1)
    const [url, init] = fetchSpy.mock.calls[0]!
    expect(url).toBe('https://cloud.example.com/v1/sync/versions/prune')
    expect(init?.method).toBe('POST')
    expect(JSON.parse(String(init?.body))).toEqual({
      versionId: 'ver_archive_001',
      filePath: 'Personal/Journals/2026/04/2026-04-17.md'
    })
  })

  it('interpolates diary count keys via {{count}} without exposing literal placeholders on mobile DiaryAppBar', () => {
    const appBarPath = path.resolve(__dirname, '../components/DiaryAppBar.tsx')
    const appBarSrc = fs.readFileSync(appBarPath, 'utf8')
    expect(appBarSrc).not.toContain('.replace(')
    expect(appBarSrc).not.toContain('month_entry_count')
    expect(appBarSrc).toContain(
      "t('diary.search_entry_count', '找到 {{count}} 篇', { count: baseCount })"
    )

    const renderedTotal = i18n.t('diary.total_entry_count', '共 {{count}} 篇', { count: 42 })
    const renderedMonth = i18n.t('diary.month_entry_count', '本月 {{count}} 篇', { count: 12 })
    const renderedSearch = i18n.t('diary.search_entry_count', '找到 {{count}} 篇', { count: 3 })
    for (const text of [renderedTotal, renderedMonth, renderedSearch]) {
      expect(text).not.toContain('{{count}}')
      expect(text).not.toContain('$count')
    }
    expect(renderedTotal).toContain('42')
  })

  it('merges identical local + cloud versions, reads preview locally in 0ms, protects latest, deletes dual older archives, and degrades on clear-local', async () => {
    const memFs = createSimpleFs()
    const baseDir = '/sandbox/.baishou_global'
    const syncRoot = '/sandbox/BaiShou_Root'
    const vaultKey = 'Personal'
    const relPath = 'Personal/Journals/2026/04/2026-04-21.md'
    const journalPath = `${syncRoot}/${relPath}`

    const tOld = new Date('2026-04-21T08:00:00.000Z')
    const tLatest = new Date('2026-04-21T10:00:00.000Z')

    // v1 (older archive saved locally and synced to cloud within mtime tolerance)
    await captureMobileDiarySnapshot({
      fileSystem: memFs,
      baseDir,
      vaultKey,
      dateStr: '2026-04-21',
      content: '早上写下的初版日记正文',
      tags: ['日常'],
      reason: 'save',
      createdAt: tOld
    })

    // v2 (latest version on disk & synced to cloud head with exact 32-char MD5 clientContentHash)
    const diskMarkdown = [
      '---',
      'date: 2026-04-21',
      '---',
      '',
      '#日常',
      '晚上补充后的最终版日记'
    ].join('\n')
    await memFs.writeFile(journalPath, diskMarkdown)
    const diskMd5 = md5HexCrossPlatform(new TextEncoder().encode(diskMarkdown))

    await captureMobileDiarySnapshot({
      fileSystem: memFs,
      baseDir,
      vaultKey,
      dateStr: '2026-04-21',
      content: '晚上补充后的最终版日记',
      tags: ['日常'],
      reason: 'before-edit',
      // Intentionally hours later to prove exact disk MD5 Pass-1 matching works regardless of timestamp gap
      createdAt: new Date('2026-04-21T18:30:00.000Z')
    })

    const localItems = await listMobileDiarySnapshots({
      fileSystem: memFs,
      baseDir,
      vaultKey,
      dateStr: '2026-04-21',
      syncRoot,
      journalFilePath: journalPath
    })
    expect(localItems).toHaveLength(2)

    const cloudVersions = [
      {
        versionId: `cloud-head:${relPath}`,
        filePath: relPath,
        revision: 2,
        sizeBytes: 256,
        contentSha256: 'b'.repeat(64),
        encryptionIvHex: 'c'.repeat(24),
        clientContentHash: diskMd5,
        clientMtimeMs: tLatest.getTime(),
        modifiedByDevice: 'Windows Desktop',
        createdAt: tLatest.toISOString(),
        expiresAt: '2026-05-21T10:00:00.000Z',
        isLatestGuaranteed: true
      },
      {
        versionId: 'ver_archive_old',
        filePath: relPath,
        revision: 1,
        sizeBytes: 180,
        contentSha256: 'd'.repeat(64),
        encryptionIvHex: 'e'.repeat(24),
        clientContentHash: 'f'.repeat(32),
        clientMtimeMs: tOld.getTime() + 600,
        modifiedByDevice: 'Pixel',
        createdAt: tOld.toISOString(),
        expiresAt: '2026-05-21T08:00:00.000Z',
        isLatestGuaranteed: false
      }
    ]

    const timeline = buildMobileMergedDiaryHistoryTimeline({
      localItems,
      cloudVersions,
      relPath
    })
    // 2 local + 2 cloud collapse cleanly into 2 dual-source timeline items!
    expect(timeline).toHaveLength(2)
    expect(timeline[0]?.sources).toEqual(['local', 'cloud'])
    expect(timeline[0]?.isLatest).toBe(true)
    expect(timeline[0]?.isCloudHead).toBe(true)
    expect(timeline[1]?.sources).toEqual(['local', 'cloud'])
    expect(timeline[1]?.isLatest).toBe(false)
    expect(timeline[1]?.isCloudHead).toBeUndefined()

    // Preview on merged item reads locally without invoking cloud decrypt
    const cloudPreviewSpy = vi.fn()
    const preview = await previewMobileHistoryVersionItem({
      version: timeline[0]!,
      dateKey: '2026-04-21',
      fileSystem: memFs,
      baseDir,
      vaultKey,
      syncRoot,
      previewCloudFn: cloudPreviewSpy
    })
    expect(preview?.editorContent).toContain('晚上补充后的最终版日记')
    expect(cloudPreviewSpy).not.toHaveBeenCalled()

    // Deleting timeline[0] (latest) is strictly blocked with DiaryHistoryLatestProtectedError
    const pruneCloudSpy = vi.fn(async () => ({}))
    await expect(
      deleteMobileHistoryVersionItem({
        version: timeline[0]!,
        dateKey: '2026-04-21',
        fileSystem: memFs,
        baseDir,
        vaultKey,
        syncRoot,
        pruneCloudFn: pruneCloudSpy
      })
    ).rejects.toBeInstanceOf(DiaryHistoryLatestProtectedError)
    expect(pruneCloudSpy).not.toHaveBeenCalled()

    // Deleting timeline[1] (older non-head merged item) deletes BOTH cloud archive AND local snapshot
    await deleteMobileHistoryVersionItem({
      version: timeline[1]!,
      dateKey: '2026-04-21',
      fileSystem: memFs,
      baseDir,
      vaultKey,
      syncRoot,
      pruneCloudFn: pruneCloudSpy
    })
    expect(pruneCloudSpy).toHaveBeenCalledTimes(1)
    expect(pruneCloudSpy).toHaveBeenCalledWith({
      versionId: 'ver_archive_old',
      filePath: relPath
    })

    const remainingLocal = await listMobileDiarySnapshots({
      fileSystem: memFs,
      baseDir,
      vaultKey,
      dateStr: '2026-04-21',
      syncRoot,
      journalFilePath: journalPath
    })
    expect(remainingLocal).toHaveLength(1)

    // Clearing snapshot JSON while the saved journal stays on disk exposes local:current fallback bound to cloud-head
    await clearMobileDiaryLocalSnapshots({
      fileSystem: memFs,
      baseDir,
      vaultKey,
      dateStr: '2026-04-21',
      syncRoot
    })
    const afterClearLocal = await listMobileDiarySnapshots({
      fileSystem: memFs,
      baseDir,
      vaultKey,
      dateStr: '2026-04-21',
      syncRoot,
      journalFilePath: journalPath
    })
    expect(afterClearLocal).toHaveLength(1)
    expect(afterClearLocal[0]?.id).toBe(CURRENT_SAVED_STATE_SNAPSHOT_ID)

    const fallbackTimeline = buildMobileMergedDiaryHistoryTimeline({
      localItems: afterClearLocal,
      cloudVersions: [cloudVersions[0]!],
      relPath
    })
    expect(fallbackTimeline).toHaveLength(1)
    expect(fallbackTimeline[0]?.id).toBe(CURRENT_SAVED_STATE_SNAPSHOT_ID)
    expect(fallbackTimeline[0]?.sources).toEqual(['local', 'cloud'])
    expect(fallbackTimeline[0]?.isCloudHead).toBe(true)
    expect(fallbackTimeline[0]?.isLatest).toBe(true)

    const fallbackPreview = await previewMobileHistoryVersionItem({
      version: fallbackTimeline[0]!,
      dateKey: '2026-04-21',
      fileSystem: memFs,
      baseDir,
      vaultKey,
      syncRoot,
      journalFilePath: journalPath,
      previewCloudFn: cloudPreviewSpy
    })
    expect(fallbackPreview?.editorContent).toContain('晚上补充后的最终版日记')
    expect(cloudPreviewSpy).not.toHaveBeenCalled()

    await expect(
      deleteMobileHistoryVersionItem({
        version: { ...fallbackTimeline[0]!, isLatest: false },
        dateKey: '2026-04-21',
        fileSystem: memFs,
        baseDir,
        vaultKey,
        syncRoot,
        pruneCloudFn: pruneCloudSpy
      })
    ).rejects.toBeInstanceOf(DiaryHistoryLatestProtectedError)

    // Without local disk fallback, cloud-only entry degrades to ['cloud']
    const degradedTimeline = buildMobileMergedDiaryHistoryTimeline({
      localItems: [],
      cloudVersions: [cloudVersions[0]!],
      relPath
    })
    expect(degradedTimeline).toHaveLength(1)
    expect(degradedTimeline[0]?.sources).toEqual(['cloud'])
    expect(degradedTimeline[0]?.isLatest).toBe(true)
  })

  it('prevents same-second before-edit r3 from hijacking isLatest over cloudHead r4 and caches missing r1/r2 locally', async () => {
    const memFs = createSimpleFs()
    const baseDir = '/sandbox/.baishou_global'
    const syncRoot = '/sandbox/BaiShou_Root'
    const vaultKey = 'Personal'
    const relPath = 'Personal/Journals/2026/11/2026-11-16.md'
    const journalPath = `${syncRoot}/${relPath}`

    const body = '手机端同一秒更新元数据时，不能让 r3 编辑前快照抢走当前最新版。'
    const mkRaw = (updatedAt: string, text: string) =>
      ['---', 'id: 99', 'date: 2026-11-16', `updated_at: ${updatedAt}`, '---', '', text].join('\n')
    const md5Of = (raw: string) => md5HexCrossPlatform(new TextEncoder().encode(raw)).toLowerCase()

    const r1Raw = mkRaw('2026-11-14T05:10:52.000Z', '最早初稿')
    const r2Raw = mkRaw('2026-11-14T05:11:59.000Z', '第二版散步记录')
    const r3Raw = mkRaw('2026-11-14T05:15:00.000Z', body)
    const r4Raw = mkRaw('2026-11-16T01:26:47.100Z', body)

    // Disk had r3 when before-edit was captured at 01:26:47.400
    await memFs.writeFile(journalPath, r3Raw)
    await captureMobileDiarySnapshot({
      fileSystem: memFs,
      baseDir,
      vaultKey,
      dateStr: '2026-11-16',
      content: body,
      reason: 'before-edit',
      createdAt: new Date('2026-11-16T01:26:47.400Z'),
      journalFilePath: journalPath
    })

    // Disk updated to r4 & missing r1/r2 backfilled from cloud cache
    await memFs.writeFile(journalPath, r4Raw)
    await cacheMobileCloudSnapshots({
      fileSystem: memFs,
      baseDir,
      vaultKey,
      dateStr: '2026-11-16',
      items: [
        {
          rawMarkdown: r2Raw,
          createdAt: '2026-11-14T05:11:59.000Z',
          clientMtimeMs: Date.parse('2026-11-14T05:11:59.000Z'),
          cloudPlainHash: md5Of(r2Raw)
        },
        {
          rawMarkdown: r1Raw,
          createdAt: '2026-11-14T05:10:52.000Z',
          clientMtimeMs: Date.parse('2026-11-14T05:10:52.000Z'),
          cloudPlainHash: md5Of(r1Raw)
        }
      ]
    })

    const localItems = await listMobileDiarySnapshots({
      fileSystem: memFs,
      baseDir,
      vaultKey,
      dateStr: '2026-11-16',
      syncRoot,
      journalFilePath: journalPath
    })

    const headVersionId = buildCloudHeadVersionId(relPath, 4)
    const cloudVersions = [
      {
        versionId: headVersionId,
        filePath: relPath,
        revision: 4,
        sizeBytes: new TextEncoder().encode(r4Raw).byteLength,
        contentSha256: '4'.repeat(64),
        encryptionIvHex: '4'.repeat(24),
        clientContentHash: md5Of(r4Raw),
        clientMtimeMs: Date.parse('2026-11-16T01:26:47.100Z'),
        modifiedByDevice: null,
        createdAt: '2026-11-16T01:26:47.100Z',
        expiresAt: null,
        isLatestGuaranteed: true
      },
      {
        versionId: 'ver-r3',
        filePath: relPath,
        revision: 3,
        sizeBytes: new TextEncoder().encode(r3Raw).byteLength,
        contentSha256: '3'.repeat(64),
        encryptionIvHex: '3'.repeat(24),
        clientContentHash: md5Of(r3Raw),
        clientMtimeMs: Date.parse('2026-11-14T05:15:00.000Z'),
        modifiedByDevice: 'desktop-54b448c6',
        createdAt: '2026-11-14T05:15:00.000Z',
        expiresAt: null,
        isLatestGuaranteed: false
      },
      {
        versionId: 'ver-r2',
        filePath: relPath,
        revision: 2,
        sizeBytes: new TextEncoder().encode(r2Raw).byteLength,
        contentSha256: '2'.repeat(64),
        encryptionIvHex: '2'.repeat(24),
        clientContentHash: md5Of(r2Raw),
        clientMtimeMs: Date.parse('2026-11-14T05:11:59.000Z'),
        modifiedByDevice: 'desktop-54b448c6',
        createdAt: '2026-11-14T05:11:59.000Z',
        expiresAt: null,
        isLatestGuaranteed: false
      },
      {
        versionId: 'ver-r1',
        filePath: relPath,
        revision: 1,
        sizeBytes: new TextEncoder().encode(r1Raw).byteLength,
        contentSha256: '1'.repeat(64),
        encryptionIvHex: '1'.repeat(24),
        clientContentHash: md5Of(r1Raw),
        clientMtimeMs: Date.parse('2026-11-14T05:10:52.000Z'),
        modifiedByDevice: 'desktop-54b448c6',
        createdAt: '2026-11-14T05:10:52.000Z',
        expiresAt: null,
        isLatestGuaranteed: false
      }
    ]

    const timeline = buildMobileMergedDiaryHistoryTimeline({
      localItems,
      cloudVersions,
      relPath
    })
    expect(timeline).toHaveLength(4)
    expect(timeline[0]).toMatchObject({
      id: CURRENT_SAVED_STATE_SNAPSHOT_ID,
      localVersionId: CURRENT_SAVED_STATE_SNAPSHOT_ID,
      cloudVersionId: `cloud:${encodeURIComponent(relPath)}::${headVersionId}`,
      sources: ['local', 'cloud'],
      sizeBytes: new TextEncoder().encode(r4Raw).byteLength,
      isLatest: true,
      isCloudHead: true
    })
    expect(timeline[1]).toMatchObject({
      cloudVersionId: `cloud:${encodeURIComponent(relPath)}::ver-r3`,
      sources: ['local', 'cloud'],
      isLatest: false
    })
    expect(timeline[1]?.isCloudHead).toBeUndefined()
    expect(timeline[2]?.sources).toEqual(['local', 'cloud'])
    expect(timeline[3]?.sources).toEqual(['local', 'cloud'])
    expect(timeline.filter((x) => x.isLatest)).toHaveLength(1)
    expect(timeline.filter((x) => x.isCloudHead)).toHaveLength(1)
  })
})
