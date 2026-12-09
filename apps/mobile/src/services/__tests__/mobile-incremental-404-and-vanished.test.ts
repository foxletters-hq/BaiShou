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

vi.mock('@baishou/core-mobile', () => ({
  applyJsonlConflictResolved: async () => 'overwritten',
  isMonthlyJsonlRawPath: () => false
}))

import {
  deleteBaiShouCloud,
  fetchAuthoritativeBaiShouCloudManifest
} from '../mobile-incremental-cloud-baishou.ops'
import type { IncrementalCloudOpsHost } from '../mobile-incremental-cloud-ops.types'
import { createCheckpointRuntime } from '../mobile-incremental-engine-checkpoint.helpers'
import { runSyncThreeWay } from '../mobile-incremental-engine-sync.ops'
import type { MobileIncrementalEngineWorker } from '../mobile-incremental-engine.worker'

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

describe('Mobile incremental 404 convergence, baseline heal & vanished local upload guard', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockClientActions.cloudFileRevisions = new Map<string, number>()
    mockClientActions.getLatestSyncedState.mockReturnValue({
      headRevision: undefined,
      fileRevisions: {}
    })
  })

  it('reconciles full manifest when baseline contains missing-revision entry and converges idempotently on delete 404', async () => {
    const requestedUrls: string[] = []
    const host = createCloudOpsHost(async (_method, url) => {
      requestedUrls.push(url)
      if (url.endsWith('/v1/sync/head')) {
        return new Response(JSON.stringify({ headRevision: 12 }), { status: 200 })
      }
      if (url.includes('/v1/sync/files')) {
        return new Response(
          JSON.stringify({
            headRevision: 12,
            hasMore: false,
            nextCursor: null,
            files: [
              {
                filename: 'Personal/Journals/ok.md',
                filePath: 'Personal/Journals/ok.md',
                revision: 2,
                changedAtHeadRevision: 12,
                size: 50,
                contentSha256: 'a'.repeat(64),
                encryptionIvHex: '11223344556677889900aabb',
                clientContentHash: 'md5-ok',
                clientMtimeMs: 1700000000000,
                isDeleted: false,
                lastModified: new Date(1700000000000).toISOString()
              }
            ]
          }),
          { status: 200 }
        )
      }
      if (url.endsWith('/v1/sync/delete')) {
        return new Response(
          JSON.stringify({
            ok: false,
            error: {
              code: 'SYNC_FILE_NOT_FOUND',
              message: '文件不存在或已删除: .baishou/settings/vault_overrides.json'
            }
          }),
          { status: 404 }
        )
      }
      return new Response('{}', { status: 404 })
    })

    const dirtyBaseline: SyncManifest = {
      ...createEmptySyncManifest('dev-mobile-1'),
      headRevision: 12,
      files: {
        'Personal/Journals/ok.md': {
          hash: 'md5-ok',
          size: 50,
          lastModified: 1700000000000,
          revision: 2
        },
        '.baishou/settings/vault_overrides.json': {
          hash: 'ghost',
          size: 20,
          lastModified: 1700000001000
        }
      }
    }

    const reconciled = await fetchAuthoritativeBaiShouCloudManifest(
      host,
      'dev-mobile-1',
      dirtyBaseline
    )
    expect(requestedUrls[1]).toContain('/v1/sync/files')
    expect(requestedUrls[1]).not.toContain('sinceRevision=')
    expect(reconciled.files['.baishou/settings/vault_overrides.json']).toBeUndefined()
    expect(reconciled.files['Personal/Journals/ok.md']?.revision).toBe(2)

    host.cloudFileRevisions?.set('.baishou/settings/vault_overrides.json', 1)
    await expect(
      deleteBaiShouCloud(host, '.baishou/settings/vault_overrides.json', 1)
    ).resolves.toBeUndefined()
    expect(host.cloudFileRevisions?.has('.baishou/settings/vault_overrides.json')).toBe(false)
    expect(host.cloudLatestHeadRevision).toBe(12)
  })

  it('skips vanished local files before upload without polluting snapshot and converges delete-remote 404 in runSyncThreeWay', async () => {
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
        '.baishou/settings/vault_overrides.json': {
          hash: 'vanished-hash',
          size: 40,
          lastModified: 2000
        }
      }
    }
    const remoteManifest: SyncManifest = {
      ...createEmptySyncManifest('dev-remote'),
      headRevision: 8,
      files: {
        'Personal/Journals/stale.md': {
          hash: 'stale-hash',
          size: 30,
          lastModified: 1000,
          revision: 1
        }
      }
    }
    const ancestorSnapshot: SyncManifest = structuredClone(remoteManifest)
    const captured: { local: SyncManifest | null; snapshot: SyncManifest | null } = {
      local: null,
      snapshot: null
    }

    mockClientActions.deleteFile.mockRejectedValueOnce(
      Object.assign(new Error('404 SYNC_FILE_NOT_FOUND'), {
        status: 404,
        code: 'SYNC_FILE_NOT_FOUND'
      })
    )
    mockClientActions.getLatestSyncedState.mockReturnValue({
      headRevision: 8,
      fileRevisions: {}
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
          exists: async (p: string) => !p.endsWith('vault_overrides.json'),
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
      buildLocalManifest: async () => createEmptySyncManifest('dev-mobile-1'),
      getRemoteManifest: async () => remoteManifest,
      fetchRemoteManifest: async () => remoteManifest,
      getSyncStorageHistoryState: async () => ({
        hasLocalManifest: true,
        hasRemoteSnapshot: true,
        localFileCount: 1,
        remoteSnapshotCount: 1
      }),
      loadRemoteSnapshot: async () => ancestorSnapshot,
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

    const outcome = await runSyncThreeWay(fakeWorker, config)

    expect(mockClientActions.uploadFile).not.toHaveBeenCalled()
    expect(outcome.uploaded).toBe(0)
    expect(outcome.deletedRemote).toBe(1)
    expect(outcome.deletedRemotePaths).toEqual(['Personal/Journals/stale.md'])
    expect(captured.snapshot?.files['.baishou/settings/vault_overrides.json']).toBeUndefined()
    expect(captured.snapshot?.files['Personal/Journals/stale.md']).toBeUndefined()
  })
})
