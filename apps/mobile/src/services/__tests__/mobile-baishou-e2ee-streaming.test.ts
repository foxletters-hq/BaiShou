import * as nodeCrypto from 'node:crypto'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const state = vi.hoisted(() => ({
  testDekHex: '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef',
  testIvHex: 'aabbccddeeff001122334455',
  platformOs: 'android' as 'android' | 'ios',
  nativeStreamAvailable: true,
  nativeHttpUploadAvailable: true,
  e2eeEncryptFileAsync: vi.fn(),
  e2eeHttpDownloadAndDecryptFileAsync: vi.fn(),
  cancelHttpUploadFile: vi.fn(),
  httpUploadSyncFile: vi.fn(),
  readSyncFileChunk: vi.fn(),
  expoReadAsStringAsync: vi.fn(),
  expoWriteAsStringAsync: vi.fn(),
  expoDeleteAsync: vi.fn()
}))

vi.mock('react-native', () => ({
  Platform: {
    get OS() {
      return state.platformOs
    }
  }
}))

vi.mock('expo-baishou-server', () => ({
  isLocalFsNativeAvailable: () => false,
  isExternalStorageNativeAvailable: () => false,
  isNativeE2eeFileStreamAvailable: () => state.nativeStreamAvailable,
  e2eeEncryptFileAsync: state.e2eeEncryptFileAsync,
  e2eeHttpDownloadAndDecryptFileAsync: state.e2eeHttpDownloadAndDecryptFileAsync,
  cancelHttpUploadFile: state.cancelHttpUploadFile
}))

vi.mock('expo-file-system/legacy', () => ({
  EncodingType: { Base64: 'base64' },
  readAsStringAsync: state.expoReadAsStringAsync,
  writeAsStringAsync: state.expoWriteAsStringAsync,
  deleteAsync: state.expoDeleteAsync
}))

vi.mock('../mobile-sync-file-read.util', () => ({
  canHttpUploadSyncFileFromPath: () => state.nativeHttpUploadAvailable,
  httpUploadSyncFile: state.httpUploadSyncFile,
  readSyncFileChunk: state.readSyncFileChunk
}))

vi.mock('../mobile-app-paths', () => ({
  getAppCacheDirectory: () => 'file:///data/user/0/com.baishou.baishou/cache/',
  getAppDocumentDirectory: () => 'file:///data/user/0/com.baishou.baishou/files/'
}))

const TEST_DEK_HEX = state.testDekHex
const TEST_IV_HEX = state.testIvHex

vi.mock('../mobile-baishou-cloud-session.store', () => ({
  mobileBaiShouCloudSessionStore: {
    ensureLoaded: vi.fn().mockResolvedValue(undefined),
    peekCached: vi.fn().mockReturnValue({
      apiBaseUrl: 'https://cloud.example.test',
      accessToken: 'tok_stream_test',
      dekHex: state.testDekHex
    }),
    clearAuth: vi.fn(),
    refreshAccessTokenViaServer: vi.fn()
  }
}))

import {
  aes256GcmEncryptPure,
  computeBaiShouCloudKeyedContentHash,
  decryptPayloadWithDekHex,
  hexToBytes,
  sha256HexAsyncCrossPlatform
} from '@baishou/shared'
import { downloadBaiShouCloud, uploadBaiShouCloud } from '../mobile-incremental-cloud-baishou.ops'
import type { IncrementalCloudOpsHost } from '../mobile-incremental-cloud-ops.types'

function deterministicBytes(length: number): Uint8Array {
  const out = new Uint8Array(length)
  for (let i = 0; i < length; i++) {
    out[i] = (i * 131 + 17) & 0xff
  }
  return out
}

function createHost(params: {
  fileSize?: number
  mtimeMs?: number
  abortSignal?: AbortSignal
  onRequest: (method: string, url: string, body?: string) => Promise<Response>
  onUnlink?: (path: string) => Promise<void>
}): IncrementalCloudOpsHost {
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
      cloudApiBaseUrl: 'https://cloud.example.test',
      cloudAccessToken: 'tok_stream_test',
      cloudDekHex: TEST_DEK_HEX
    },
    abortSignal: params.abortSignal,
    fileSystem: {
      stat: vi.fn().mockResolvedValue({
        isFile: true,
        size: params.fileSize ?? 117_891_072,
        mtimeMs: params.mtimeMs ?? 1_700_000_000_000
      }),
      unlink: vi.fn(async (p: string) => {
        await params.onUnlink?.(p)
      })
    } as unknown as IncrementalCloudOpsHost['fileSystem'],
    cloudFileRevisions: new Map<string, number>(),
    transferProgressDestPath: '',
    basePath: () => '',
    relFromLocal: (p) => p,
    reportActivity: vi.fn(),
    reportTransfer: vi.fn(),
    fetchWithAbort: vi.fn(async (url: string, init?: RequestInit) =>
      params.onRequest(
        init?.method ?? 'GET',
        url,
        typeof init?.body === 'string' ? init.body : undefined
      )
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

describe('BaiShou Cloud E2EE cross-platform vector parity & Android 64KB streaming ops', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    state.platformOs = 'android'
    state.nativeStreamAvailable = true
    state.nativeHttpUploadAvailable = true
    state.expoDeleteAsync.mockResolvedValue(undefined)
  })

  it('produces identical AES-256-GCM ciphertext, SHA-256, and MD5 vectors as Kotlin StreamingE2eeFileCrypto across 0B and >192KB (multi-64KB) boundaries', async () => {
    const dekBytes = hexToBytes(TEST_DEK_HEX)
    const ivBytes = hexToBytes(TEST_IV_HEX)

    // Empty 0-byte vector
    const emptyCipher = aes256GcmEncryptPure(dekBytes, ivBytes, new Uint8Array(0))
    expect(emptyCipher.byteLength).toBe(16)
    expect(await sha256HexAsyncCrossPlatform(emptyCipher)).toBe(
      'e0acbff84386fd1bd8e4f14958b8452e7f474a1cff723e75248db48ad96d76bd'
    )
    expect(await decryptPayloadWithDekHex(emptyCipher, TEST_DEK_HEX, TEST_IV_HEX)).toEqual(
      new Uint8Array(0)
    )

    // Multi-64KB chunk vector (196,613 bytes = 3 * 65536 + 5)
    const multiPlain = deterministicBytes(196_613)
    const plainMd5 = nodeCrypto.createHash('md5').update(multiPlain).digest('hex')
    expect(plainMd5).toBe('ebb4b8352570a67ef12a0bcd72adfd49')

    const multiCipher = aes256GcmEncryptPure(dekBytes, ivBytes, multiPlain)
    expect(multiCipher.byteLength).toBe(196_629)
    expect(await sha256HexAsyncCrossPlatform(multiCipher)).toBe(
      'ac09c442eb85d441fe64434ea284124e2464e8f2cecd46566bef0106f311393b'
    )
    expect(await decryptPayloadWithDekHex(multiCipher, TEST_DEK_HEX, TEST_IV_HEX)).toEqual(
      multiPlain
    )

    // Tampered tag must be rejected by JS decryptor too
    const tampered = new Uint8Array(multiCipher)
    tampered[tampered.length - 1] ^= 0x01
    await expect(decryptPayloadWithDekHex(tampered, TEST_DEK_HEX, TEST_IV_HEX)).rejects.toThrow()
  })

  it('uploads 112.43MB session JSON via Android native streaming without reading file into JS heap, reports progress, self-heals 409(rev=0), and cleans temp file', async () => {
    const hugeSize = 117_891_072 // ~112.43 MB
    const cipherSize = hugeSize + 16
    const plainMd5 = 'ebb4b8352570a67ef12a0bcd72adfd49'
    const cipherSha256 = 'ac09c442eb85d441fe64434ea284124e2464e8f2cecd46566bef0106f311393b'

    let generatedTempPath = ''
    state.e2eeEncryptFileAsync.mockImplementation(async (_src: string, destCipherPath: string) => {
      generatedTempPath = destCipherPath
      return {
        ciphertextByteLength: cipherSize,
        sha256Hex: cipherSha256,
        ivHex: TEST_IV_HEX,
        plaintextMd5Hex: plainMd5
      }
    })
    state.httpUploadSyncFile.mockImplementation(
      async (
        _url: string,
        filePath: string,
        _method: string,
        _headers: Record<string, string>,
        onProgress?: (written: number, total: number) => void
      ) => {
        expect(filePath).toBe(generatedTempPath)
        onProgress?.(64 * 1024 * 1024, cipherSize)
        onProgress?.(cipherSize, cipherSize)
        return { status: 200 }
      }
    )

    const prepareBodies: Array<Record<string, unknown>> = []
    const unlinkedPaths: string[] = []
    const host = createHost({
      fileSize: hugeSize,
      onUnlink: async (p) => {
        unlinkedPaths.push(p)
      },
      onRequest: async (method, url, body) => {
        if (method === 'POST' && url.endsWith('/v1/sync/upload-prepare')) {
          const parsed = JSON.parse(body ?? '{}') as Record<string, unknown>
          prepareBodies.push(parsed)
          if (parsed.expectedRevision === 4) {
            return new Response(
              JSON.stringify({
                ok: false,
                error: {
                  code: 'SYNC_REVISION_CONFLICT',
                  message: '文件版本冲突：客户端期望版本 4，云端当前版本 0'
                }
              }),
              { status: 409 }
            )
          }
          return new Response(
            JSON.stringify({
              ok: true,
              data: {
                uploadSessionId: 'sess-stream-1',
                uploadUrl: 'https://cos.example.test/put-huge',
                requiredHeaders: { 'x-cos-meta-test': '1' }
              }
            }),
            { status: 200 }
          )
        }
        if (method === 'POST' && url.endsWith('/v1/sync/upload-complete')) {
          return new Response(
            JSON.stringify({ ok: true, data: { revision: 1, headRevision: 15 } }),
            { status: 200 }
          )
        }
        throw new Error(`Unexpected fetch call: ${method} ${url}`)
      }
    })

    const rel = 'VaultA/.baishou/sessions/legacy-112mb.json'
    host.cloudFileRevisions?.set(rel, 4)

    await uploadBaiShouCloud(
      host,
      rel,
      '/storage/emulated/0/BaiShou_Root/VaultA/.baishou/sessions/legacy-112mb.json'
    )

    // Never touched in-memory chunk read or Expo Base64!
    expect(state.readSyncFileChunk).not.toHaveBeenCalled()
    expect(state.expoReadAsStringAsync).not.toHaveBeenCalled()
    // Encrypted only ONCE even across 409 expectedRevision=4 -> 0 self-heal!
    expect(state.e2eeEncryptFileAsync).toHaveBeenCalledTimes(1)
    expect(prepareBodies.map((b) => b.expectedRevision)).toEqual([4, 0])
    expect(prepareBodies[1]?.sizeBytes).toBe(cipherSize)
    expect(prepareBodies[1]?.contentSha256).toBe(cipherSha256)
    expect(prepareBodies[1]?.encryptionIvHex).toBe(TEST_IV_HEX)
    expect(prepareBodies[1]?.clientContentHash).toBe(
      computeBaiShouCloudKeyedContentHash(TEST_DEK_HEX, plainMd5)
    )
    expect(state.httpUploadSyncFile).toHaveBeenCalledTimes(1)
    expect(host.cloudFileRevisions?.get(rel)).toBe(1)
    expect(host.cloudLatestHeadRevision).toBe(15)
    // Temp cipher file unconditionally cleaned up in finally
    expect(unlinkedPaths).toEqual([generatedTempPath])
    expect(state.expoDeleteAsync).toHaveBeenCalledTimes(1)
  })

  it('always cleans up tempCipherPath when COS PUT fails on native streaming upload', async () => {
    let generatedTempPath = ''
    state.e2eeEncryptFileAsync.mockImplementation(async (_src: string, dest: string) => {
      generatedTempPath = dest
      return {
        ciphertextByteLength: 1024,
        sha256Hex: 'a'.repeat(64),
        ivHex: TEST_IV_HEX,
        plaintextMd5Hex: 'b'.repeat(32)
      }
    })
    state.httpUploadSyncFile.mockResolvedValue({ status: 503 })

    const unlinkedPaths: string[] = []
    const host = createHost({
      fileSize: 1008,
      onUnlink: async (p) => {
        unlinkedPaths.push(p)
      },
      onRequest: async (_method, url) => {
        if (url.endsWith('/v1/sync/upload-prepare')) {
          return new Response(
            JSON.stringify({
              ok: true,
              data: {
                uploadSessionId: 'sess-fail',
                uploadUrl: 'https://cos.example.test/put-503',
                requiredHeaders: {}
              }
            }),
            { status: 200 }
          )
        }
        return new Response('{}', { status: 500 })
      }
    })

    await expect(
      uploadBaiShouCloud(
        host,
        'VaultA/Journals/fail.md',
        '/storage/emulated/0/BaiShou_Root/fail.md'
      )
    ).rejects.toThrow(/COS PUT failed \(503\)/)

    expect(generatedTempPath).toContain('e2ee_ul_')
    expect(unlinkedPaths).toEqual([generatedTempPath])
    expect(state.expoDeleteAsync).toHaveBeenCalledTimes(1)
  })

  it('downloads and decrypts via Android native streaming without arrayBuffer/Base64 and maps 404/SHA-256/Abort errors accurately', async () => {
    const hugePlainLen = 117_891_072
    state.e2eeHttpDownloadAndDecryptFileAsync.mockImplementation(
      async (
        _url: string,
        _dest: string,
        _dek: string,
        _iv: string,
        _sha: string,
        _headers?: Record<string, string>,
        onProgress?: (w: number, t: number) => void
      ) => {
        onProgress?.(50_000_000, hugePlainLen + 16)
        return { plaintextByteLength: hugePlainLen, status: 200 }
      }
    )

    const downloadUrlResponder = async (_method: string, url: string) => {
      if (url.endsWith('/v1/sync/download-url')) {
        return new Response(
          JSON.stringify({
            ok: true,
            data: {
              downloadUrl: 'https://cos.example.test/get-huge',
              contentSha256: 'c'.repeat(64),
              revision: 9,
              encryptionIvHex: TEST_IV_HEX
            }
          }),
          { status: 200 }
        )
      }
      throw new Error(`Unexpected GET via JS fetch: ${url}`)
    }

    const host = createHost({
      onRequest: downloadUrlResponder
    })

    const rel = 'VaultA/.baishou/sessions/legacy-112mb.json'
    await downloadBaiShouCloud(
      host,
      rel,
      '/data/user/0/com.baishou.baishou/cache/sync_dl_staged.json',
      '/storage/emulated/0/BaiShou_Root/VaultA/.baishou/sessions/legacy-112mb.json'
    )

    expect(state.expoWriteAsStringAsync).not.toHaveBeenCalled()
    expect(state.e2eeHttpDownloadAndDecryptFileAsync).toHaveBeenCalledTimes(1)
    expect(host.cloudFileRevisions?.get(rel)).toBe(9)
    expect(host.reportTransfer).toHaveBeenLastCalledWith(
      hugePlainLen,
      hugePlainLen,
      '/storage/emulated/0/BaiShou_Root/VaultA/.baishou/sessions/legacy-112mb.json'
    )

    // SHA-256 mismatch error formatting
    state.e2eeHttpDownloadAndDecryptFileAsync.mockRejectedValueOnce(
      new Error('[BaiShouCloud] Ciphertext SHA-256 mismatch (expected=cc, actual=dd)')
    )
    await expect(downloadBaiShouCloud(host, rel, '/tmp/staged', '/tmp/final')).rejects.toThrow(
      `[BaiShouCloud] Ciphertext SHA-256 mismatch for ${rel}`
    )

    // COS 404 error formatting
    state.e2eeHttpDownloadAndDecryptFileAsync.mockRejectedValueOnce(
      new Error('[BaiShouCloud] COS GET failed (404)')
    )
    await expect(downloadBaiShouCloud(host, rel, '/tmp/staged', '/tmp/final')).rejects.toThrow(
      `[BaiShouCloud] COS GET failed (404) for ${rel}`
    )

    // AbortSignal cancels native OkHttp transfer immediately
    const abortController = new AbortController()
    const abortHost = createHost({
      abortSignal: abortController.signal,
      onRequest: downloadUrlResponder
    })
    state.e2eeHttpDownloadAndDecryptFileAsync.mockImplementationOnce(
      () =>
        new Promise((_resolve, reject) => {
          abortController.signal.addEventListener('abort', () => {
            reject(new Error('HTTP download canceled'))
          })
          abortController.abort()
        })
    )
    await expect(
      downloadBaiShouCloud(abortHost, rel, '/tmp/staged_abort', '/tmp/final_abort')
    ).rejects.toThrow(/aborted|canceled|取消/i)
    expect(state.cancelHttpUploadFile).toHaveBeenCalled()
  })

  it('guards desktop setup.iss TryCloseBaiShou against /T process-tree kill that would terminate Chrome', () => {
    const setupIssPath = resolve(__dirname, '../../../../desktop/setup.iss')
    const setupIss = readFileSync(setupIssPath, 'utf8')
    expect(setupIss).not.toMatch(/'[^'\r\n]*\/T\b[^'\r\n]*'/i)
    const gentleIdx = setupIss.indexOf("'/IM BaiShou.exe'")
    const forceIdx = setupIss.indexOf("'/F /IM BaiShou.exe'")
    expect(gentleIdx).toBeGreaterThan(-1)
    expect(forceIdx).toBeGreaterThan(gentleIdx)
  })
})
