import { describe, expect, it, vi } from 'vitest'
import {
  applyBaiShouCloudChangesToManifest,
  assertBidirectionalDeletePropagationAllowed,
  createEmptySyncManifest,
  executeVaultRenamePass,
  fetchAllBaiShouCloudChangedFiles,
  hasUsableBaiShouCloudBaseline,
  inspectBaiShouCloudBaselineUsability,
  isDiaryHistoryEligiblePath,
  resolveContiguousBaiShouCloudHeadRevision,
  shouldAdvanceNoOpRemoteHeadRevision,
  threeWayMerge
} from '../../index.sync'
import { sanitizeIncrementalSyncConfigForDisk } from '../../index.cloud'

describe('BaiShou-Cloud Sync Alignment Unit Tests', () => {
  describe('isDiaryHistoryEligiblePath (历史版本仅对日记生效规范)', () => {
    it('identifies diary markdown files accurately', () => {
      expect(isDiaryHistoryEligiblePath('默认小窝/Journals/2026/11/2026-11-10.md')).toBe(true)
      expect(isDiaryHistoryEligiblePath('默认小窝/Journals/2026-11-10.md')).toBe(true)
      expect(isDiaryHistoryEligiblePath('default/Diary/2026/11/note.md')).toBe(true)
      expect(isDiaryHistoryEligiblePath('生活记录/2.日记/2026-11-10.md')).toBe(true)
      expect(isDiaryHistoryEligiblePath('default/2026/11/2026-11-03.md')).toBe(true)
    })

    it('excludes partner sessions, memory, graph, notebooks, assistants, settings, and attachments', () => {
      expect(isDiaryHistoryEligiblePath('默认小窝/Sessions/sess_001.json')).toBe(false)
      expect(isDiaryHistoryEligiblePath('默认小窝/Memory/2026-11.jsonl')).toBe(false)
      expect(isDiaryHistoryEligiblePath('默认小窝/Graph/nodes/2026-11.jsonl')).toBe(false)
      expect(isDiaryHistoryEligiblePath('默认小窝/Graph/edges/2026-11.jsonl')).toBe(false)
      expect(isDiaryHistoryEligiblePath('默认小窝/Notebooks/nb_1/extracted/src_1.md')).toBe(false)
      expect(isDiaryHistoryEligiblePath('默认小窝/Notebooks/notebooks.jsonl')).toBe(false)
      expect(isDiaryHistoryEligiblePath('默认小窝/Assistants/ast_1.json')).toBe(false)
      expect(isDiaryHistoryEligiblePath('默认小窝/Archives/Weekly/2026-W45.md')).toBe(false)
      expect(isDiaryHistoryEligiblePath('.baishou/settings/user_profile.json')).toBe(false)
      expect(isDiaryHistoryEligiblePath('默认小窝/.baishou/vault.json')).toBe(false)
      expect(isDiaryHistoryEligiblePath('vault_registry.json')).toBe(false)
      expect(isDiaryHistoryEligiblePath('.agents/skills/diary/SKILL.md')).toBe(false)
      expect(isDiaryHistoryEligiblePath('默认小窝/Journals/2026/11/attachment/img.png')).toBe(false)
      expect(isDiaryHistoryEligiblePath('默认小窝/Attachments/avatars/agent_1.png')).toBe(false)
    })
  })

  describe('applyBaiShouCloudChangesToManifest', () => {
    it('prefers clientContentHash & clientMtimeMs and maps soft-deleted items to removed tombstones', () => {
      const base = createEmptySyncManifest('dev-local')
      base.files['默认小窝/Sessions/old_sess.json'] = {
        hash: 'old-md5',
        size: 1200,
        lastModified: 1700000000000,
        revision: 2
      }
      base.headRevision = 5

      const updated = applyBaiShouCloudChangesToManifest(base, {
        headRevision: 8,
        files: [
          {
            filename: '默认小窝/Journals/2026/11/2026-11-10.md',
            filePath: '默认小窝/Journals/2026/11/2026-11-10.md',
            size: 2048,
            contentSha256: 'c'.repeat(64),
            revision: 3,
            changedAtHeadRevision: 7,
            encryptionIvHex: '11223344556677889900aabb',
            clientContentHash: 'plaintext-md5-diary-hash',
            clientMtimeMs: 1794312000000,
            isDeleted: false,
            lastModified: '2026-11-10T12:00:00.000Z'
          },
          {
            filename: '默认小窝/Sessions/old_sess.json',
            filePath: '默认小窝/Sessions/old_sess.json',
            size: 0,
            contentSha256: 'd'.repeat(64),
            revision: 3,
            changedAtHeadRevision: 8,
            encryptionIvHex: '11223344556677889900aabb',
            clientContentHash: 'old-md5',
            clientMtimeMs: 1794315000000,
            isDeleted: true,
            lastModified: '2026-11-10T12:05:00.000Z'
          }
        ]
      })

      expect(updated.headRevision).toBe(8)
      expect(updated.files['默认小窝/Journals/2026/11/2026-11-10.md']).toEqual({
        hash: 'plaintext-md5-diary-hash',
        size: 2048,
        lastModified: 1794312000000,
        revision: 3
      })
      expect(updated.files['默认小窝/Sessions/old_sess.json']).toBeUndefined()
      expect(updated.removed?.['默认小窝/Sessions/old_sess.json']).toMatchObject({
        hash: 'old-md5',
        size: 1200,
        removedAt: Date.parse('2026-11-10T12:05:00.000Z')
      })
    })

    it('uses server lastModified for tombstones and advances remote.updatedAt past ancestor.updatedAt to prevent false mass_delete block on vault rename', () => {
      const ancestor = createEmptySyncManifest('baishou-cloud')
      ancestor.headRevision = 10
      // 接收端上一轮同步完成时刻晚于文件的历史编辑时间 clientMtimeMs
      ancestor.updatedAt = Date.parse('2026-11-10T10:00:00.000Z')

      const historicalMtime = Date.parse('2026-10-01T08:00:00.000Z')
      const local = createEmptySyncManifest('dev-receiver')
      local.updatedAt = ancestor.updatedAt

      const renameServerTimeIso = '2026-11-10T10:05:00.000Z'
      const changedItems = []
      for (let i = 0; i < 10; i += 1) {
        const oldPath = `旧小窝/Journals/2026-10-0${i}.md`
        const newPath = `新小窝/Journals/2026-10-0${i}.md`
        const entry = {
          hash: `md5-${i}`,
          size: 512,
          lastModified: historicalMtime,
          revision: 1
        }
        ancestor.files[oldPath] = entry
        local.files[oldPath] = entry

        changedItems.push(
          {
            filename: oldPath,
            filePath: oldPath,
            size: 512,
            contentSha256: 'a'.repeat(64),
            revision: 2,
            changedAtHeadRevision: 11,
            encryptionIvHex: '11223344556677889900aabb',
            clientContentHash: `md5-${i}`,
            clientMtimeMs: historicalMtime,
            isDeleted: true,
            lastModified: renameServerTimeIso
          },
          {
            filename: newPath,
            filePath: newPath,
            size: 512,
            contentSha256: 'a'.repeat(64),
            revision: 2,
            changedAtHeadRevision: 11,
            encryptionIvHex: '11223344556677889900aabb',
            clientContentHash: `md5-${i}`,
            clientMtimeMs: historicalMtime,
            isDeleted: false,
            lastModified: renameServerTimeIso
          }
        )
      }

      const remote = applyBaiShouCloudChangesToManifest(ancestor, {
        headRevision: 11,
        files: changedItems
      })

      expect(remote.updatedAt).toBeGreaterThan(ancestor.updatedAt)
      expect(remote.removed?.['旧小窝/Journals/2026-10-00.md']?.removedAt).toBe(
        Date.parse(renameServerTimeIso)
      )

      const decisions = threeWayMerge(local, remote, ancestor)
      expect(decisions.filter((d) => d.type === 'delete-local')).toHaveLength(10)
      expect(decisions.filter((d) => d.type === 'download')).toHaveLength(10)
      expect(() =>
        assertBidirectionalDeletePropagationAllowed(decisions, local, remote, ancestor)
      ).not.toThrow()
    })
  })

  describe('fetchAllBaiShouCloudChangedFiles', () => {
    it('paginates through multiple pages when hasMore is true and deduplicates by filePath', async () => {
      const fetchPage = vi
        .fn()
        .mockResolvedValueOnce({
          headRevision: 15,
          hasMore: true,
          files: [
            {
              filename: 'v/a.md',
              filePath: 'v/a.md',
              size: 100,
              contentSha256: 'a'.repeat(64),
              revision: 1,
              changedAtHeadRevision: 10,
              encryptionIvHex: '1122334455667788',
              isDeleted: false,
              lastModified: '2026-11-10T00:00:00.000Z'
            },
            {
              filename: 'v/b.md',
              filePath: 'v/b.md',
              size: 200,
              contentSha256: 'b'.repeat(64),
              revision: 1,
              changedAtHeadRevision: 12,
              encryptionIvHex: '1122334455667788',
              isDeleted: false,
              lastModified: '2026-11-10T00:00:00.000Z'
            }
          ]
        })
        .mockResolvedValueOnce({
          headRevision: 15,
          hasMore: false,
          files: [
            {
              filename: 'v/b.md',
              filePath: 'v/b.md',
              size: 200,
              contentSha256: 'b'.repeat(64),
              revision: 1,
              changedAtHeadRevision: 12,
              encryptionIvHex: '1122334455667788',
              isDeleted: false,
              lastModified: '2026-11-10T00:00:00.000Z'
            },
            {
              filename: 'v/c.json',
              filePath: 'v/c.json',
              size: 300,
              contentSha256: 'c'.repeat(64),
              revision: 2,
              changedAtHeadRevision: 15,
              encryptionIvHex: '1122334455667788',
              isDeleted: false,
              lastModified: '2026-11-10T00:00:00.000Z'
            }
          ]
        })

      const res = await fetchAllBaiShouCloudChangedFiles(fetchPage, {
        sinceRevision: 5,
        pageLimit: 2
      })

      expect(fetchPage).toHaveBeenCalledTimes(2)
      expect(res.headRevision).toBe(15)
      expect(res.files.map((f) => f.filePath)).toEqual(['v/a.md', 'v/b.md', 'v/c.json'])
    })

    it('paginates via nextCursor when all items share the same changedAtHeadRevision', async () => {
      const fetchPage = vi
        .fn()
        .mockResolvedValueOnce({
          headRevision: 20,
          hasMore: true,
          nextCursor: '20:00000000-0000-4000-8000-000000000001',
          files: [
            {
              filename: 'v/1.md',
              filePath: 'v/1.md',
              size: 100,
              contentSha256: '1'.repeat(64),
              revision: 2,
              changedAtHeadRevision: 20,
              encryptionIvHex: '1122334455667788',
              isDeleted: true,
              lastModified: '2026-11-10T00:00:00.000Z'
            }
          ]
        })
        .mockResolvedValueOnce({
          headRevision: 20,
          hasMore: false,
          nextCursor: null,
          files: [
            {
              filename: 'v2/1.md',
              filePath: 'v2/1.md',
              size: 100,
              contentSha256: '1'.repeat(64),
              revision: 2,
              changedAtHeadRevision: 20,
              encryptionIvHex: '1122334455667788',
              isDeleted: false,
              lastModified: '2026-11-10T00:00:00.000Z'
            }
          ]
        })

      const res = await fetchAllBaiShouCloudChangedFiles(fetchPage, {
        sinceRevision: 19,
        pageLimit: 1
      })

      expect(fetchPage).toHaveBeenCalledTimes(2)
      expect(fetchPage).toHaveBeenNthCalledWith(2, {
        sinceRevision: 19,
        limit: 1,
        cursor: '20:00000000-0000-4000-8000-000000000001'
      })
      expect(res.files.map((f) => f.filePath)).toEqual(['v/1.md', 'v2/1.md'])
    })
  })

  describe('sanitizeIncrementalSyncConfigForDisk', () => {
    it('strips cloudAccessToken, cloudRefreshToken, cloudDekHex and clears runtime keys for baishou-cloud', () => {
      const sanitized = sanitizeIncrementalSyncConfigForDisk({
        enabled: true,
        target: 'baishou-cloud',
        endpoint: '',
        region: '',
        bucket: '',
        path: 'memories_sync',
        accessKey: 'jwt-projected',
        secretKey: 'dek-projected',
        cloudApiBaseUrl: 'https://cloud.baishou.com',
        cloudAccessToken: 'jwt-raw',
        cloudRefreshToken: 'rt-raw',
        cloudDekHex: '0123456789abcdef'.repeat(4),
        s3AccessKey: 'keep-s3-ak'
      })

      expect(sanitized.cloudAccessToken).toBeUndefined()
      expect(sanitized.cloudRefreshToken).toBeUndefined()
      expect(sanitized.cloudDekHex).toBeUndefined()
      expect(sanitized.accessKey).toBe('')
      expect(sanitized.secretKey).toBe('')
      expect(sanitized.path).toBe('')
      expect(sanitized.cloudApiBaseUrl).toBe('https://cloud.baishou.com')
      expect(sanitized.s3AccessKey).toBe('keep-s3-ak')
    })
  })

  describe('executeVaultRenamePass with renamePrefix (O(1) 原子小窝重命名)', () => {
    it('uses renamePrefix in 1 call instead of per-file renameFile when supported by client', async () => {
      const remoteManifest = createEmptySyncManifest('cloud')
      remoteManifest.files['OldVault/Journals/2026/11/2026-11-10.md'] = {
        hash: 'h1',
        size: 100,
        lastModified: 1000
      }
      remoteManifest.files['OldVault/Sessions/s1.json'] = {
        hash: 'h2',
        size: 200,
        lastModified: 2000
      }
      const ancestorSnapshot = structuredClone(remoteManifest)

      const renameFile = vi.fn().mockResolvedValue(undefined)
      const renamePrefix = vi.fn().mockResolvedValue(undefined)

      const result = await executeVaultRenamePass({
        localVaults: { vlt_1: 'NewVault' },
        lastRemoteVaults: { vlt_1: 'OldVault' },
        remoteManifest,
        ancestorSnapshot,
        cloudClient: { renameFile, renamePrefix }
      })

      expect(result.ok).toBe(true)
      expect(renamePrefix).toHaveBeenCalledTimes(1)
      expect(renamePrefix).toHaveBeenCalledWith('OldVault/', 'NewVault/')
      expect(renameFile).not.toHaveBeenCalled()
      if (result.ok) {
        expect(Object.keys(result.remoteManifest.files).sort()).toEqual([
          'NewVault/Journals/2026/11/2026-11-10.md',
          'NewVault/Sessions/s1.json'
        ])
      }
    })
  })

  describe('inspectBaiShouCloudBaselineUsability & resolveContiguousBaiShouCloudHeadRevision', () => {
    it('rejects baselines containing entries without positive integer revision or ahead of remote head', () => {
      const valid = createEmptySyncManifest('dev-1')
      valid.headRevision = 10
      valid.files['Personal/Journals/a.md'] = {
        hash: 'h1',
        size: 100,
        lastModified: 1000,
        revision: 2
      }
      expect(inspectBaiShouCloudBaselineUsability(valid, 10)).toEqual({
        usable: true,
        missingRevisionCount: 0
      })
      expect(hasUsableBaiShouCloudBaseline(valid, 12)).toBe(true)

      // 服务端回档/重置导致本地游标高于远端
      expect(inspectBaiShouCloudBaselineUsability(valid, 9)).toEqual({
        usable: false,
        reason: 'head_ahead_of_remote',
        missingRevisionCount: 0
      })

      // 混入未落库幽灵条目（缺失 revision）
      const polluted = structuredClone(valid)
      polluted.files['.baishou/settings/vault_overrides.json'] = {
        hash: 'ghost-hash',
        size: 243,
        lastModified: 2000
      }
      expect(inspectBaiShouCloudBaselineUsability(polluted, 10)).toEqual({
        usable: false,
        reason: 'missing_file_revision',
        missingRevisionCount: 1
      })
      expect(hasUsableBaiShouCloudBaseline(polluted, 10)).toBe(false)
    })

    it('advances headRevision only across contiguous own commits and halts before remote gaps', () => {
      // 并发乱序完成：12, 11, 13 -> 连续覆盖 10 -> 13
      expect(
        resolveContiguousBaiShouCloudHeadRevision({
          baselineHeadRevision: 10,
          committedHeadRevisions: [12, 11, 13]
        })
      ).toEqual({ headRevision: 13, hasRemoteGap: false })

      // 另一设备插入 11，本机写入拿到 12 -> 停在 10，防止下轮 sinceRevision 跳过 11
      expect(
        resolveContiguousBaiShouCloudHeadRevision({
          baselineHeadRevision: 10,
          committedHeadRevisions: [12]
        })
      ).toEqual({ headRevision: 10, hasRemoteGap: true })

      // 本机先成功 11，对端插入 12，本机又成功 13 -> 推进到 11 并标 gap
      expect(
        resolveContiguousBaiShouCloudHeadRevision({
          baselineHeadRevision: 10,
          committedHeadRevisions: [11, 13]
        })
      ).toEqual({ headRevision: 11, hasRemoteGap: true })

      // 无基线独立单次写入保持兼容
      expect(
        resolveContiguousBaiShouCloudHeadRevision({
          baselineHeadRevision: undefined,
          committedHeadRevisions: [19]
        })
      ).toEqual({ headRevision: 19, hasRemoteGap: false })
    })

    it('allows shouldAdvanceNoOpRemoteHeadRevision to heal dirty baseline even when headRevision is unchanged', () => {
      expect(
        shouldAdvanceNoOpRemoteHeadRevision({
          changeCount: 0,
          warningCount: 0,
          localKnownHeadRevision: 778,
          remoteHeadRevision: 778
        })
      ).toBe(false)
      expect(
        shouldAdvanceNoOpRemoteHeadRevision({
          changeCount: 0,
          warningCount: 0,
          localKnownHeadRevision: 778,
          remoteHeadRevision: 778,
          forceHealBaseline: true
        })
      ).toBe(true)
      expect(
        shouldAdvanceNoOpRemoteHeadRevision({
          changeCount: 1,
          warningCount: 0,
          localKnownHeadRevision: 778,
          remoteHeadRevision: 778,
          forceHealBaseline: true
        })
      ).toBe(false)
    })
  })
})
