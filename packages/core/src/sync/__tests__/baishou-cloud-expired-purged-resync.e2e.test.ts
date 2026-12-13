import * as fs from 'fs'
import * as os from 'os'
import * as path from 'path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  createEmptySyncManifest,
  SYNC_MANIFEST_FILENAME,
  SYNC_REMOTE_SNAPSHOT_FILENAME,
  type SyncManifest
} from '@baishou/shared'
import type { IStoragePathService } from '../../vault/storage-path.types'
import { IncrementalBaiShouCloudClient } from '../incremental-baishou-cloud.client'
import { ThreeWaySyncService } from '../three-way-sync.service'
import { createInMemoryBaiShouCloudHarness } from './helpers/in-memory-baishou-cloud.harness'

describe('BaiShou-Cloud expired_purged full wipe -> renew -> old device zero-loss resync E2E', () => {
  const dekHex = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef'
  let tmpDir: string

  beforeEach(async () => {
    tmpDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'baishou-purged-resync-'))
  })

  afterEach(async () => {
    await fs.promises.rm(tmpDir, { recursive: true, force: true }).catch(() => {})
  })

  it('re-uploads all local diaries and attachments with expectedRevision: 0 without hitting fake fast-path or deleting any local file after 37-day expired_purged reset', async () => {
    const syncRoot = path.join(tmpDir, 'old-device-root')
    const vaultDir = path.join(syncRoot, '默认小窝')
    const journalsDir = path.join(vaultDir, 'Journals', '2026', '10')
    const attachDir = path.join(journalsDir, 'attachment')
    await fs.promises.mkdir(path.join(vaultDir, '.baishou'), { recursive: true })
    await fs.promises.mkdir(attachDir, { recursive: true })

    await fs.promises.writeFile(
      path.join(syncRoot, 'vault_registry.json'),
      JSON.stringify([{ id: 'vlt_main', name: '默认小窝' }], null, 2),
      'utf8'
    )
    await fs.promises.writeFile(
      path.join(vaultDir, '.baishou', 'vault.json'),
      JSON.stringify({ id: 'vlt_main', name: '默认小窝' }, null, 2),
      'utf8'
    )

    const initialFiles: Array<{ relPath: string; content: Buffer }> = [
      {
        relPath: '默认小窝/Journals/2026/10/2026-10-01.md',
        content: Buffer.from('# 十月一日晨记\n秋高气爽，散步半小时。', 'utf8')
      },
      {
        relPath: '默认小窝/Journals/2026/10/2026-10-02.md',
        content: Buffer.from('# 十月二日记录\n阅读与咖啡。', 'utf8')
      },
      {
        relPath: '默认小窝/Journals/2026/10/2026-10-03.md',
        content: Buffer.from('# 十月三日随笔\n整理书桌与相册。', 'utf8')
      },
      {
        relPath: '默认小窝/Journals/2026/10/2026-10-04.md',
        content: Buffer.from('# 十月四日周记\n保持规律作息。', 'utf8')
      },
      {
        relPath: '默认小窝/Journals/2026/10/attachment/photo-1.png',
        content: Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4])
      },
      {
        relPath: '默认小窝/Journals/2026/10/attachment/photo-2.jpg',
        content: Buffer.from([0xff, 0xd8, 0xff, 0xe0, 5, 6, 7, 8, 9, 10])
      }
    ]

    for (const f of initialFiles) {
      await fs.promises.writeFile(path.join(syncRoot, ...f.relPath.split('/')), f.content)
    }

    const cloud = createInMemoryBaiShouCloudHarness(142)

    const pathService: IStoragePathService = {
      getRootDirectory: async () => syncRoot,
      getActiveVaultPath: async () => vaultDir
    } as IStoragePathService

    const cloudClient = new IncrementalBaiShouCloudClient(
      'https://cloud.baishou.test',
      'jwt-old-device',
      dekHex,
      '',
      cloud.fetchImpl
    )
    cloudClient.setVaultPath(syncRoot)

    const service = new ThreeWaySyncService(pathService, cloudClient, 'dev-old-1')
    await service.updateConfig({
      enabled: true,
      target: 'baishou-cloud',
      cloudApiBaseUrl: 'https://cloud.baishou.test',
      cloudUserId: 'usr_purged_e2e_1',
      cloudAccessToken: 'jwt-old-device',
      cloudDekHex: dekHex
    })

    // 1. 老设备正常完成历史同步：全部 8 个文件落库，headRevision 推进到 150
    const initialSync = await service.sync()
    expect(initialSync.uploaded).toHaveLength(8)
    expect(cloud.getHeadRevision()).toBe(150)

    // 人为给云端与本地快照赋予更高的历史单文件版本号（revision = 5），模拟长期编辑过的老设备祖先基线
    const snapshotPath = path.join(syncRoot, '.baishou', SYNC_REMOTE_SNAPSHOT_FILENAME)
    const localManifestPath = path.join(syncRoot, '.baishou', SYNC_MANIFEST_FILENAME)
    const savedSnapshot = JSON.parse(
      await fs.promises.readFile(snapshotPath, 'utf8')
    ) as SyncManifest
    const savedLocal = JSON.parse(
      await fs.promises.readFile(localManifestPath, 'utf8')
    ) as SyncManifest
    expect(savedSnapshot.headRevision).toBe(150)
    for (const [p, entry] of Object.entries(savedSnapshot.files)) {
      entry.revision = 5
      if (savedLocal.files[p]) savedLocal.files[p].revision = 5
    }
    await fs.promises.writeFile(snapshotPath, JSON.stringify(savedSnapshot, null, 2), 'utf8')
    await fs.promises.writeFile(localManifestPath, JSON.stringify(savedLocal, null, 2), 'utf8')

    // 预热一次使 cloudClient.fileRevisions 内存 Map 中也填满旧 revision=5
    for (const obj of cloud.objects.values()) {
      obj.revision = 5
    }
    await cloudClient.fetchAuthoritativeRemoteManifest(savedSnapshot)
    expect(
      cloudClient
        .getLatestSyncedState()
        .fileRevisions?.get('默认小窝/Journals/2026/10/2026-10-01.md')
    ).toBe(5)

    // 2. 模拟满 37 天 expired_purged：后端物理删除全部 sync_files（无任何 tombstone），并将 headRevision 重置为 0
    cloud.simulateExpiredPurgedWipe()

    // 3. 用户重新续费后，老设备执行规划与同步
    const planAfterRenew = await service.planSync({
      registeredVaults: ['默认小窝'],
      diskVaultNames: ['默认小窝'],
      activeVaultName: '默认小窝'
    })

    // ① 验证未命中假快路径：全量拉取了 /v1/sync/files（无 sinceRevision 参数），且识别出全部 8 个本地文件待重传
    expect(cloud.pullQueries.length).toBeGreaterThanOrEqual(1)
    expect(cloud.pullQueries.every((q) => !q.includes('sinceRevision='))).toBe(true)
    expect(planAfterRenew.changeCount).toBe(8)
    expect(planAfterRenew.items.every((item) => item.action === 'upload')).toBe(true)
    expect(planAfterRenew.deletePropagationBlocked).toBe(false)

    const resyncResult = await service.sync()

    // ② 验证零误删：绝不误删本地任何一篇日记或附件，文件内容字节级一致
    expect(resyncResult.deletedLocal).toEqual([])
    expect(resyncResult.deletedRemote).toEqual([])
    for (const f of initialFiles) {
      const diskBytes = await fs.promises.readFile(path.join(syncRoot, ...f.relPath.split('/')))
      expect(diskBytes.equals(f.content)).toBe(true)
    }

    // ③ 验证全部 8 个存量文件均以 expectedRevision: 0 干净重传上云，零 409 冲突
    expect(cloud.getConflict409Count()).toBe(0)
    expect(resyncResult.conflicted).toEqual([])
    expect(resyncResult.revisionConflicts).toBeUndefined()
    expect(resyncResult.uploaded).toHaveLength(8)
    expect(cloud.prepareCalls).toHaveLength(8)
    for (const req of cloud.prepareCalls) {
      expect(req.expectedRevision).toBe(0)
    }

    // 验证云端重新拥有全部 8 个加密文件且解密明文完全匹配，新快照 headRevision 推进至 8
    expect(cloud.objects.size).toBe(8)
    expect(cloud.getHeadRevision()).toBe(8)
    const dekBuf = Buffer.from(dekHex, 'hex')
    for (const f of initialFiles) {
      const cloudObj = cloud.objects.get(f.relPath)
      expect(cloudObj?.revision).toBe(1)
      const decrypted = IncrementalBaiShouCloudClient.decryptBuffer(
        cloudObj!.ciphertext,
        dekBuf,
        cloudObj!.encryptionIvHex
      )
      expect(decrypted.equals(f.content)).toBe(true)
    }
    const postResyncSnapshot = await service.getRemoteSnapshot()
    expect(postResyncSnapshot.headRevision).toBe(8)
    expect(postResyncSnapshot.files['默认小窝/Journals/2026/10/2026-10-01.md']?.revision).toBe(1)
  })

  it('refuses fast-path when remote storageUsedBytes is 0 even if headRevision matches baseline, and self-heals single-file 409 when remote currentRevision is 0', async () => {
    const prepareExpectedRevs: number[] = []
    let headCallMode: 'coincident-empty' | 'normal' = 'coincident-empty'
    const pullCalls: string[] = []

    const fetchMock = vi.fn(async (url: string | URL, init?: RequestInit) => {
      const u = String(url)
      if (u.endsWith('/v1/sync/head')) {
        return new Response(
          JSON.stringify({
            ok: true,
            data: {
              headRevision: headCallMode === 'coincident-empty' ? 150 : 1,
              storageUsedBytes: 0,
              storageQuotaBytes: 1073741824,
              historyUsedBytes: 0,
              historyQuotaBytes: 1073741824,
              subscriptionStatus: 'active'
            }
          }),
          { status: 200 }
        )
      }
      if (u.includes('/v1/sync/files')) {
        pullCalls.push(String(url))
        return new Response(
          JSON.stringify({
            ok: true,
            data: { headRevision: 150, hasMore: false, nextCursor: null, files: [] }
          }),
          { status: 200 }
        )
      }
      if (u.endsWith('/v1/sync/upload-prepare')) {
        const body = JSON.parse(String(init?.body)) as { expectedRevision: number }
        prepareExpectedRevs.push(body.expectedRevision)
        if (body.expectedRevision > 0) {
          return new Response(
            JSON.stringify({
              ok: false,
              error: {
                code: 'SYNC_REVISION_CONFLICT',
                message: `文件版本冲突：客户端期望版本 ${body.expectedRevision}，云端当前版本 0`
              }
            }),
            { status: 409 }
          )
        }
        return new Response(
          JSON.stringify({
            ok: true,
            data: {
              uploadSessionId: '00000000-0000-4000-8000-000000000999',
              uploadUrl: 'https://cos.baishou.test/put-heal',
              requiredHeaders: {},
              expiresAt: new Date(Date.now() + 60_000).toISOString(),
              currentRevision: 0
            }
          }),
          { status: 200 }
        )
      }
      if (u === 'https://cos.baishou.test/put-heal') {
        return new Response('', { status: 200 })
      }
      if (u.endsWith('/v1/sync/upload-complete')) {
        headCallMode = 'normal'
        return new Response(
          JSON.stringify({
            ok: true,
            data: {
              filePath: '默认小窝/Journals/2026-10-01.md',
              revision: 1,
              headRevision: 151,
              storageUsedBytes: 128,
              historyUsedBytes: 0
            }
          }),
          { status: 200 }
        )
      }
      throw new Error(`Unexpected URL: ${u}`)
    })

    const client = new IncrementalBaiShouCloudClient(
      'https://cloud.baishou.test',
      'jwt-token',
      dekHex,
      '',
      fetchMock as unknown as typeof fetch
    )

    const staleBaseline = createEmptySyncManifest('dev-old')
    staleBaseline.headRevision = 150
    staleBaseline.files['默认小窝/Journals/2026-10-01.md'] = {
      hash: 'h-old',
      size: 256,
      lastModified: 1700000000000,
      revision: 6
    }

    // 1. headRevision 恰好同为 150 但 storageUsedBytes === 0：拒绝假快路径，清空旧版本号并全量拉取
    const remote = await client.fetchAuthoritativeRemoteManifest(staleBaseline)
    expect(pullCalls).toHaveLength(1)
    expect(pullCalls[0]).not.toContain('sinceRevision=')
    expect(Object.keys(remote.files)).toEqual([])
    expect(client.getLatestSyncedState().fileRevisions?.size).toBe(0)

    // 2. 单文件上传误传 expectedRevision: 6 且云端提示当前版本为 0：自动降级 expectedRevision: 0 自愈上传成功
    const localDoc = path.join(tmpDir, 'heal.md')
    await fs.promises.writeFile(localDoc, '# 自愈重传内容', 'utf8')
    await client.uploadFile(localDoc, '默认小窝/Journals/2026-10-01.md', {
      expectedRevision: 6
    })

    expect(prepareExpectedRevs).toEqual([6, 0])
    expect(
      client.getLatestSyncedState().fileRevisions?.get('默认小窝/Journals/2026-10-01.md')
    ).toBe(1)
  })
})
