import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createEmptySyncManifest, type SyncManifest } from '@baishou/shared'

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
  readSyncFileChunk: vi.fn().mockResolvedValue(new Uint8Array([35, 32, 65]).buffer)
}))

const sessionState = vi.hoisted(() => ({
  dekHex: '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef'
}))

vi.mock('../mobile-baishou-cloud-session.store', () => ({
  mobileBaiShouCloudSessionStore: {
    ensureLoaded: async () => {},
    peekCached: () => ({
      apiBaseUrl: 'https://cloud.baishou.test',
      accessToken: 'mob-jwt-demo',
      dekHex: sessionState.dekHex
    }),
    getDeviceId: () => 'dev-mobile-old'
  }
}))

import {
  fetchAuthoritativeBaiShouCloudManifest,
  uploadBaiShouCloud
} from '../mobile-incremental-cloud-baishou.ops'
import type { IncrementalCloudOpsHost } from '../mobile-incremental-cloud-ops.types'

function createMobileHost(
  responder: (method: string, url: string, body?: string) => Promise<Response>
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
      cloudApiBaseUrl: 'https://cloud.baishou.test',
      cloudDekHex: sessionState.dekHex
    },
    fileSystem: {
      stat: async () => ({ isFile: true, size: 3, mtimeMs: 1700000000000 })
    } as unknown as IncrementalCloudOpsHost['fileSystem'],
    cloudFileRevisions: new Map<string, number>(),
    transferProgressDestPath: '',
    basePath: () => '',
    relFromLocal: (p) => p,
    reportActivity: () => {},
    reportTransfer: () => {},
    fetchWithAbort: vi.fn(async (url: string, init?: RequestInit) =>
      responder(init?.method ?? 'GET', url, init?.body ? String(init.body) : undefined)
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

describe('Mobile BaiShou-Cloud expired_purged full reconcile & 409 zero-revision self-heal', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('clears stale cloudFileRevisions and pulls full snapshot when remote is purged (headRevision=0 or storageUsedBytes=0)', async () => {
    for (const remoteHead of [
      { headRevision: 0, storageUsedBytes: 0, subscriptionStatus: 'active' },
      { headRevision: 150, storageUsedBytes: 0, subscriptionStatus: 'active' }
    ]) {
      const pullUrls: string[] = []
      const prepareRevisions: number[] = []
      const host = createMobileHost(async (method, url, body) => {
        if (url.endsWith('/v1/sync/head')) {
          return new Response(JSON.stringify({ ok: true, data: remoteHead }), { status: 200 })
        }
        if (url.includes('/v1/sync/files')) {
          pullUrls.push(url)
          return new Response(
            JSON.stringify({
              ok: true,
              data: {
                headRevision: remoteHead.headRevision,
                files: [],
                hasMore: false,
                nextCursor: null
              }
            }),
            { status: 200 }
          )
        }
        if (method === 'POST' && url.endsWith('/v1/sync/upload-prepare')) {
          const parsed = JSON.parse(body ?? '{}') as { expectedRevision: number }
          prepareRevisions.push(parsed.expectedRevision)
          return new Response(
            JSON.stringify({
              ok: true,
              data: {
                uploadSessionId: '00000000-0000-4000-8000-000000000001',
                uploadUrl: 'https://cos.baishou.test/put-mob',
                requiredHeaders: {}
              }
            }),
            { status: 200 }
          )
        }
        if (method === 'PUT' && url === 'https://cos.baishou.test/put-mob') {
          return new Response('', { status: 200 })
        }
        if (method === 'POST' && url.endsWith('/v1/sync/upload-complete')) {
          return new Response(
            JSON.stringify({ ok: true, data: { revision: 1, headRevision: 1 } }),
            { status: 200 }
          )
        }
        return new Response('{}', { status: 404 })
      })

      host.cloudFileRevisions?.set('Personal/Journals/2026-10-01.md', 8)
      const baseline: SyncManifest = {
        ...createEmptySyncManifest('dev-mobile-old'),
        headRevision: 150,
        files: {
          'Personal/Journals/2026-10-01.md': {
            hash: 'a'.repeat(32),
            size: 128,
            lastModified: 1700000000000,
            revision: 8
          }
        }
      }

      const reconciled = await fetchAuthoritativeBaiShouCloudManifest(
        host,
        'dev-mobile-old',
        baseline
      )

      expect(pullUrls).toHaveLength(1)
      expect(pullUrls[0]).not.toContain('sinceRevision=')
      expect(Object.keys(reconciled.files)).toEqual([])
      expect(host.cloudFileRevisions?.size).toBe(0)

      await uploadBaiShouCloud(
        host,
        'Personal/Journals/2026-10-01.md',
        '/sync-root/Personal/Journals/2026-10-01.md'
      )
      expect(prepareRevisions).toEqual([0])
      expect(host.cloudFileRevisions?.get('Personal/Journals/2026-10-01.md')).toBe(1)
    }
  })

  it('self-heals single-file upload on 409 SYNC_REVISION_CONFLICT when server reports currentRevision=0', async () => {
    const prepareRevisions: number[] = []
    const host = createMobileHost(async (method, url, body) => {
      if (method === 'POST' && url.endsWith('/v1/sync/upload-prepare')) {
        const parsed = JSON.parse(body ?? '{}') as { expectedRevision: number }
        prepareRevisions.push(parsed.expectedRevision)
        if (parsed.expectedRevision > 0) {
          return new Response(
            JSON.stringify({
              ok: false,
              error: {
                code: 'SYNC_REVISION_CONFLICT',
                message: `文件版本冲突：客户端期望版本 ${parsed.expectedRevision}，云端当前版本 0`
              }
            }),
            { status: 409 }
          )
        }
        return new Response(
          JSON.stringify({
            ok: true,
            data: {
              uploadSessionId: '00000000-0000-4000-8000-000000000002',
              uploadUrl: 'https://cos.baishou.test/put-heal',
              requiredHeaders: {}
            }
          }),
          { status: 200 }
        )
      }
      if (method === 'PUT' && url === 'https://cos.baishou.test/put-heal') {
        return new Response('', { status: 200 })
      }
      if (method === 'POST' && url.endsWith('/v1/sync/upload-complete')) {
        return new Response(JSON.stringify({ ok: true, data: { revision: 1, headRevision: 2 } }), {
          status: 200
        })
      }
      return new Response('{}', { status: 404 })
    })

    host.cloudFileRevisions?.set('Personal/Journals/2026-10-02.md', 9)
    await uploadBaiShouCloud(
      host,
      'Personal/Journals/2026-10-02.md',
      '/sync-root/Personal/Journals/2026-10-02.md'
    )

    expect(prepareRevisions).toEqual([9, 0])
    expect(host.cloudFileRevisions?.get('Personal/Journals/2026-10-02.md')).toBe(1)
  })
})
