import * as nodeCrypto from 'node:crypto'
import { describe, it, expect, vi, beforeEach } from 'vitest'

const { readChunkMock } = vi.hoisted(() => ({
  readChunkMock: vi.fn()
}))

vi.mock('expo-crypto', () => ({
  CryptoDigestAlgorithm: { MD5: 'MD5' },
  digest: vi.fn(async (_algo: string, data: unknown) => {
    // 复现 expo-crypto 原生 TypedArray 校验，防止误传 ArrayBuffer 被单测漏放
    if (!ArrayBuffer.isView(data) || data instanceof DataView) {
      throw new Error(
        `[digest] Cannot convert '${Object.prototype.toString.call(data)}' to a Kotlin type. no ArrayBuffer attached`
      )
    }
    const bytes = Buffer.from(data.buffer, data.byteOffset, data.byteLength)
    const hash = nodeCrypto.createHash('md5').update(bytes).digest()
    return hash.buffer.slice(hash.byteOffset, hash.byteOffset + hash.byteLength)
  })
}))

vi.mock('react-native', () => ({
  Platform: { OS: 'ios' }
}))

vi.mock('expo-baishou-server', () => ({
  isLocalFsNativeAvailable: () => false
}))

vi.mock('expo-file-system/legacy', () => ({
  EncodingType: { Base64: 'base64' },
  writeAsStringAsync: vi.fn()
}))

vi.mock('../mobile-sync-file-read.util', () => ({
  readSyncFileChunk: readChunkMock
}))

vi.mock('../mobile-baishou-cloud-session.store', () => ({
  mobileBaiShouCloudSessionStore: {
    ensureLoaded: vi.fn().mockResolvedValue(undefined),
    peekCached: vi.fn().mockReturnValue({
      apiBaseUrl: 'https://cloud.example.test',
      accessToken: 'tok_test',
      dekHex: '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef'
    }),
    clearAuth: vi.fn(),
    refreshAccessTokenViaServer: vi.fn()
  }
}))

import * as Crypto from 'expo-crypto'
import { computeBaiShouCloudKeyedContentHash } from '@baishou/shared'
import * as expoCryptoStub from '../../test-stubs/expo-crypto'
import { md5HexFromBytes } from '../mobile-sync-file-md5.util'
import { deleteBaiShouCloud, uploadBaiShouCloud } from '../mobile-incremental-cloud-baishou.ops'

describe('Mobile BaiShou Cloud single-read & manifest hash reuse', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('md5HexFromBytes computes exact MD5 for full buffers, subarray views, and empty inputs via TypedArray', async () => {
    const outer = new TextEncoder().encode('prefix::payload-bytes::suffix')
    const fullExpected = nodeCrypto.createHash('md5').update(outer).digest('hex')
    expect(await md5HexFromBytes(outer)).toBe(fullExpected)

    const slice = outer.subarray(8, 21)
    const sliceExpected = nodeCrypto.createHash('md5').update(slice).digest('hex')
    expect(await md5HexFromBytes(slice)).toBe(sliceExpected)

    const digestMock = vi.mocked(Crypto.digest)
    expect(digestMock).toHaveBeenCalledTimes(2)
    for (const [, arg] of digestMock.mock.calls) {
      expect(arg).toBeInstanceOf(Uint8Array)
    }

    expect(await md5HexFromBytes(new Uint8Array(0))).toBe('d41d8cd98f00b204e9800998ecf8427e')
    expect(digestMock).toHaveBeenCalledTimes(2)

    await expect(expoCryptoStub.digest('MD5', outer.buffer.slice(0))).rejects.toThrow(
      'no ArrayBuffer attached'
    )
    const stubDigest = await expoCryptoStub.digest('MD5', slice)
    expect(Buffer.from(stubDigest).toString('hex')).toBe(sliceExpected)
  })

  it('uploadBaiShouCloud reuses clientContentHash hint and reads file only once via readSyncFileChunk', async () => {
    const payload = new TextEncoder().encode('hello baishou cloud single read')
    const precomputedMd5 = nodeCrypto.createHash('md5').update(payload).digest('hex')
    readChunkMock.mockResolvedValue(
      payload.buffer.slice(payload.byteOffset, payload.byteOffset + payload.byteLength)
    )

    const readFileSpy = vi.fn()
    const capturedBodies: Array<Record<string, unknown>> = []
    const host = {
      config: {
        target: 'baishou-cloud',
        cloudApiBaseUrl: 'https://cloud.example.test',
        cloudAccessToken: 'tok_test',
        cloudDekHex: '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef'
      },
      fileSystem: {
        stat: vi.fn().mockResolvedValue({ size: payload.byteLength, mtimeMs: 1_700_000_123_000 }),
        readFile: readFileSpy
      },
      reportActivity: vi.fn(),
      reportTransfer: vi.fn(),
      fetchWithAbort: vi.fn(async (url: string, init?: RequestInit) => {
        if (url.endsWith('/v1/sync/upload-prepare')) {
          capturedBodies.push(JSON.parse(String(init?.body ?? '{}')))
          return new Response(
            JSON.stringify({
              ok: true,
              data: {
                uploadSessionId: 'u-1',
                uploadUrl: 'https://cos.example.test/put',
                requiredHeaders: {}
              }
            }),
            { status: 200 }
          )
        }
        if (url === 'https://cos.example.test/put') {
          return new Response('', { status: 200 })
        }
        return new Response(JSON.stringify({ ok: true, data: { revision: 7 } }), { status: 200 })
      })
    } as never

    await uploadBaiShouCloud(host, 'VaultA/Journals/2026/02/2026-02-15.md', '/sandbox/entry.md', {
      clientContentHash: precomputedMd5,
      clientMtimeMs: 1_700_000_123_000,
      expectedRevision: 6
    })

    const expectedKeyedHash = computeBaiShouCloudKeyedContentHash(
      '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef',
      precomputedMd5
    )
    expect(readFileSpy).not.toHaveBeenCalled()
    expect(readChunkMock).toHaveBeenCalledTimes(1)
    expect(capturedBodies[0]?.clientContentHash).toBe(expectedKeyedHash)
    expect(capturedBodies[0]?.clientContentHash).not.toBe(precomputedMd5)
    expect(capturedBodies[0]?.expectedRevision).toBe(6)
  })

  it('uploadBaiShouCloud computes MD5 in-memory from plainBytes without second disk read when hint is absent', async () => {
    const payload = new TextEncoder().encode('fallback in-memory md5 payload')
    const expectedMd5 = nodeCrypto.createHash('md5').update(payload).digest('hex')
    readChunkMock.mockResolvedValue(
      payload.buffer.slice(payload.byteOffset, payload.byteOffset + payload.byteLength)
    )

    const readFileSpy = vi.fn()
    const capturedBodies: Array<Record<string, unknown>> = []
    const host = {
      config: {
        target: 'baishou-cloud',
        cloudApiBaseUrl: 'https://cloud.example.test',
        cloudAccessToken: 'tok_test',
        cloudDekHex: '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef'
      },
      fileSystem: {
        stat: vi.fn().mockResolvedValue({ size: payload.byteLength, mtimeMs: 1_700_000_555_000 }),
        readFile: readFileSpy
      },
      reportActivity: vi.fn(),
      reportTransfer: vi.fn(),
      fetchWithAbort: vi.fn(async (url: string, init?: RequestInit) => {
        if (url.endsWith('/v1/sync/upload-prepare')) {
          capturedBodies.push(JSON.parse(String(init?.body ?? '{}')))
          return new Response(
            JSON.stringify({
              ok: true,
              data: {
                uploadSessionId: 'u-2',
                uploadUrl: 'https://cos.example.test/put',
                requiredHeaders: {}
              }
            }),
            { status: 200 }
          )
        }
        if (url === 'https://cos.example.test/put') {
          return new Response('', { status: 200 })
        }
        return new Response(JSON.stringify({ ok: true, data: { revision: 8 } }), { status: 200 })
      })
    } as never

    await uploadBaiShouCloud(host, 'VaultA/Journals/2026/02/2026-02-16.md', '/sandbox/entry2.md')

    const expectedKeyedHash = computeBaiShouCloudKeyedContentHash(
      '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef',
      expectedMd5
    )
    expect(readFileSpy).not.toHaveBeenCalled()
    expect(readChunkMock).toHaveBeenCalledTimes(1)
    expect(capturedBodies[0]?.clientContentHash).toBe(expectedKeyedHash)
    expect(capturedBodies[0]?.clientContentHash).not.toBe(expectedMd5)
  })

  it('sends X-Request-Id, X-Client-Platform, X-Client-Version and appends [reqId=...] on failed BaiShou Cloud mobile sync request', async () => {
    let sentHeaders: Record<string, string> = {}
    const host = {
      config: {
        target: 'baishou-cloud',
        cloudApiBaseUrl: 'https://cloud.example.test',
        cloudAccessToken: 'tok_test',
        cloudDekHex: '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef'
      },
      fetchWithAbort: vi.fn(async (_url: string, init?: RequestInit) => {
        sentHeaders = { ...(init?.headers as Record<string, string>) }
        return new Response(
          JSON.stringify({
            ok: false,
            error: { code: 'SYNC_REVISION_CONFLICT', message: '版本冲突' }
          }),
          {
            status: 409,
            headers: {
              'content-type': 'application/json',
              'x-request-id': 'mob_srv_req_409'
            }
          }
        )
      })
    } as never

    await expect(deleteBaiShouCloud(host, 'VaultA/Journals/test.md')).rejects.toThrow(
      /\[reqId=mob_srv_req_409\]/
    )
    expect(sentHeaders['X-Request-Id']).toMatch(/^req_[a-z0-9]+_[0-9a-f]{12}$/)
    expect(sentHeaders['X-Client-Platform']).toBe('ios')
    expect(sentHeaders['X-Client-Version']).toBeTruthy()
  })
})
