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

import type { IFileSystem } from '@baishou/core-mobile'
import { md5HexCrossPlatform } from '@baishou/shared'
import {
  buildMobileMergedDiaryHistoryTimeline,
  deleteMobileHistoryVersionItems
} from '../diary-history-timeline.util'
import {
  CURRENT_SAVED_STATE_SNAPSHOT_ID,
  captureMobileDiarySnapshot,
  listMobileDiarySnapshots
} from '../diary-local-history.util'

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

describe('mobile diary history batch deletion & protection', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('batch deletes selected local & cloud snapshots while strictly skipping local:current, isLatest, and cloudHead', async () => {
    const memFs = createSimpleFs()
    const baseDir = '/sandbox/.baishou_global'
    const syncRoot = '/sandbox/BaiShou_Root'
    const vaultKey = 'Personal'
    const relPath = 'Personal/Journals/2026/04/2026-04-24.md'
    const journalPath = `${syncRoot}/${relPath}`

    const v1 = await captureMobileDiarySnapshot({
      fileSystem: memFs,
      baseDir,
      vaultKey,
      dateStr: '2026-04-24',
      content: '早上写的第一版正文',
      reason: 'save',
      createdAt: new Date('2026-04-24T08:00:00.000Z')
    })
    const v2 = await captureMobileDiarySnapshot({
      fileSystem: memFs,
      baseDir,
      vaultKey,
      dateStr: '2026-04-24',
      content: '中午修改后的第二版正文',
      reason: 'save',
      createdAt: new Date('2026-04-24T10:00:00.000Z')
    })
    expect(v1).not.toBeNull()
    expect(v2).not.toBeNull()

    const currentMarkdown = ['---', 'date: 2026-04-24', '---', '', '晚上定稿的正文内容'].join('\n')
    await memFs.writeFile(journalPath, currentMarkdown)
    const currentMd5 = md5HexCrossPlatform(new TextEncoder().encode(currentMarkdown))

    const localItems = await listMobileDiarySnapshots({
      fileSystem: memFs,
      baseDir,
      vaultKey,
      dateStr: '2026-04-24',
      syncRoot,
      journalFilePath: journalPath
    })
    expect(localItems[0]?.id).toBe(CURRENT_SAVED_STATE_SNAPSHOT_ID)

    const timeline = buildMobileMergedDiaryHistoryTimeline({
      localItems,
      cloudVersions: [
        {
          versionId: `cloud-head:${relPath}`,
          revision: 3,
          sizeBytes: 240,
          contentSha256: 'a'.repeat(64),
          encryptionIvHex: 'b'.repeat(24),
          clientContentHash: currentMd5,
          clientMtimeMs: new Date('2026-04-24T12:00:00.000Z').getTime(),
          modifiedByDevice: 'Pixel',
          createdAt: '2026-04-24T12:00:00.000Z',
          expiresAt: '2026-05-24T12:00:00.000Z',
          isLatestGuaranteed: true
        },
        {
          versionId: 'ver_archive_v2',
          revision: 2,
          sizeBytes: 180,
          contentSha256: 'c'.repeat(64),
          encryptionIvHex: 'd'.repeat(24),
          clientContentHash: 'e'.repeat(32),
          clientMtimeMs: new Date('2026-04-24T10:00:00.000Z').getTime() + 500,
          modifiedByDevice: 'Pixel',
          createdAt: '2026-04-24T10:00:00.000Z',
          expiresAt: '2026-05-24T10:00:00.000Z',
          isLatestGuaranteed: false
        },
        {
          versionId: 'ver_archive_cloud_only',
          revision: 1,
          sizeBytes: 120,
          contentSha256: 'f'.repeat(64),
          encryptionIvHex: '1'.repeat(24),
          clientContentHash: '2'.repeat(32),
          clientMtimeMs: new Date('2026-04-24T06:00:00.000Z').getTime(),
          modifiedByDevice: 'Tablet',
          createdAt: '2026-04-24T06:00:00.000Z',
          expiresAt: '2026-05-24T06:00:00.000Z',
          isLatestGuaranteed: false
        }
      ],
      relPath
    })
    expect(timeline).toHaveLength(4)

    const pruneCloudSpy = vi.fn(async () => ({}))
    const batchResult = await deleteMobileHistoryVersionItems({
      versions: timeline,
      dateKey: '2026-04-24',
      fileSystem: memFs,
      baseDir,
      vaultKey,
      syncRoot,
      pruneCloudFn: pruneCloudSpy,
      loadCurrentTimeline: async () => timeline
    })

    expect(batchResult).toEqual({ deletedCount: 3, skippedProtectedCount: 1 })
    expect(pruneCloudSpy).toHaveBeenCalledTimes(2)
    expect(pruneCloudSpy).toHaveBeenCalledWith({ versionId: 'ver_archive_v2', filePath: relPath })
    expect(pruneCloudSpy).toHaveBeenCalledWith({
      versionId: 'ver_archive_cloud_only',
      filePath: relPath
    })
    expect(await memFs.exists(journalPath)).toBe(true)

    const afterBatchLocal = await listMobileDiarySnapshots({
      fileSystem: memFs,
      baseDir,
      vaultKey,
      dateStr: '2026-04-24',
      syncRoot,
      journalFilePath: journalPath
    })
    expect(afterBatchLocal).toHaveLength(1)
    expect(afterBatchLocal[0]?.id).toBe(CURRENT_SAVED_STATE_SNAPSHOT_ID)
  })
})
