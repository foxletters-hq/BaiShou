import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  createEmptySyncManifest,
  type BaiShouCloudSyncFileItemDto,
  type S3SyncConfig,
  type SyncManifest
} from '@baishou/shared'

vi.mock('i18next', () => ({
  default: {
    t: (_k: string, fallback?: string) => fallback ?? _k,
    use() {
      return this
    },
    init() {
      return this
    },
    changeLanguage: async () => {}
  }
}))

vi.mock('expo-baishou-server', () => ({
  getLegacyFlutterStorageRoots: () => [],
  isExternalStorageNativeAvailable: () => false,
  isLocalFsNativeAvailable: () => false,
  externalCopy: () => {},
  externalCopyAsync: async () => {},
  externalCopyFileAsync: async () => {},
  externalDelete: () => {},
  externalGetInfo: () => ({ exists: false, isDirectory: false, modificationTime: 0, size: 0 }),
  externalMakeDirectory: () => {},
  externalMove: () => {},
  externalReadBase64: () => '',
  externalReadDirectory: () => [],
  externalReadString: () => '',
  externalWriteBase64: () => {},
  externalWriteString: () => {},
  externalAppendString: () => {},
  localAppendString: () => {},
  localGetInfo: () => ({ exists: false, isDirectory: false, modificationTime: 0, size: 0 }),
  localReadDirectory: () => [],
  localMd5Hex: () => '',
  externalMd5Hex: () => ''
}))

vi.mock('../android-external-fs', () => ({
  toFileUri: (p: string) => p,
  normalizeSyncFilePath: (p: string) => p.replace(/\\/g, '/')
}))

vi.mock('expo-file-system/legacy', () => ({
  EncodingType: { Base64: 'base64' },
  readAsStringAsync: vi.fn(),
  writeAsStringAsync: vi.fn(),
  deleteAsync: vi.fn()
}))

vi.mock('../mobile-http-transfer', () => ({
  FileSystemUploadType: { BINARY_CONTENT: 0 },
  uploadAsync: vi.fn().mockResolvedValue({ status: 201 }),
  downloadAsync: vi.fn().mockResolvedValue({ status: 200 })
}))

vi.mock('../mobile-sync-file-read.util', () => ({
  canHttpUploadSyncFileFromPath: () => false,
  httpUploadSyncFile: vi.fn(),
  readSyncFileChunk: vi.fn().mockResolvedValue(new ArrayBuffer(4))
}))

vi.mock('../mobile-app-paths', () => ({
  getAppCacheDirectory: () => 'file:///tmp/cache/',
  getAppDocumentDirectory: () => 'file:///tmp/docs/'
}))

vi.mock('../mobile-baishou-cloud-session.store', () => ({
  mobileBaiShouCloudSessionStore: {
    ensureLoaded: async () => {},
    peekCached: () => ({ apiBaseUrl: 'https://cloud.example.com', accessToken: 'tok-demo' }),
    getDeviceId: () => 'dev-mobile-1',
    getEncryptionKeyBytes: () => new Uint8Array(32).fill(7),
    createApiClient: () => {
      throw new Error('not used')
    }
  }
}))

vi.mock('../mobile-incremental-sync-session.util', () => ({
  clearIncrementalSyncSession: vi.fn(async () => {})
}))

vi.mock('@baishou/core-mobile', async () => {
  return {
    applyJsonlConflictResolved: async ({
      lineMerge,
      overwriteUpload,
      overwriteDownload,
      direction
    }: {
      lineMerge: () => Promise<boolean>
      overwriteUpload: () => Promise<void>
      overwriteDownload: () => Promise<void>
      direction: 'upload' | 'download'
    }) => {
      if (await lineMerge()) return 'merged'
      if (direction === 'upload') await overwriteUpload()
      else await overwriteDownload()
      return 'overwritten'
    },
    isMonthlyJsonlRawPath: () => false
  }
})

import { fetchAuthoritativeBaiShouCloudManifest } from '../mobile-incremental-cloud-baishou.ops'
import type { IncrementalCloudOpsHost } from '../mobile-incremental-cloud-ops.types'
import { createCheckpointRuntime } from '../mobile-incremental-engine-checkpoint.helpers'
import { runSyncThreeWay } from '../mobile-incremental-engine-sync.ops'
import { MobileIncrementalEngine } from '../mobile-incremental-engine'
import { MobileIncrementalEngineWorker } from '../mobile-incremental-engine.worker'

const mockClientActions = {
  uploadFile: vi.fn(),
  deleteFile: vi.fn(),
  downloadFile: vi.fn(),
  renameFile: vi.fn(),
  listFiles: vi.fn(),
  setTransferProgressCallback: vi.fn(),
  setTransferActivityCallback: vi.fn(),
  getLatestSyncedState: vi.fn(),
  cloudFileRevisions: new Map<string, number>()
}

vi.mock('../mobile-incremental-cloud.client', () => ({
  MobileIncrementalCloudClient: class {
    cloudFileRevisions = mockClientActions.cloudFileRevisions
    uploadFile = mockClientActions.uploadFile
    deleteFile = mockClientActions.deleteFile
    downloadFile = mockClientActions.downloadFile
    renameFile = mockClientActions.renameFile
    listFiles = mockClientActions.listFiles
    setVaultPath = vi.fn()
    setAbortSignal = vi.fn()
    setTransferProgressCallback = mockClientActions.setTransferProgressCallback
    setTransferActivityCallback = mockClientActions.setTransferActivityCallback
    getLatestSyncedState = mockClientActions.getLatestSyncedState
  }
}))

function createCloudOpsHost(
  responder: (method: string, url: string) => Promise<Response>
): IncrementalCloudOpsHost {
  return {
    config: {
      enabled: true,
      target: 'baishou-cloud',
      endpoint: '',
      region: '',
      bucket: '',
      path: '',
      accessKey: '',
      secretKey: '',
      cloudApiBaseUrl: 'https://cloud.example.com'
    },
    fileSystem: {} as IncrementalCloudOpsHost['fileSystem'],
    cloudFileRevisions: new Map<string, number>(),
    transferProgressDestPath: '',
    basePath: () => '',
    relFromLocal: (p) => p,
    reportActivity: () => {},
    reportTransfer: () => {},
    fetchWithAbort: vi.fn(async (url: string, init?: RequestInit) =>
      responder(init?.method ?? 'GET', url)
    ),
    transferWithAbort: async (run) => run(),
    signAndFetch: vi.fn(),
    readFileChunk: vi.fn(),
    s3ObjectKey: (rel) => rel,
    s3UrlOptions: (rel) => ({ endpoint: '', bucket: '', objectKey: rel }),
    isSyncManifestRel: () => false,
    webdavAuth: () => '',
    webdavConfiguredBaseUrl: () => '',
    adoptWebDavBaseUrl: () => {},
    webdavFileUrl: (rel) => rel,
    needsHttpStaging: () => false,
    httpStagingPath: (p) => p
  }
}

describe('Mobile incremental 409 conflict isolation & per-client revision state', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockClientActions.cloudFileRevisions = new Map<string, number>()
    mockClientActions.getLatestSyncedState.mockReturnValue({
      headRevision: undefined,
      fileRevisions: {}
    })
  })

  it('isolates fileRevisions per client instance and ignores empty baseline fast-path', async () => {
    const remoteItems: BaiShouCloudSyncFileItemDto[] = [
      {
        filename: '2026-11-18.md',
        filePath: 'Personal/Journals/2026-11-18.md',
        revision: 3,
        changedAtHeadRevision: 3,
        size: 120,
        contentSha256: 'hash-r3',
        encryptionIvHex: null,
        clientContentHash: 'hash-r3',
        clientMtimeMs: 1700000000000,
        isDeleted: false,
        lastModified: new Date(1700000000000).toISOString()
      }
    ]

    const hostA = createCloudOpsHost(async (_method, url) => {
      if (url.endsWith('/v1/sync/head')) {
        return new Response(JSON.stringify({ headRevision: 3 }), { status: 200 })
      }
      if (url.includes('/v1/sync/files')) {
        return new Response(
          JSON.stringify({ headRevision: 3, files: remoteItems, hasMore: false, nextCursor: null }),
          { status: 200 }
        )
      }
      return new Response('{}', { status: 404 })
    })

    const hostB = createCloudOpsHost(
      async () => new Response(JSON.stringify({ headRevision: 0 }), { status: 200 })
    )

    // 损坏/空的 baseline（files={} 且 removed={} 但 headRevision=3）不得走 fast-path，必须全量拉取真实列表
    const corruptBaseline: SyncManifest = {
      ...createEmptySyncManifest('dev-mobile-1'),
      headRevision: 3,
      files: {},
      removed: {}
    }

    const fetched = await fetchAuthoritativeBaiShouCloudManifest(
      hostA,
      'dev-mobile-1',
      corruptBaseline
    )
    expect(fetched.headRevision).toBe(3)
    expect(fetched.files['Personal/Journals/2026-11-18.md']?.revision).toBe(3)
    expect(hostA.cloudFileRevisions?.get('Personal/Journals/2026-11-18.md')).toBe(3)
    // hostB 隔离，不共享 hostA 的文件版本号
    expect(hostB.cloudFileRevisions?.get('Personal/Journals/2026-11-18.md')).toBeUndefined()

    // 有效 baseline 命中 fast-path 时，也必须预先把文件版本注入 host.cloudFileRevisions
    const validHost = createCloudOpsHost(async (_method, url) => {
      if (url.endsWith('/v1/sync/head')) {
        return new Response(JSON.stringify({ headRevision: 3 }), { status: 200 })
      }
      throw new Error('fast-path should not call /v1/sync/pull')
    })
    const fastManifest = await fetchAuthoritativeBaiShouCloudManifest(
      validHost,
      'dev-mobile-1',
      fetched
    )
    expect(fastManifest.files['Personal/Journals/2026-11-18.md']?.revision).toBe(3)
    expect(validHost.cloudFileRevisions?.get('Personal/Journals/2026-11-18.md')).toBe(3)
  })

  it('isolates 409 SYNC_REVISION_CONFLICT per file, saves valid revisions, and clears headRevision on snapshot for next-round merge', async () => {
    const config: S3SyncConfig = {
      enabled: true,
      target: 'baishou-cloud',
      endpoint: '',
      region: '',
      bucket: '',
      path: '',
      accessKey: '',
      secretKey: '',
      cloudApiBaseUrl: 'https://cloud.example.com'
    }

    const localManifest: SyncManifest = {
      ...createEmptySyncManifest('dev-mobile-1'),
      files: {
        'Personal/Journals/ok.md': { hash: 'h-ok-local', size: 10, lastModified: 2000 },
        'Personal/Journals/conflict.md': { hash: 'h-conf-local', size: 20, lastModified: 2000 }
      }
    }

    const remoteManifest: SyncManifest = {
      ...createEmptySyncManifest('dev-remote'),
      headRevision: 5,
      files: {
        'Personal/Journals/conflict.md': {
          hash: 'h-conf-ancestor',
          size: 18,
          lastModified: 1000,
          revision: 1
        }
      }
    }

    const ancestorSnapshot: SyncManifest = {
      ...createEmptySyncManifest('dev-mobile-1'),
      headRevision: 5,
      files: {
        'Personal/Journals/conflict.md': {
          hash: 'h-conf-ancestor',
          size: 18,
          lastModified: 1000,
          revision: 1
        }
      }
    }

    const backedUpPaths: string[] = []
    const captured: { local: SyncManifest | null; snapshot: SyncManifest | null } = {
      local: null,
      snapshot: null
    }

    mockClientActions.uploadFile.mockImplementation(async (_fullPath: string, relPath: string) => {
      if (relPath === 'Personal/Journals/conflict.md') {
        const err = new Error(
          '[BaiShouCloud] POST /v1/sync/upload-prepare (409 SYNC_REVISION_CONFLICT): 文件版本冲突：客户端期望版本 0，云端当前版本 1'
        ) as Error & { status?: number; code?: string }
        err.status = 409
        err.code = 'SYNC_REVISION_CONFLICT'
        throw err
      }
      mockClientActions.cloudFileRevisions.set(relPath, 6)
    })

    mockClientActions.getLatestSyncedState.mockImplementation(() => ({
      headRevision: 6,
      fileRevisions: Object.fromEntries(mockClientActions.cloudFileRevisions.entries())
    }))

    const fakeWorker = {
      host: {
        deviceId: 'dev-mobile-1',
        pendingSyncLocalManifest: null,
        invalidateExternalSyncMounts: vi.fn(),
        takePendingSyncLocalManifest: () => null,
        takePendingSyncRemoteManifest: () => null,
        manifestCommitQueue: {
          run: async (fn: () => Promise<void>) => fn()
        },
        setLastConflicts: vi.fn(),
        fileSystem: {
          exists: async () => true,
          unlink: async () => {},
          stat: async () => ({ isFile: true, size: 10, mtimeMs: 2000 }),
          readFile: async () => '',
          writeFile: async () => {}
        }
      },
      syncRoot: async () => '/sync-root',
      syncMetaDir: async () => '/sync-root/.baishou',
      emptyManifest: () => createEmptySyncManifest('dev-mobile-1'),
      getIncrementalMetaDir: (root: string) => `${root}/.baishou`,
      buildLocalManifest: async () => localManifest,
      getRemoteManifest: async () => remoteManifest,
      fetchRemoteManifest: async () => remoteManifest,
      getSyncStorageHistoryState: async () => ({
        hasLocalManifest: true,
        hasRemoteSnapshot: true,
        localFileCount: 2,
        remoteSnapshotCount: 1
      }),
      loadRemoteSnapshot: async () => ancestorSnapshot,
      readLocalManifestFile: async () => localManifest,
      loadLocalVaultIdToNameMap: async () => ({}),
      loadLastRemoteVaultsSnapshot: async () => ({ vaults: {} }),
      saveLastRemoteVaultsSnapshot: async () => {},
      resolveSyncFullPath: async (root: string, rel: string) => `${root}/${rel}`,
      backupLocalFile: async (_root: string, rel: string) => {
        backedUpPaths.push(rel)
      },
      downloadSyncFile: async () => true,
      bindTransferProgress: () => () => undefined,
      trackInFlightTransfer: vi.fn(),
      emitFileTransferStart: vi.fn(),
      createCheckpointRuntime: () =>
        createCheckpointRuntime({
          saveLocalManifest: async (m: SyncManifest) => {
            captured.local = m
          },
          saveRemoteSnapshot: async (m: SyncManifest) => {
            captured.snapshot = m
          },
          flushRemoteManifestCheckpoint: async () => {},
          touchSyncSession: async () => {}
        }),
      applyDecisionToManifest: async (m: SyncManifest) => m,
      saveLocalManifest: async (m: SyncManifest) => {
        captured.local = m
      },
      saveRemoteSnapshot: async (m: SyncManifest) => {
        captured.snapshot = m
      },
      flushRemoteManifestCheckpoint: async () => {},
      touchSyncSession: async () => {}
    } as unknown as MobileIncrementalEngineWorker

    const outcome = await runSyncThreeWay(fakeWorker, config)

    // 1. 409 仅隔离 conflict.md，ok.md 正常完成上传，不崩溃整个同步流程
    expect(outcome.uploaded).toBe(1)
    expect(outcome.uploadedPaths).toEqual(['Personal/Journals/ok.md'])
    expect(outcome.revisionConflicts).toEqual(['Personal/Journals/conflict.md'])
    expect(outcome.conflicts).toBe(1)
    expect(backedUpPaths).toEqual(['Personal/Journals/conflict.md'])

    // 2. ok.md 携带服务端返回 revision=6 写入 manifest
    expect(captured.local?.files['Personal/Journals/ok.md']?.revision).toBe(6)

    // 3. 发生 409 且冲突文件已在远端基线内时，remoteSnapshot 回退至冲突前基线 headRevision=5（保持增量拉取），且保留冲突文件的旧祖先快照
    expect(captured.snapshot?.headRevision).toBe(5)
    expect(captured.snapshot?.files['Personal/Journals/conflict.md']?.hash).toBe('h-conf-ancestor')
    expect(captured.snapshot?.files['Personal/Journals/ok.md']?.revision).toBe(6)
  })

  it('discardPendingLocalManifest clears local scan fingerprint while preserving remote manifest for reload', async () => {
    const engine = new MobileIncrementalEngine(
      { getRootDirectory: async () => '/sync-root' } as never,
      {} as never,
      'dev-mobile-1'
    )
    const oldLocal = createEmptySyncManifest('dev-mobile-1')
    const cachedRemote = {
      ...createEmptySyncManifest('dev-remote'),
      files: { 'RemoteVault/a.md': { hash: 'h1', size: 10, lastModified: 1000 } }
    }
    engine.setPlanManifestCache({ local: oldLocal, remote: cachedRemote })
    engine.setLastPlanLocalScanFingerprint('stale-fp')

    engine.discardPendingLocalManifest()

    expect(engine.planManifestCache).toBeNull()
    expect(engine.lastPlanLocalScanFingerprint).toBeNull()
    expect(engine.peekPendingSyncRemoteManifest()).toEqual(cachedRemote)

    const refreshedLocal = {
      ...createEmptySyncManifest('dev-mobile-1'),
      files: { 'vault_registry.json': { hash: 'h-reg', size: 20, lastModified: 2000 } }
    }
    const worker = new MobileIncrementalEngineWorker(engine)
    const buildSpy = vi.spyOn(worker, 'buildLocalManifest').mockResolvedValue(refreshedLocal)
    const remoteSpy = vi.spyOn(worker, 'getRemoteManifest')

    const reloaded = await worker.loadPlanManifests({
      enabled: true,
      target: 'baishou-cloud',
      endpoint: '',
      region: '',
      bucket: '',
      path: '',
      accessKey: '',
      secretKey: '',
      cloudApiBaseUrl: 'https://cloud.example.com'
    })

    expect(buildSpy).toHaveBeenCalledTimes(1)
    expect(remoteSpy).not.toHaveBeenCalled()
    expect(reloaded.local).toEqual(refreshedLocal)
    expect(reloaded.remote).toEqual(cachedRemote)

    engine.endPlanSession()
    expect(engine.lastPlanLocalScanFingerprint).toBeNull()
  })
})
