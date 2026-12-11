import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import i18n from 'i18next'
import { BaiShouCloudApiError, formatBaiShouCloudOperationError } from '@baishou/shared'

vi.mock('react-native', () => ({
  Platform: { OS: 'android' }
}))

vi.mock('../../cache/mobile-cache-coordinator', () => ({
  emitSyncMutation: vi.fn()
}))

vi.mock('../../screens/DiaryScreen/diary-local-history.util', () => ({
  captureMobileDiarySnapshot: vi.fn(async () => null)
}))

vi.mock('@react-native-async-storage/async-storage', () => {
  const backing = new Map<string, string>()
  return {
    default: {
      getItem: vi.fn(async (k: string) => backing.get(k) ?? null),
      setItem: vi.fn(async (k: string, v: string) => {
        backing.set(k, v)
      }),
      removeItem: vi.fn(async (k: string) => {
        backing.delete(k)
      })
    }
  }
})

import { mobileBaiShouCloudSessionStore } from '../mobile-baishou-cloud-session.store'
import {
  listMobileCloudDiaryCandidatePaths,
  listMobileCloudDiaryFiles,
  listMobileCloudFileVersionsByRelPath,
  purgeMobileCloudFileVersions
} from '../mobile-baishou-cloud-versions.service'

describe('mobile-baishou-cloud-versions.service HTTP error code preservation', () => {
  const originalFetch = globalThis.fetch

  beforeEach(async () => {
    mobileBaiShouCloudSessionStore.resetCacheForTesting()
    await mobileBaiShouCloudSessionStore.saveAuthSession({
      apiBaseUrl: 'https://sync.foxletters.com',
      accessToken: 'tok-valid',
      refreshToken: 'ref-valid',
      user: {
        id: 'u-1',
        email: 'demo@example.com',
        nickname: 'Demo',
        avatarUrl: null,
        hasE2eeMasterKey: true,
        createdAt: '2026-01-01T00:00:00.000Z'
      }
    })
    await mobileBaiShouCloudSessionStore.setDekHex('a'.repeat(64))
  })

  afterEach(() => {
    globalThis.fetch = originalFetch
    vi.restoreAllMocks()
  })

  it('preserves status, error.code, and requestId as BaiShouCloudApiError while sending client tracing headers', async () => {
    let seenHeaders: Record<string, string> = {}
    globalThis.fetch = vi.fn().mockImplementationOnce(async (_url: string, init?: RequestInit) => {
      seenHeaders = { ...(init?.headers as Record<string, string>) }
      return new Response(
        JSON.stringify({
          ok: false,
          error: {
            code: 'SUBSCRIPTION_FROZEN',
            message: '会员已到期超过 30 天进入冻结保留期，请续费后恢复访问'
          }
        }),
        {
          status: 403,
          headers: {
            'content-type': 'application/json',
            'x-request-id': 'srv_mob_ver_403'
          }
        }
      )
    }) as unknown as typeof fetch

    let caught: unknown = null
    try {
      await listMobileCloudDiaryCandidatePaths()
    } catch (err) {
      caught = err
    }

    expect(seenHeaders['X-Request-Id']).toMatch(/^req_[a-z0-9]+_[0-9a-f]{12}$/)
    expect(seenHeaders['X-Client-Platform']).toBe('android')
    expect(seenHeaders['X-Client-Version']).toBeTruthy()
    expect(caught).toBeInstanceOf(BaiShouCloudApiError)
    expect(caught).toMatchObject({
      status: 403,
      code: 'SUBSCRIPTION_FROZEN',
      requestId: 'srv_mob_ver_403'
    })
    expect(formatBaiShouCloudOperationError(caught, i18n.t.bind(i18n), '读取失败')).toContain(
      '自动清理队列'
    )
  })

  it('allows expired_readonly version reads to succeed when backend permits read grace access', async () => {
    globalThis.fetch = vi.fn().mockImplementation(async (url: string) => {
      if (url.includes('/v1/sync/versions')) {
        return new Response(
          JSON.stringify({
            ok: true,
            data: {
              filePath: 'personal/Journals/2026/11/2026-11-16.md',
              versions: [
                {
                  versionId: 'v-grace-1',
                  revision: 2,
                  sizeBytes: 1024,
                  contentSha256: 'abc',
                  encryptionIvHex: '1122',
                  clientContentHash: null,
                  clientMtimeMs: null,
                  modifiedByDevice: 'mobile-android',
                  isLatestGuaranteed: true,
                  expiresAt: null,
                  createdAt: '2026-11-16T08:00:00.000Z'
                }
              ]
            }
          }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        )
      }
      return new Response(
        JSON.stringify({
          ok: true,
          data: { headRevision: 2, files: [], hasMore: false, nextCursor: null }
        }),
        { status: 200, headers: { 'content-type': 'application/json' } }
      )
    }) as unknown as typeof fetch

    const list = await listMobileCloudFileVersionsByRelPath(
      'personal/Journals/2026/11/2026-11-16.md'
    )
    expect(list).toHaveLength(1)
    expect(list[0]?.versionId).toBe('v-grace-1')
  })

  it('keeps deleted diary files in listMobileCloudDiaryFiles with sinceRevision=0 and purges archived versions with keepCount=0', async () => {
    const pruneBodies: Array<Record<string, unknown>> = []
    const filesUrls: string[] = []
    globalThis.fetch = vi.fn().mockImplementation(async (url: string, init?: RequestInit) => {
      if (url.includes('/v1/sync/files')) {
        filesUrls.push(url)
        return new Response(
          JSON.stringify({
            ok: true,
            data: {
              headRevision: 5,
              hasMore: false,
              nextCursor: null,
              files: [
                {
                  filePath: 'Personal/Journals/2026/11/2026-11-20.md',
                  size: 200,
                  contentSha256: 'a1',
                  encryptionIvHex: '00',
                  clientContentHash: null,
                  clientMtimeMs: Date.parse('2026-11-20T09:00:00.000Z'),
                  revision: 5,
                  isDeleted: false,
                  lastModified: '2026-11-20T09:00:00.000Z'
                },
                {
                  filePath: 'Personal/Journals/2026/11/2026-11-18.md',
                  size: 180,
                  contentSha256: 'a2',
                  encryptionIvHex: '00',
                  clientContentHash: null,
                  clientMtimeMs: Date.parse('2026-11-18T09:00:00.000Z'),
                  revision: 4,
                  isDeleted: true,
                  lastModified: '2026-11-19T08:00:00.000Z'
                },
                {
                  filePath: '.baishou/settings/theme.json',
                  size: 40,
                  contentSha256: 'a3',
                  encryptionIvHex: '00',
                  clientContentHash: null,
                  clientMtimeMs: null,
                  revision: 2,
                  isDeleted: false,
                  lastModified: '2026-11-19T08:00:00.000Z'
                }
              ]
            }
          }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        )
      }
      if (url.includes('/v1/sync/versions/prune')) {
        pruneBodies.push(JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>)
        return new Response(
          JSON.stringify({
            ok: true,
            data: { prunedCount: 2, freedBytes: 400 }
          }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        )
      }
      return new Response(JSON.stringify({ ok: true, data: {} }), {
        status: 200,
        headers: { 'content-type': 'application/json' }
      })
    }) as unknown as typeof fetch

    const diaryFiles = await listMobileCloudDiaryFiles()
    expect(filesUrls).toHaveLength(1)
    expect(filesUrls[0]).toContain('sinceRevision=0')
    expect(diaryFiles).toHaveLength(2)
    expect(diaryFiles.map((f) => ({ path: f.filePath, isDeleted: f.isDeleted }))).toEqual([
      { path: 'Personal/Journals/2026/11/2026-11-20.md', isDeleted: false },
      { path: 'Personal/Journals/2026/11/2026-11-18.md', isDeleted: true }
    ])

    const purgeRes = await purgeMobileCloudFileVersions('Personal/Journals/2026/11/2026-11-18.md', [
      'head~r4',
      'v-arch-1',
      'v-arch-2'
    ])
    expect(purgeRes.prunedCount).toBe(2)
    expect(purgeRes.freedBytes).toBe(400)
    expect(pruneBodies).toEqual([
      {
        filePath: 'Personal/Journals/2026/11/2026-11-18.md',
        keepLatestOne: false,
        keepCount: 0
      }
    ])
  })
})
