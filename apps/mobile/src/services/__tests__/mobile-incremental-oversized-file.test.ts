import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createEmptySyncManifest, type S3SyncConfig, type SyncManifest } from '@baishou/shared'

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
  isExternalStorageNativeAvailable: () => false,
  isLocalFsNativeAvailable: () => false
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
    getEncryptionKeyBytes: () => new Uint8Array(32).fill(7)
  }
}))

vi.mock('../mobile-incremental-sync-session.util', () => ({
  clearIncrementalSyncSession: vi.fn(async () => {})
}))

vi.mock('@baishou/core-mobile', () => ({
  applyJsonlConflictResolved: async () => 'overwritten',
  isMonthlyJsonlRawPath: () => false
}))

import { uploadBaiShouCloud } from '../mobile-incremental-cloud-baishou.ops'
import type { IncrementalCloudOpsHost } from '../mobile-incremental-cloud-ops.types'
import { createCheckpointRuntime } from '../mobile-incremental-engine-checkpoint.helpers'
import { runSyncThreeWay } from '../mobile-incremental-engine-sync.ops'
import type { MobileIncrementalEngineWorker } from '../mobile-incremental-engine.worker'
import { friendlyMobileSyncError } from '../../utils/friendly-sync-error'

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

describe('Mobile incremental oversized file isolation (403 FILE_TOO_LARGE_FOR_PLAN)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockClientActions.cloudFileRevisions = new Map<string, number>()
  })

  it('isolates 403 FILE_TOO_LARGE_FOR_PLAN in uploadBaiShouCloud & runSyncThreeWay while syncing remaining files', async () => {
    const oversizedBytes = Math.round(226.2 * 1024 * 1024)
    const maxSingleBytes = 100 * 1024 * 1024
    const host: IncrementalCloudOpsHost = {
      config: {
        enabled: true,
        target: 'baishou-cloud',
        endpoint: '',
        region: '',
        bucket: '',
        path: '',
        accessKey: '',
        secretKey: '',
        cloudApiBaseUrl: 'https://cloud.example.com',
        cloudDekHex: '07'.repeat(32)
      },
      fileSystem: {
        stat: async () => ({ isFile: true, size: 4, mtimeMs: 3000 })
      } as unknown as IncrementalCloudOpsHost['fileSystem'],
      cloudFileRevisions: new Map<string, number>(),
      transferProgressDestPath: '',
      basePath: () => '',
      relFromLocal: (p) => p,
      reportActivity: () => {},
      reportTransfer: () => {},
      fetchWithAbort: vi.fn(async (url: string) => {
        if (url.endsWith('/v1/sync/upload-prepare')) {
          return new Response(
            JSON.stringify({
              ok: false,
              error: {
                code: 'FILE_TOO_LARGE_FOR_PLAN',
                message: '单文件体积超出当前套餐上限',
                details: {
                  sizeBytes: oversizedBytes,
                  maxSingleFileSizeBytes: maxSingleBytes
                }
              }
            }),
            { status: 403 }
          )
        }
        return new Response('{}', { status: 404 })
      }),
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

    let uploadErr: unknown
    try {
      await uploadBaiShouCloud(
        host,
        '新的小窝/Attachments/backup.zip_1.bak',
        '/sync-root/新的小窝/Attachments/backup.zip_1.bak'
      )
    } catch (err) {
      uploadErr = err
    }
    expect(uploadErr).toMatchObject({
      code: 'FILE_TOO_LARGE_FOR_PLAN',
      relPath: '新的小窝/Attachments/backup.zip_1.bak',
      sizeBytes: oversizedBytes,
      maxSingleFileSizeBytes: maxSingleBytes
    })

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
        '新的小窝/Attachments/backup.zip_1.bak': {
          hash: 'oversized-hash',
          size: oversizedBytes,
          lastModified: 5000
        },
        'Personal/Journals/normal.md': {
          hash: 'normal-hash',
          size: 120,
          lastModified: 5000
        }
      }
    }
    const remoteManifest: SyncManifest = {
      ...createEmptySyncManifest('dev-remote'),
      headRevision: 3,
      files: {}
    }
    const captured: { local: SyncManifest | null; snapshot: SyncManifest | null } = {
      local: null,
      snapshot: null
    }

    mockClientActions.uploadFile.mockImplementation(async (_full: string, rel: string) => {
      if (rel === '新的小窝/Attachments/backup.zip_1.bak') {
        throw uploadErr
      }
      mockClientActions.cloudFileRevisions.set(rel, 1)
    })
    mockClientActions.getLatestSyncedState.mockReturnValue({
      headRevision: 4,
      fileRevisions: { 'Personal/Journals/normal.md': 1 }
    })

    const fakeWorker = {
      host: {
        deviceId: 'dev-mobile-1',
        pendingSyncLocalManifest: null,
        invalidateExternalSyncMounts: vi.fn(),
        takePendingSyncLocalManifest: () => localManifest,
        takePendingSyncRemoteManifest: () => null,
        manifestCommitQueue: { run: async (fn: () => Promise<void>) => fn() },
        setLastConflicts: vi.fn(),
        fileSystem: {
          exists: async () => true,
          unlink: async () => {},
          stat: async () => ({ isFile: true, size: 120, mtimeMs: 5000 }),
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
      loadRemoteSnapshot: async () => structuredClone(remoteManifest),
      readLocalManifestFile: async () => localManifest,
      loadLocalVaultIdToNameMap: async () => ({}),
      loadLastRemoteVaultsSnapshot: async () => ({ vaults: {} }),
      saveLastRemoteVaultsSnapshot: async () => {},
      resolveSyncFullPath: async (root: string, rel: string) => `${root}/${rel}`,
      backupLocalFile: async () => {},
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

    let runErr: unknown
    try {
      await runSyncThreeWay(fakeWorker, config)
    } catch (err) {
      runErr = err
    }

    expect(runErr).toBeInstanceOf(Error)
    const msg = (runErr as Error).message
    expect(msg).toContain('FILE_TOO_LARGE_FOR_PLAN')
    expect(msg).toContain('新的小窝/Attachments/backup.zip_1.bak (226.2 MB / 上限 100 MB)')
    expect(captured.local?.files['Personal/Journals/normal.md']).toBeDefined()
    expect(captured.local?.files['新的小窝/Attachments/backup.zip_1.bak']).toBeUndefined()
    expect(captured.snapshot?.files['新的小窝/Attachments/backup.zip_1.bak']).toBeUndefined()

    const mockT = ((_k: string, fallback?: string) => fallback ?? _k) as never
    expect(friendlyMobileSyncError(msg, mockT)).toBe(
      '其余文件已同步完成；以下文件超出当前套餐单文件上限未上传：新的小窝/Attachments/backup.zip_1.bak (226.2 MB / 上限 100 MB)，请移除超大文件或升级套餐'
    )
  })
})
