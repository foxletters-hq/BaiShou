import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import * as fs from 'fs'
import * as os from 'os'
import * as path from 'path'
import { ThreeWaySyncService } from '../three-way-sync.service'
import { SYNC_REMOTE_SNAPSHOT_FILENAME, SYNC_MANIFEST_VERSION } from '@baishou/shared'
import { SYNC_STORAGE_ID_FILENAME } from '@baishou/shared'
import type { ICloudSyncClient } from '../../network/cloud-sync.interface'
import type { IStoragePathService } from '../../vault/storage-path.types'

describe('ThreeWaySyncManifestMixin.getRemoteSnapshot', () => {
  let vaultPath: string
  let service: ThreeWaySyncService

  const cloudClient = {
    listFiles: vi.fn().mockResolvedValue([]),
    uploadFile: vi.fn(),
    downloadFile: vi.fn(),
    deleteFile: vi.fn()
  } as unknown as ICloudSyncClient

  const pathService = {
    getRootDirectory: vi.fn(),
    getActiveVaultPath: vi.fn()
  } as unknown as IStoragePathService

  beforeEach(() => {
    vaultPath = fs.mkdtempSync(path.join(os.tmpdir(), 'baishou-sync-test-'))
    vi.mocked(pathService.getRootDirectory).mockResolvedValue(vaultPath)
    vi.mocked(pathService.getActiveVaultPath).mockResolvedValue(path.join(vaultPath, 'Personal'))
    service = new ThreeWaySyncService(pathService, cloudClient, 'desktop-test')

    const baishouDir = path.join(vaultPath, '.baishou')
    fs.mkdirSync(baishouDir, { recursive: true })
    fs.writeFileSync(
      path.join(vaultPath, '.baishou-s3.json'),
      JSON.stringify({
        enabled: true,
        target: 's3',
        endpoint: 'https://s3.example.com',
        region: 'us-east-1',
        bucket: 'bucket-a',
        path: 'backup_sync',
        accessKey: 'ak',
        secretKey: 'sk'
      }),
      'utf8'
    )
  })

  afterEach(() => {
    fs.rmSync(vaultPath, { recursive: true, force: true })
  })

  it('returns empty ancestor when snapshot exists but storage id file is missing', async () => {
    const snapshot = {
      version: SYNC_MANIFEST_VERSION,
      updatedAt: 1,
      deviceId: 'old',
      files: { 'notes/a.md': { hash: 'abc', size: 1, lastModified: 1 } }
    }
    fs.writeFileSync(
      path.join(vaultPath, '.baishou', SYNC_REMOTE_SNAPSHOT_FILENAME),
      JSON.stringify(snapshot),
      'utf8'
    )

    const result = await service.getRemoteSnapshot()

    expect(result.files).toEqual({})
  })

  it('returns empty ancestor when storage id does not match current target', async () => {
    const snapshot = {
      version: SYNC_MANIFEST_VERSION,
      updatedAt: 1,
      deviceId: 'old',
      files: { 'notes/a.md': { hash: 'abc', size: 1, lastModified: 1 } }
    }
    const baishouDir = path.join(vaultPath, '.baishou')
    fs.writeFileSync(
      path.join(baishouDir, SYNC_REMOTE_SNAPSHOT_FILENAME),
      JSON.stringify(snapshot),
      'utf8'
    )
    fs.writeFileSync(path.join(baishouDir, SYNC_STORAGE_ID_FILENAME), 's3:other-bucket', 'utf8')

    const result = await service.getRemoteSnapshot()

    expect(result.files).toEqual({})
  })
})

describe('ThreeWaySyncManifestMixin plan manifest cache', () => {
  let vaultPath: string
  let service: ThreeWaySyncService

  const cloudClient = {
    listFiles: vi.fn().mockResolvedValue([]),
    uploadFile: vi.fn(),
    downloadFile: vi.fn(),
    deleteFile: vi.fn()
  } as unknown as ICloudSyncClient

  const pathService = {
    getRootDirectory: vi.fn(),
    getActiveVaultPath: vi.fn()
  } as unknown as IStoragePathService

  const cachedLocal = {
    version: SYNC_MANIFEST_VERSION,
    updatedAt: 1,
    deviceId: 'local',
    files: { 'a.md': { hash: '1', size: 1, lastModified: 1 } }
  }
  const cachedRemote = {
    version: SYNC_MANIFEST_VERSION,
    updatedAt: 2,
    deviceId: 'remote',
    files: { 'b.md': { hash: '2', size: 1, lastModified: 2 } }
  }

  beforeEach(() => {
    vaultPath = fs.mkdtempSync(path.join(os.tmpdir(), 'baishou-sync-cache-'))
    vi.mocked(pathService.getRootDirectory).mockResolvedValue(vaultPath)
    vi.mocked(pathService.getActiveVaultPath).mockResolvedValue(path.join(vaultPath, 'Personal'))
    service = new ThreeWaySyncService(pathService, cloudClient, 'desktop-test')

    fs.mkdirSync(path.join(vaultPath, '.baishou'), { recursive: true })
    fs.writeFileSync(
      path.join(vaultPath, '.baishou-s3.json'),
      JSON.stringify({
        enabled: true,
        target: 's3',
        endpoint: 'https://s3.example.com',
        region: 'us-east-1',
        bucket: 'bucket-a',
        path: 'backup_sync',
        accessKey: 'ak',
        secretKey: 'sk'
      }),
      'utf8'
    )
  })

  afterEach(() => {
    fs.rmSync(vaultPath, { recursive: true, force: true })
    vi.restoreAllMocks()
  })

  it('prepareSyncManifests reuses setPlanManifestCache without rescanning', async () => {
    const buildSpy = vi.spyOn(service, 'buildLocalManifest')
    const remoteSpy = vi.spyOn(service, 'getRemoteManifest')
    vi.spyOn(service, 'getRemoteSnapshot').mockResolvedValue({
      version: SYNC_MANIFEST_VERSION,
      updatedAt: 0,
      deviceId: '',
      files: {}
    })
    vi.spyOn(service, 'getLocalManifest').mockResolvedValue({
      version: SYNC_MANIFEST_VERSION,
      updatedAt: 0,
      deviceId: '',
      files: {}
    })

    service.setPlanManifestCache(cachedLocal, cachedRemote)
    const prepared = await (service as any).prepareSyncManifests()

    expect(buildSpy).not.toHaveBeenCalled()
    expect(remoteSpy).not.toHaveBeenCalled()
    expect(prepared.localManifest).toBe(cachedLocal)
    expect(prepared.remoteManifest).toBe(cachedRemote)
  })

  it('clearPreparedManifestCache also clears plan manifest cache', () => {
    service.setPlanManifestCache(cachedLocal, cachedRemote)
    service.clearPreparedManifestCache()
    expect((service as any).planManifestCache).toBeNull()
  })

  it('setPlanManifestCache invalidates stale preparedManifests from an earlier empty planSync', async () => {
    const emptySnapshot = {
      version: SYNC_MANIFEST_VERSION,
      updatedAt: 1,
      deviceId: 'remote',
      headRevision: 745,
      files: {
        'DemoVault/Journals/2026/11/2026-11-13.md': {
          hash: 'hash-old',
          size: 100,
          lastModified: 1000,
          revision: 1
        }
      }
    }
    const localAt745 = {
      version: SYNC_MANIFEST_VERSION,
      updatedAt: 1,
      deviceId: 'desktop-test',
      files: {
        'DemoVault/Journals/2026/11/2026-11-13.md': {
          hash: 'hash-old',
          size: 100,
          lastModified: 1000
        }
      }
    }
    const remoteAt746 = {
      version: SYNC_MANIFEST_VERSION,
      updatedAt: 2,
      deviceId: 'baishou-cloud',
      headRevision: 746,
      files: {
        'DemoVault/Journals/2026/11/2026-11-13.md': {
          hash: 'hash-new-from-mobile',
          size: 180,
          lastModified: 2000,
          revision: 2
        }
      }
    }

    vi.spyOn(service, 'getRemoteSnapshot').mockResolvedValue(emptySnapshot)
    vi.spyOn(service, 'getLocalManifest').mockResolvedValue(localAt745)
    vi.spyOn(service, 'getSyncStorageHistoryState').mockResolvedValue('match')

    const planCtx = {
      registeredVaults: ['DemoVault'],
      diskVaultNames: ['DemoVault'],
      activeVaultName: 'DemoVault'
    }

    // 1. 首轮规划无变更（不进入 sync()，因此曾残留 120s TTL 的 preparedManifests）
    service.clearPlanManifestCache()
    service.setPlanManifestCache(localAt745, emptySnapshot)
    const firstPlan = await service.planSync(planCtx)
    expect(firstPlan.changeCount).toBe(0)

    // 2. 移动端上传新文本后，桌面端 120s 内再次规划（复现日志中 sinceRevision=745 反复返回 0 变更的问题）
    service.clearPlanManifestCache()
    service.setPlanManifestCache(localAt745, remoteAt746)
    const secondPlan = await service.planSync(planCtx)
    expect(secondPlan.changeCount).toBe(1)
    expect(secondPlan.items).toEqual([
      expect.objectContaining({
        filePath: 'DemoVault/Journals/2026/11/2026-11-13.md',
        action: 'download'
      })
    ])
  })

  it('direct planSync calls never reuse stale preparedManifests, while subsequent sync() reuses once and clears on failure', async () => {
    const ancestor = {
      version: SYNC_MANIFEST_VERSION,
      updatedAt: 1,
      deviceId: 'remote',
      headRevision: 10,
      files: {
        'DemoVault/Journals/2026/11/2026-11-13.md': {
          hash: 'h1',
          size: 10,
          lastModified: 1000,
          revision: 1
        }
      }
    }
    const local = {
      version: SYNC_MANIFEST_VERSION,
      updatedAt: 1,
      deviceId: 'desktop-test',
      files: {
        'DemoVault/Journals/2026/11/2026-11-13.md': {
          hash: 'h1',
          size: 10,
          lastModified: 1000
        }
      }
    }
    const updatedRemote = {
      version: SYNC_MANIFEST_VERSION,
      updatedAt: 2,
      deviceId: 'baishou-cloud',
      headRevision: 11,
      files: {
        'DemoVault/Journals/2026/11/2026-11-13.md': {
          hash: 'h2',
          size: 20,
          lastModified: 2000,
          revision: 2
        }
      }
    }

    vi.spyOn(service, 'buildLocalManifest').mockResolvedValue(local)
    const remoteSpy = vi
      .spyOn(service, 'getRemoteManifest')
      .mockResolvedValueOnce(ancestor)
      .mockResolvedValueOnce(updatedRemote)
    vi.spyOn(service, 'getRemoteSnapshot').mockResolvedValue(ancestor)
    vi.spyOn(service, 'getLocalManifest').mockResolvedValue(local)
    vi.spyOn(service, 'getSyncStorageHistoryState').mockResolvedValue('match')

    const planCtx = {
      registeredVaults: ['DemoVault'],
      diskVaultNames: ['DemoVault'],
      activeVaultName: 'DemoVault'
    }

    const p1 = await service.planSync(planCtx)
    expect(p1.changeCount).toBe(0)

    const p2 = await service.planSync(planCtx)
    expect(p2.changeCount).toBe(1)
    expect(remoteSpy).toHaveBeenCalledTimes(2)

    // 紧接 planSync 之后执行 sync() 应复用本轮 preparedManifests（不再多拉一次 getRemoteManifest）
    vi.mocked(cloudClient.downloadFile).mockRejectedValueOnce(new Error('network boom'))
    await expect(service.sync()).rejects.toThrow()
    expect(remoteSpy).toHaveBeenCalledTimes(2)

    // sync() 失败后 finally 必须清空 preparedManifests，防止下次同步误用
    expect((service as any).preparedManifests).toBeNull()
    expect((service as any).planManifestCache).toBeNull()
  })
})
