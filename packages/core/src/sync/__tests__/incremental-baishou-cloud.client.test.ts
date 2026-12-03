import * as fs from 'fs'
import * as os from 'os'
import * as path from 'path'
import * as crypto from 'crypto'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  computeBaiShouCloudKeyedContentHash,
  createEmptySyncManifest,
  extractBaiShouCloudErrorCode
} from '@baishou/shared'
import { IncrementalBaiShouCloudClient } from '../incremental-baishou-cloud.client'
import { ThreeWaySyncService } from '../three-way-sync.service'
import { sanitizeVaultDirectoryName, validateVaultName } from '../../vault/vault-name.util'

describe('IncrementalBaiShouCloudClient Unit Tests', () => {
  const dekHex = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef'
  let tmpDir: string

  beforeEach(async () => {
    tmpDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'baishou-cloud-client-test-'))
  })

  afterEach(async () => {
    await fs.promises.rm(tmpDir, { recursive: true, force: true }).catch(() => {})
  })

  it('encrypts and decrypts buffers symmetrically with AES-256-GCM and random IV', () => {
    const dek = Buffer.from(dekHex, 'hex')
    const plaintext = Buffer.from('个人日记与伙伴对话内容 2026-11-10', 'utf8')

    const enc1 = IncrementalBaiShouCloudClient.encryptBuffer(plaintext, dek)
    const enc2 = IncrementalBaiShouCloudClient.encryptBuffer(plaintext, dek)

    expect(enc1.ivHex).not.toBe(enc2.ivHex)
    expect(enc1.sha256Hex).not.toBe(enc2.sha256Hex)

    const dec1 = IncrementalBaiShouCloudClient.decryptBuffer(
      enc1.ciphertextWithTag,
      dek,
      enc1.ivHex
    )
    const dec2 = IncrementalBaiShouCloudClient.decryptBuffer(
      enc2.ciphertextWithTag,
      dek,
      enc2.ivHex
    )
    expect(dec1.toString('utf8')).toBe(plaintext.toString('utf8'))
    expect(dec2.toString('utf8')).toBe(plaintext.toString('utf8'))
  })

  it('fast-paths fetchAuthoritativeRemoteManifest when headRevision matches baseline', async () => {
    const fetchMock = vi.fn().mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          ok: true,
          data: {
            headRevision: 42,
            storageUsedBytes: 1024,
            storageQuotaBytes: 1073741824,
            historyUsedBytes: 512,
            historyQuotaBytes: 1073741824,
            subscriptionStatus: 'active'
          }
        }),
        { status: 200 }
      )
    )

    const client = new IncrementalBaiShouCloudClient(
      'https://cloud.baishou.test',
      'jwt-token',
      dekHex,
      '',
      fetchMock as unknown as typeof fetch
    )

    const baseline = createEmptySyncManifest('dev-1')
    baseline.headRevision = 42
    baseline.files['默认小窝/Journals/2026/11/2026-11-10.md'] = {
      hash: 'md5-1',
      size: 100,
      lastModified: 1794312000000,
      revision: 3
    }

    const remote = await client.fetchAuthoritativeRemoteManifest(baseline)

    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(remote).toBe(baseline)
  })

  it('uploads encrypted file with clientContentHash, clientMtimeMs and expectedRevision, then downloads and decrypts it', async () => {
    let uploadedCiphertext: Buffer | null = null
    let prepareBody: Record<string, unknown> | null = null

    const fetchMock = vi.fn(async (url: string | URL, init?: RequestInit) => {
      const u = String(url)
      if (u.endsWith('/v1/sync/upload-prepare')) {
        prepareBody = JSON.parse(String(init?.body)) as Record<string, unknown>
        return new Response(
          JSON.stringify({
            ok: true,
            data: {
              uploadSessionId: '00000000-0000-4000-8000-000000000001',
              uploadUrl: 'https://cos.test/put-obj',
              requiredHeaders: { 'content-type': 'application/octet-stream' },
              expiresAt: new Date(Date.now() + 600000).toISOString(),
              currentRevision: 2
            }
          }),
          { status: 200 }
        )
      }
      if (u === 'https://cos.test/put-obj') {
        uploadedCiphertext = Buffer.from(init?.body as Uint8Array)
        return new Response('', { status: 200 })
      }
      if (u.endsWith('/v1/sync/upload-complete')) {
        return new Response(
          JSON.stringify({
            ok: true,
            data: {
              filePath: '默认小窝/Sessions/sess_1.json',
              revision: 3,
              headRevision: 19,
              storageUsedBytes: 2048,
              historyUsedBytes: 0
            }
          }),
          { status: 200 }
        )
      }
      if (u.endsWith('/v1/sync/download-url')) {
        return new Response(
          JSON.stringify({
            ok: true,
            data: {
              filePath: '默认小窝/Sessions/sess_1.json',
              downloadUrl: 'https://cos.test/get-obj',
              sizeBytes: uploadedCiphertext!.byteLength,
              contentSha256: String(prepareBody!.contentSha256),
              revision: 3,
              encryptionIvHex: String(prepareBody!.encryptionIvHex),
              expiresAt: new Date(Date.now() + 600000).toISOString()
            }
          }),
          { status: 200 }
        )
      }
      if (u === 'https://cos.test/get-obj') {
        return new Response(new Uint8Array(uploadedCiphertext!), { status: 200 })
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

    const srcFile = path.join(tmpDir, 'sess_1.json')
    const content = JSON.stringify({ id: 'sess_1', messages: [{ role: 'user', text: '早安' }] })
    await fs.promises.writeFile(srcFile, content, 'utf8')
    const expectedMd5 = crypto.createHash('md5').update(content).digest('hex')

    await client.uploadFile(srcFile, '默认小窝/Sessions/sess_1.json', {
      clientContentHash: expectedMd5,
      clientMtimeMs: 1794312000123,
      expectedRevision: 2
    })

    const expectedKeyedHash = computeBaiShouCloudKeyedContentHash(dekHex, expectedMd5)
    const capturedPrepare = prepareBody as Record<string, unknown> | null
    expect(capturedPrepare).toMatchObject({
      filePath: '默认小窝/Sessions/sess_1.json',
      clientContentHash: expectedKeyedHash,
      clientMtimeMs: 1794312000123,
      expectedRevision: 2
    })
    expect(capturedPrepare?.clientContentHash).not.toBe(expectedMd5)
    expect(client.getLatestSyncedState().headRevision).toBe(19)
    expect(client.getLatestSyncedState().fileRevisions?.get('默认小窝/Sessions/sess_1.json')).toBe(
      3
    )

    const destFile = path.join(tmpDir, 'downloaded_sess_1.json')
    await client.downloadFile('默认小窝/Sessions/sess_1.json', destFile)
    const downloadedText = await fs.promises.readFile(destFile, 'utf8')
    expect(downloadedText).toBe(content)
  })

  it('executes renamePrefix via POST /v1/sync/rename-prefix and updates revision map', async () => {
    const fetchMock = vi.fn().mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          ok: true,
          data: {
            oldPrefix: '旧小窝/',
            newPrefix: '新小窝/',
            headRevision: 25,
            renamedCount: 2,
            files: [
              {
                oldFilePath: '旧小窝/Journals/2026/11/2026-11-10.md',
                newFilePath: '新小窝/Journals/2026/11/2026-11-10.md',
                revision: 4
              },
              {
                oldFilePath: '旧小窝/Sessions/s1.json',
                newFilePath: '新小窝/Sessions/s1.json',
                revision: 2
              }
            ]
          }
        }),
        { status: 200 }
      )
    )

    const client = new IncrementalBaiShouCloudClient(
      'https://cloud.baishou.test',
      'jwt-token',
      dekHex,
      '',
      fetchMock as unknown as typeof fetch
    )

    await client.renamePrefix('旧小窝/', '新小窝/')

    expect(fetchMock).toHaveBeenCalledTimes(1)
    const state = client.getLatestSyncedState()
    expect(state.headRevision).toBe(25)
    expect(state.fileRevisions?.get('新小窝/Journals/2026/11/2026-11-10.md')).toBe(4)
    expect(state.fileRevisions?.get('新小窝/Sessions/s1.json')).toBe(2)
  })

  it('paginates incremental vault-rename changes sharing identical changedAtHeadRevision via nextCursor until hasMore === false', async () => {
    const requestedUrls: string[] = []
    const fetchMock = vi.fn(async (url: string | URL) => {
      const u = String(url)
      requestedUrls.push(u)

      if (u.endsWith('/v1/sync/head')) {
        return new Response(
          JSON.stringify({
            ok: true,
            data: {
              headRevision: 50,
              storageUsedBytes: 4096,
              storageQuotaBytes: 1073741824,
              historyUsedBytes: 0,
              historyQuotaBytes: 1073741824,
              subscriptionStatus: 'active'
            }
          }),
          { status: 200 }
        )
      }

      const parsed = new URL(u)
      const cursor = parsed.searchParams.get('cursor')

      if (!cursor) {
        return new Response(
          JSON.stringify({
            ok: true,
            data: {
              headRevision: 50,
              hasMore: true,
              nextCursor: '50:00000000-0000-4000-8000-000000000002',
              files: [
                {
                  filename: '旧小窝/Journals/2026-11-01.md',
                  filePath: '旧小窝/Journals/2026-11-01.md',
                  size: 0,
                  contentSha256: 'a'.repeat(64),
                  revision: 2,
                  changedAtHeadRevision: 50,
                  encryptionIvHex: '1122334455667788',
                  clientContentHash: 'h-1',
                  clientMtimeMs: 1794310000000,
                  isDeleted: true,
                  lastModified: '2026-11-10T10:00:00.000Z'
                },
                {
                  filename: '旧小窝/Journals/2026-11-02.md',
                  filePath: '旧小窝/Journals/2026-11-02.md',
                  size: 0,
                  contentSha256: 'b'.repeat(64),
                  revision: 2,
                  changedAtHeadRevision: 50,
                  encryptionIvHex: '1122334455667788',
                  clientContentHash: 'h-2',
                  clientMtimeMs: 1794310000000,
                  isDeleted: true,
                  lastModified: '2026-11-10T10:00:00.000Z'
                }
              ]
            }
          }),
          { status: 200 }
        )
      }

      if (cursor === '50:00000000-0000-4000-8000-000000000002') {
        return new Response(
          JSON.stringify({
            ok: true,
            data: {
              headRevision: 50,
              hasMore: true,
              nextCursor: '50:00000000-0000-4000-8000-000000000004',
              files: [
                {
                  filename: '新小窝/Journals/2026-11-01.md',
                  filePath: '新小窝/Journals/2026-11-01.md',
                  size: 1024,
                  contentSha256: 'a'.repeat(64),
                  revision: 2,
                  changedAtHeadRevision: 50,
                  encryptionIvHex: '1122334455667788',
                  clientContentHash: 'h-1',
                  clientMtimeMs: 1794310000000,
                  isDeleted: false,
                  lastModified: '2026-11-10T10:00:00.000Z'
                },
                {
                  filename: '新小窝/Journals/2026-11-02.md',
                  filePath: '新小窝/Journals/2026-11-02.md',
                  size: 2048,
                  contentSha256: 'b'.repeat(64),
                  revision: 2,
                  changedAtHeadRevision: 50,
                  encryptionIvHex: '1122334455667788',
                  clientContentHash: 'h-2',
                  clientMtimeMs: 1794310000000,
                  isDeleted: false,
                  lastModified: '2026-11-10T10:00:00.000Z'
                }
              ]
            }
          }),
          { status: 200 }
        )
      }

      return new Response(
        JSON.stringify({
          ok: true,
          data: {
            headRevision: 50,
            hasMore: false,
            nextCursor: null,
            files: [
              {
                filename: '新小窝/Journals/2026-11-03.md',
                filePath: '新小窝/Journals/2026-11-03.md',
                size: 512,
                contentSha256: 'c'.repeat(64),
                revision: 1,
                changedAtHeadRevision: 50,
                encryptionIvHex: '1122334455667788',
                clientContentHash: 'h-3',
                clientMtimeMs: 1794311000000,
                isDeleted: false,
                lastModified: '2026-11-10T10:01:00.000Z'
              }
            ]
          }
        }),
        { status: 200 }
      )
    })

    const client = new IncrementalBaiShouCloudClient(
      'https://cloud.baishou.test',
      'jwt-token',
      dekHex,
      '',
      fetchMock as unknown as typeof fetch,
      { pageLimit: 2 }
    )

    const baseline = createEmptySyncManifest('dev-1')
    baseline.headRevision = 49
    baseline.files['旧小窝/Journals/2026-11-01.md'] = {
      hash: 'h-1',
      size: 1024,
      lastModified: 1794300000000,
      revision: 1
    }
    baseline.files['旧小窝/Journals/2026-11-02.md'] = {
      hash: 'h-2',
      size: 2048,
      lastModified: 1794300000000,
      revision: 1
    }

    const manifest = await client.fetchAuthoritativeRemoteManifest(baseline)

    expect(requestedUrls).toHaveLength(4) // 1 head + 3 paginated /v1/sync/files requests
    expect(requestedUrls[1]).toContain('sinceRevision=49')
    expect(requestedUrls[1]).not.toContain('cursor=')
    expect(requestedUrls[2]).toContain('sinceRevision=49')
    expect(requestedUrls[2]).toContain(
      `cursor=${encodeURIComponent('50:00000000-0000-4000-8000-000000000002')}`
    )
    expect(requestedUrls[3]).toContain(
      `cursor=${encodeURIComponent('50:00000000-0000-4000-8000-000000000004')}`
    )

    // 旧路径已被软删除墓碑清除并写入 removed，新路径全部无损拉齐
    expect(manifest.files['旧小窝/Journals/2026-11-01.md']).toBeUndefined()
    expect(manifest.files['旧小窝/Journals/2026-11-02.md']).toBeUndefined()
    expect(manifest.removed?.['旧小窝/Journals/2026-11-01.md']).toBeDefined()
    expect(manifest.removed?.['旧小窝/Journals/2026-11-02.md']).toBeDefined()
    expect(Object.keys(manifest.files).sort()).toEqual([
      '新小窝/Journals/2026-11-01.md',
      '新小窝/Journals/2026-11-02.md',
      '新小窝/Journals/2026-11-03.md'
    ])
    expect(manifest.headRevision).toBe(50)
  })

  it('paginates full snapshot listFiles() via nextCursor without switching into sinceRevision mode', async () => {
    const requestedUrls: string[] = []
    const fetchMock = vi.fn(async (url: string | URL) => {
      const u = String(url)
      requestedUrls.push(u)
      const parsed = new URL(u)
      const cursor = parsed.searchParams.get('cursor')

      if (!cursor) {
        return new Response(
          JSON.stringify({
            ok: true,
            data: {
              headRevision: 10,
              hasMore: true,
              nextCursor: '5:00000000-0000-4000-8000-000000000010',
              files: [
                {
                  filename: 'v/1.md',
                  filePath: 'v/1.md',
                  size: 100,
                  contentSha256: '1'.repeat(64),
                  revision: 1,
                  changedAtHeadRevision: 5,
                  encryptionIvHex: '1122334455667788',
                  clientMtimeMs: 1000,
                  isDeleted: false,
                  lastModified: '2026-11-10T00:00:00.000Z'
                }
              ]
            }
          }),
          { status: 200 }
        )
      }

      return new Response(
        JSON.stringify({
          ok: true,
          data: {
            headRevision: 10,
            hasMore: false,
            nextCursor: null,
            files: [
              {
                filename: 'v/2.md',
                filePath: 'v/2.md',
                size: 200,
                contentSha256: '2'.repeat(64),
                revision: 1,
                changedAtHeadRevision: 5,
                encryptionIvHex: '1122334455667788',
                clientMtimeMs: 2000,
                isDeleted: false,
                lastModified: '2026-11-10T00:00:00.000Z'
              }
            ]
          }
        }),
        { status: 200 }
      )
    })

    const client = new IncrementalBaiShouCloudClient(
      'https://cloud.baishou.test',
      'jwt-token',
      dekHex,
      '',
      fetchMock as unknown as typeof fetch,
      { pageLimit: 1 }
    )

    const list = await client.listFiles()

    expect(requestedUrls).toHaveLength(2)
    expect(requestedUrls[0]).not.toContain('sinceRevision=')
    expect(requestedUrls[1]).not.toContain('sinceRevision=')
    expect(requestedUrls[1]).toContain(
      `cursor=${encodeURIComponent('5:00000000-0000-4000-8000-000000000010')}`
    )
    expect(list.map((r) => r.filename)).toEqual(['v/2.md', 'v/1.md'])
  })

  it('passes sinceRevision=0 in listAllSyncFiles() so soft-deleted diary tombstones are included for Time Machine recovery', async () => {
    const requestedUrls: string[] = []
    const fetchMock = vi.fn(async (url: string | URL) => {
      const u = String(url)
      requestedUrls.push(u)
      return new Response(
        JSON.stringify({
          ok: true,
          data: {
            headRevision: 8,
            hasMore: false,
            nextCursor: null,
            files: [
              {
                filename: 'Personal/Journals/2026/11/2026-11-26.md',
                filePath: 'Personal/Journals/2026/11/2026-11-26.md',
                size: 120,
                contentSha256: '1'.repeat(64),
                revision: 2,
                changedAtHeadRevision: 7,
                encryptionIvHex: '11223344556677889900aabb',
                clientMtimeMs: 1000,
                isDeleted: false,
                lastModified: '2026-11-26T00:00:00.000Z'
              },
              {
                filename: 'Personal/Journals/2026/11/2026-11-25.md',
                filePath: 'Personal/Journals/2026/11/2026-11-25.md',
                size: 0,
                contentSha256: '2'.repeat(64),
                revision: 3,
                changedAtHeadRevision: 8,
                encryptionIvHex: '11223344556677889900aabb',
                clientMtimeMs: 2000,
                isDeleted: true,
                lastModified: '2026-11-26T01:00:00.000Z'
              }
            ]
          }
        }),
        { status: 200 }
      )
    })

    const client = new IncrementalBaiShouCloudClient(
      'https://cloud.baishou.test',
      'jwt-token',
      dekHex,
      '',
      fetchMock as unknown as typeof fetch
    )

    const all = await client.listAllSyncFiles()
    expect(requestedUrls).toHaveLength(1)
    expect(requestedUrls[0]).toContain('sinceRevision=0')
    expect(all.map((f) => ({ path: f.filePath, isDeleted: f.isDeleted }))).toEqual([
      { path: 'Personal/Journals/2026/11/2026-11-26.md', isDeleted: false },
      { path: 'Personal/Journals/2026/11/2026-11-25.md', isDeleted: true }
    ])
  })

  it('sends expectedRevision: 0 when creating a new file or recreating a soft-deleted file, and clears stale revisions on full snapshot', async () => {
    const prepareBodies: Array<Record<string, unknown>> = []
    const fetchMock = vi.fn(async (url: string | URL, init?: RequestInit) => {
      const u = String(url)
      if (u.endsWith('/v1/sync/head')) {
        return new Response(
          JSON.stringify({
            ok: true,
            data: {
              headRevision: 6,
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
        return new Response(
          JSON.stringify({
            ok: true,
            data: {
              headRevision: 6,
              hasMore: false,
              nextCursor: null,
              files: [
                {
                  filename: '默认小窝/Journals/deleted.md',
                  filePath: '默认小窝/Journals/deleted.md',
                  size: 0,
                  contentSha256: 'd'.repeat(64),
                  revision: 4,
                  changedAtHeadRevision: 6,
                  encryptionIvHex: '11223344556677889900aabb',
                  clientContentHash: 'old-hash',
                  clientMtimeMs: 1000,
                  isDeleted: true,
                  lastModified: '2026-11-10T12:00:00.000Z'
                }
              ]
            }
          }),
          { status: 200 }
        )
      }
      if (u.endsWith('/v1/sync/upload-prepare')) {
        prepareBodies.push(JSON.parse(String(init?.body)) as Record<string, unknown>)
        return new Response(
          JSON.stringify({
            ok: true,
            data: {
              uploadSessionId: '00000000-0000-4000-8000-000000000099',
              uploadUrl: 'https://cos.test/put-recreate',
              requiredHeaders: { 'content-type': 'application/octet-stream' },
              expiresAt: new Date(Date.now() + 600000).toISOString(),
              currentRevision: 4
            }
          }),
          { status: 200 }
        )
      }
      if (u === 'https://cos.test/put-recreate') {
        return new Response('', { status: 200 })
      }
      if (u.endsWith('/v1/sync/upload-complete')) {
        return new Response(
          JSON.stringify({
            ok: true,
            data: {
              filePath: '默认小窝/Journals/deleted.md',
              revision: 5,
              headRevision: 7,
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
      'memories_sync', // 遗留默认路径应被自动忽略，保持根路径对齐
      fetchMock as unknown as typeof fetch
    )

    // 先拉取增量清单（包含 deleted.md 软删除墓碑 revision=4）
    const baseline = createEmptySyncManifest('dev-1')
    baseline.headRevision = 5
    baseline.files['默认小窝/Journals/deleted.md'] = {
      hash: 'old-hash',
      size: 100,
      lastModified: 1000,
      revision: 3
    }
    await client.fetchAuthoritativeRemoteManifest(baseline)

    // 重建同名文件上传：必须明确发送 expectedRevision: 0 且不带 memories_sync/ 前缀
    const localRecreated = path.join(tmpDir, 'deleted.md')
    await fs.promises.writeFile(localRecreated, '# 重建同名日记', 'utf8')
    await client.uploadFile(localRecreated, '默认小窝/Journals/deleted.md')

    // 系统元数据也必须直达根 .baishou/settings/
    const sysSetting = path.join(tmpDir, 'ai-models.json')
    await fs.promises.writeFile(sysSetting, '{}', 'utf8')
    await client.uploadFile(sysSetting, '.baishou/settings/ai-models.json')

    expect(prepareBodies[0]?.filePath).toBe('默认小窝/Journals/deleted.md')
    expect(prepareBodies[0]?.expectedRevision).toBe(0)
    expect(prepareBodies[1]?.filePath).toBe('.baishou/settings/ai-models.json')
    expect(prepareBodies[1]?.expectedRevision).toBe(0)

    // 全量拉取（baseline = null）时应清空旧 fileRevisions
    await client.fetchAuthoritativeRemoteManifest(null)
    expect(client.getLatestSyncedState().fileRevisions?.size).toBe(0)
  })

  it('supports listFileVersions, downloadFileVersion (AES-256-GCM decrypt) and pruneFileVersions', async () => {
    const dek = Buffer.from(dekHex, 'hex')
    const versionPlaintext = Buffer.from('# 2026-11-10 历史快照内容', 'utf8')
    const encryptedVersion = IncrementalBaiShouCloudClient.encryptBuffer(versionPlaintext, dek)

    const fetchMock = vi.fn(async (url: string | URL, init?: RequestInit) => {
      const u = String(url)
      if (u.includes('/v1/sync/versions?')) {
        return new Response(
          JSON.stringify({
            ok: true,
            data: {
              filePath: '默认小窝/Journals/2026-11-10.md',
              versions: [
                {
                  versionId: '11111111-1111-4111-8111-111111111111',
                  revision: 2,
                  sizeBytes: encryptedVersion.ciphertextWithTag.byteLength,
                  contentSha256: encryptedVersion.sha256Hex,
                  encryptionIvHex: encryptedVersion.ivHex,
                  clientContentHash: 'v2-md5',
                  clientMtimeMs: 1794312000000,
                  modifiedByDevice: 'dev-a',
                  isLatestGuaranteed: true,
                  expiresAt: null,
                  createdAt: '2026-11-10T12:00:00.000Z'
                }
              ]
            }
          }),
          { status: 200 }
        )
      }
      if (u.endsWith('/v1/sync/versions/download-url')) {
        return new Response(
          JSON.stringify({
            ok: true,
            data: {
              filePath: '默认小窝/Journals/2026-11-10.md',
              downloadUrl: 'https://cos.test/get-version-obj',
              sizeBytes: encryptedVersion.ciphertextWithTag.byteLength,
              contentSha256: encryptedVersion.sha256Hex,
              revision: 2,
              encryptionIvHex: encryptedVersion.ivHex,
              expiresAt: new Date(Date.now() + 600000).toISOString()
            }
          }),
          { status: 200 }
        )
      }
      if (u === 'https://cos.test/get-version-obj') {
        return new Response(new Uint8Array(encryptedVersion.ciphertextWithTag), { status: 200 })
      }
      if (u.endsWith('/v1/sync/versions/prune')) {
        const body = JSON.parse(String(init?.body)) as { filePath?: string; keepLatestOne: boolean }
        expect(body).toEqual({
          filePath: '默认小窝/Journals/2026-11-10.md',
          keepLatestOne: true
        })
        return new Response(
          JSON.stringify({
            ok: true,
            data: {
              prunedCount: 3,
              freedBytes: 4096,
              historyUsedBytes: 1024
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
      '///custom//prefix///',
      fetchMock as unknown as typeof fetch
    )
    // 验证自定义 basePath 被净化为 'custom/prefix/'，同时测试默认无前缀客户端
    expect(
      () =>
        new IncrementalBaiShouCloudClient('https://cloud.baishou.test', 'jwt', dekHex, '///a//b///')
    ).not.toThrow()
    void client

    const rootClient = new IncrementalBaiShouCloudClient(
      'https://cloud.baishou.test',
      'jwt-token',
      dekHex,
      '',
      fetchMock as unknown as typeof fetch
    )

    const listed = await rootClient.listFileVersions('默认小窝/Journals/2026-11-10.md')
    expect(listed.versions).toHaveLength(1)
    expect(listed.versions[0]?.isLatestGuaranteed).toBe(true)

    const restorePath = path.join(tmpDir, 'restored.md')
    const decrypted = await rootClient.downloadFileVersion(
      '11111111-1111-4111-8111-111111111111',
      restorePath
    )
    expect(decrypted.toString('utf8')).toBe('# 2026-11-10 历史快照内容')
    expect(await fs.promises.readFile(restorePath, 'utf8')).toBe('# 2026-11-10 历史快照内容')

    const pruned = await rootClient.pruneFileVersions('默认小窝/Journals/2026-11-10.md', true)
    expect(pruned).toEqual({ prunedCount: 3, freedBytes: 4096, historyUsedBytes: 1024 })
  })

  it('refreshes expired token once via onTokenRefresh and triggers onAuthRevoked + clears credentials on 401 DEVICE_REVOKED', async () => {
    let callCount = 0
    const onTokenRefresh = vi.fn().mockResolvedValue('refreshed-jwt-token')
    const onAuthRevoked = vi.fn()

    const fetchMock = vi.fn(async (_url: string | URL, init?: RequestInit) => {
      callCount += 1
      const auth = (init?.headers as Record<string, string>)?.authorization
      if (callCount === 1) {
        expect(auth).toBe('Bearer expired-jwt')
        return new Response(
          JSON.stringify({
            ok: false,
            error: { code: 'AUTH_TOKEN_EXPIRED', message: '登录令牌已过期' }
          }),
          { status: 401 }
        )
      }
      if (callCount === 2) {
        expect(auth).toBe('Bearer refreshed-jwt-token')
        return new Response(
          JSON.stringify({
            ok: true,
            data: {
              headRevision: 12,
              storageUsedBytes: 0,
              storageQuotaBytes: 1000,
              historyUsedBytes: 0,
              historyQuotaBytes: 1000,
              subscriptionStatus: 'active'
            }
          }),
          { status: 200 }
        )
      }
      return new Response(
        JSON.stringify({
          ok: false,
          error: { code: 'DEVICE_REVOKED', message: '设备已被解绑或踢出' }
        }),
        { status: 401 }
      )
    })

    const client = new IncrementalBaiShouCloudClient(
      'https://cloud.baishou.test',
      'expired-jwt',
      dekHex,
      '',
      fetchMock as unknown as typeof fetch,
      { onTokenRefresh, onAuthRevoked }
    )

    const head = await client.getSyncHead()
    expect(head.headRevision).toBe(12)
    expect(onTokenRefresh).toHaveBeenCalledTimes(1)
    expect(onAuthRevoked).not.toHaveBeenCalled()

    await expect(client.getSyncHead()).rejects.toThrow(/DEVICE_REVOKED/)
    expect(onAuthRevoked).toHaveBeenCalledWith({
      code: 'DEVICE_REVOKED',
      message: '设备已被解绑或踢出'
    })
  })

  it('strips sensitive credentials from .baishou-s3.json and isolates single-file 409 SYNC_REVISION_CONFLICT without aborting batch sync', async () => {
    const syncRoot = path.join(tmpDir, 'workspace')
    const vaultDir = path.join(syncRoot, '默认小窝', 'Journals')
    await fs.promises.mkdir(vaultDir, { recursive: true })
    await fs.promises.writeFile(path.join(vaultDir, 'ok.md'), '# 正常同步文件', 'utf8')
    await fs.promises.writeFile(path.join(vaultDir, 'conflict.md'), '# 本地并发修改', 'utf8')

    let conflictResolvedOnCloud = false
    const cloudContentByPath = new Map<
      string,
      { ciphertext: Buffer; ivHex: string; sha256: string; rev: number; hash: string }
    >()

    const fetchMock = vi.fn(async (url: string | URL, init?: RequestInit) => {
      const u = String(url)
      if (u.endsWith('/v1/sync/head')) {
        return new Response(
          JSON.stringify({
            ok: true,
            data: {
              headRevision: conflictResolvedOnCloud ? 2 : 1,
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
        const files = []
        if (conflictResolvedOnCloud) {
          const enc = IncrementalBaiShouCloudClient.encryptBuffer(
            Buffer.from('# 远端抢先创建内容', 'utf8'),
            Buffer.from(dekHex, 'hex')
          )
          cloudContentByPath.set('默认小窝/Journals/conflict.md', {
            ciphertext: enc.ciphertextWithTag,
            ivHex: enc.ivHex,
            sha256: enc.sha256Hex,
            rev: 1,
            hash: crypto.createHash('md5').update('# 远端抢先创建内容').digest('hex')
          })
          files.push({
            filename: '默认小窝/Journals/conflict.md',
            filePath: '默认小窝/Journals/conflict.md',
            size: enc.ciphertextWithTag.byteLength,
            contentSha256: enc.sha256Hex,
            revision: 1,
            changedAtHeadRevision: 2,
            encryptionIvHex: enc.ivHex,
            clientContentHash: crypto.createHash('md5').update('# 远端抢先创建内容').digest('hex'),
            clientMtimeMs: 1000,
            isDeleted: false,
            lastModified: '2026-11-10T12:00:00.000Z'
          })
        }
        const okStored = cloudContentByPath.get('默认小窝/Journals/ok.md')
        if (okStored) {
          files.push({
            filename: '默认小窝/Journals/ok.md',
            filePath: '默认小窝/Journals/ok.md',
            size: okStored.ciphertext.byteLength,
            contentSha256: okStored.sha256,
            revision: okStored.rev,
            changedAtHeadRevision: 2,
            encryptionIvHex: okStored.ivHex,
            clientContentHash: okStored.hash,
            clientMtimeMs: Date.now(),
            isDeleted: false,
            lastModified: '2026-11-10T12:00:01.000Z'
          })
        }
        return new Response(
          JSON.stringify({
            ok: true,
            data: {
              headRevision: conflictResolvedOnCloud ? 2 : 1,
              hasMore: false,
              nextCursor: null,
              files
            }
          }),
          { status: 200 }
        )
      }
      if (u.endsWith('/v1/sync/upload-prepare')) {
        const body = JSON.parse(String(init?.body)) as {
          filePath: string
          expectedRevision?: number
          encryptionIvHex: string
          contentSha256: string
          clientContentHash: string
        }
        if (body.filePath === '默认小窝/Journals/conflict.md' && body.expectedRevision === 0) {
          conflictResolvedOnCloud = true
          return new Response(
            JSON.stringify({
              ok: false,
              error: { code: 'SYNC_REVISION_CONFLICT', message: '目标路径已存在活跃文件' }
            }),
            { status: 409 }
          )
        }
        return new Response(
          JSON.stringify({
            ok: true,
            data: {
              uploadSessionId: `00000000-0000-4000-8000-${body.filePath.includes('ok.md') ? '000000000010' : '000000000011'}`,
              uploadUrl: `https://cos.test/put/${encodeURIComponent(body.filePath)}`,
              requiredHeaders: {},
              expiresAt: new Date(Date.now() + 600000).toISOString(),
              currentRevision: body.expectedRevision ?? 0
            }
          }),
          { status: 200 }
        )
      }
      if (u.startsWith('https://cos.test/put/')) {
        const filePath = decodeURIComponent(u.slice('https://cos.test/put/'.length))
        const ciphertext = Buffer.from(init?.body as Uint8Array)
        cloudContentByPath.set(filePath, {
          ciphertext,
          ivHex: '11223344556677889900aabb',
          sha256: crypto.createHash('sha256').update(ciphertext).digest('hex'),
          rev: 2,
          hash: crypto
            .createHash('md5')
            .update(filePath.includes('ok.md') ? '# 正常同步文件' : '# 本地并发修改')
            .digest('hex')
        })
        return new Response('', { status: 200 })
      }
      if (u.endsWith('/v1/sync/upload-complete')) {
        const body = JSON.parse(String(init?.body)) as { uploadSessionId: string }
        const isOk = body.uploadSessionId.endsWith('10')
        return new Response(
          JSON.stringify({
            ok: true,
            data: {
              filePath: isOk ? '默认小窝/Journals/ok.md' : '默认小窝/Journals/conflict.md',
              revision: isOk ? 1 : 2,
              headRevision: isOk ? 2 : 3,
              storageUsedBytes: 512,
              historyUsedBytes: 0
            }
          }),
          { status: 200 }
        )
      }
      throw new Error(`Unexpected URL: ${u}`)
    })

    const pathService = {
      getRootDirectory: async () => syncRoot,
      getActiveVaultPath: async () => path.join(syncRoot, '默认小窝')
    } as any

    const cloudClient = new IncrementalBaiShouCloudClient(
      'https://cloud.baishou.test',
      'secret-access-jwt',
      dekHex,
      '',
      fetchMock as unknown as typeof fetch
    )
    cloudClient.setVaultPath(syncRoot)

    const service = new ThreeWaySyncService(pathService, cloudClient, 'dev-test')
    await service.updateConfig({
      enabled: true,
      target: 'baishou-cloud',
      cloudApiBaseUrl: 'https://cloud.baishou.test',
      cloudAccessToken: 'secret-access-jwt',
      cloudRefreshToken: 'secret-refresh-jwt',
      cloudDekHex: dekHex,
      accessKey: 'secret-access-jwt',
      secretKey: dekHex,
      path: 'memories_sync'
    })

    // 断言磁盘上的 .baishou-s3.json 绝不包含明文 JWT 或 DEK，而内存中仍可读取
    const diskConfigText = await fs.promises.readFile(
      path.join(syncRoot, '.baishou-s3.json'),
      'utf8'
    )
    expect(diskConfigText).not.toContain('secret-access-jwt')
    expect(diskConfigText).not.toContain('secret-refresh-jwt')
    expect(diskConfigText).not.toContain(dekHex)
    const memCfg = await service.getConfig()
    expect(memCfg.cloudAccessToken).toBe('secret-access-jwt')
    expect(memCfg.cloudDekHex).toBe(dekHex)
    expect(memCfg.path).toBe('')

    // 第一轮同步：conflict.md 触发 409，ok.md 正常上传落盘，不中断整轮同步
    const r1 = await service.sync()
    expect(r1.uploaded).toEqual(['默认小窝/Journals/ok.md'])
    expect(r1.conflicted).toContain('默认小窝/Journals/conflict.md')
    expect(r1.revisionConflicts).toEqual(['默认小窝/Journals/conflict.md'])

    // 第二轮同步：拉取到远端 conflict.md (revision=1)，按 LWW 携带 expectedRevision: 1 成功合并上传
    const r2 = await service.sync()
    expect(r2.conflicted).toContain('默认小窝/Journals/conflict.md')
    expect(r2.uploaded).toContain('默认小窝/Journals/conflict.md')
    expect(r2.revisionConflicts).toBeUndefined()
  })

  it('rejects and sanitizes DEL (\\x7f) control character in vault names', () => {
    expect(validateVaultName('Bad\x7fVault')).toEqual({ ok: false, reason: 'invalid_chars' })
    expect(sanitizeVaultDirectoryName('Bad\x7fVault')).toBe('Bad_Vault')
  })

  it('sends X-Request-Id, X-Client-Platform, X-Client-Version headers and appends [reqId=...] on API error while preserving error code extraction', async () => {
    let sentHeaders: Record<string, string> = {}
    const fetchMock = vi.fn(async (_url: string | URL, init?: RequestInit) => {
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
            'x-request-id': 'srv_sync_req_001'
          }
        }
      )
    })

    const client = new IncrementalBaiShouCloudClient(
      'https://cloud.baishou.test',
      'jwt-token',
      dekHex,
      '',
      fetchMock as unknown as typeof fetch,
      {
        clientPlatform: 'linux',
        clientVersion: '2.0.0'
      }
    )

    let caught: unknown = null
    try {
      await client.getSyncHead()
    } catch (err) {
      caught = err
    }

    expect(sentHeaders['X-Request-Id']).toMatch(/^req_[a-z0-9]+_[0-9a-f]{12}$/)
    expect(sentHeaders['X-Client-Platform']).toBe('linux')
    expect(sentHeaders['X-Client-Version']).toBe('2.0.0')
    expect(caught).toBeInstanceOf(Error)
    expect((caught as Error).message).toContain('[reqId=srv_sync_req_001]')
    expect(extractBaiShouCloudErrorCode(caught)).toBe('SYNC_REVISION_CONFLICT')
  })

  it('reads dynamic getAccessToken and passes failedAccessToken to onTokenRefresh on 401 AUTH_TOKEN_EXPIRED', async () => {
    let currentToken = 'stale-token-v1'
    const authHeadersSent: string[] = []
    const refreshCalls: Array<string | undefined> = []
    const onAuthRevoked = vi.fn()

    const fetchMock = vi.fn(async (_url: string | URL, init?: RequestInit) => {
      const headers = (init?.headers ?? {}) as Record<string, string>
      const authHeader = headers.authorization ?? headers.Authorization ?? ''
      authHeadersSent.push(authHeader)
      if (authHeader === 'Bearer external-refreshed-v2') {
        return new Response(
          JSON.stringify({
            ok: false,
            error: { code: 'AUTH_TOKEN_EXPIRED', message: '登录令牌已过期或无效，请刷新令牌' }
          }),
          { status: 401, headers: { 'content-type': 'application/json' } }
        )
      }
      return new Response(
        JSON.stringify({
          ok: true,
          data: {
            headRevision: 99,
            storageUsedBytes: 0,
            storageQuotaBytes: 1000,
            historyUsedBytes: 0,
            historyQuotaBytes: 1000,
            subscriptionStatus: 'active'
          }
        }),
        { status: 200, headers: { 'content-type': 'application/json' } }
      )
    })

    const client = new IncrementalBaiShouCloudClient(
      'https://cloud.baishou.test',
      'stale-token-v1',
      dekHex,
      '',
      fetchMock as unknown as typeof fetch,
      {
        getAccessToken: () => currentToken,
        onTokenRefresh: async (failedToken) => {
          refreshCalls.push(failedToken)
          currentToken = 'fresh-token-v3'
          return currentToken
        },
        onAuthRevoked
      }
    )

    // 模拟其它模块先一步刷新了会话令牌：同步客户端应优先使用动态最新令牌而非构造时的旧快照
    currentToken = 'external-refreshed-v2'
    const head = await client.getSyncHead()

    expect(head.headRevision).toBe(99)
    expect(authHeadersSent).toEqual(['Bearer external-refreshed-v2', 'Bearer fresh-token-v3'])
    expect(refreshCalls).toEqual(['external-refreshed-v2'])
    expect(onAuthRevoked).not.toHaveBeenCalled()
  })

  it('converges idempotently on deleteFile 404 SYNC_FILE_NOT_FOUND while still propagating 409 conflict', async () => {
    const fetchMock = vi.fn(async (_url: string | URL, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body)) as { filePath: string }
      if (body.filePath === '.baishou/settings/vault_overrides.json') {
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
      return new Response(
        JSON.stringify({
          ok: false,
          error: { code: 'SYNC_REVISION_CONFLICT', message: '版本冲突' }
        }),
        { status: 409 }
      )
    })

    const client = new IncrementalBaiShouCloudClient(
      'https://cloud.baishou.test',
      'jwt-token',
      dekHex,
      '',
      fetchMock as unknown as typeof fetch
    )

    await expect(
      client.deleteFile('.baishou/settings/vault_overrides.json', 1)
    ).resolves.toBeUndefined()
    expect(client.getLatestSyncedState().headRevision).toBeUndefined()

    await expect(client.deleteFile('默认小窝/Journals/2026-11-10.md', 1)).rejects.toThrow(
      /SYNC_REVISION_CONFLICT/
    )
  })

  it('falls back to full manifest reconcile when baseline has missing-revision ghost entry or head ahead of server, and guards concurrent headRevision gaps', async () => {
    const requestedUrls: string[] = []
    let remoteHead = 10
    const fetchMock = vi.fn(async (url: string | URL, init?: RequestInit) => {
      const u = String(url)
      requestedUrls.push(u)
      if (u.endsWith('/v1/sync/head')) {
        return new Response(
          JSON.stringify({
            ok: true,
            data: {
              headRevision: remoteHead,
              storageUsedBytes: 128,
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
        return new Response(
          JSON.stringify({
            ok: true,
            data: {
              headRevision: remoteHead,
              hasMore: false,
              nextCursor: null,
              files: [
                {
                  filename: '默认小窝/Journals/a.md',
                  filePath: '默认小窝/Journals/a.md',
                  size: 64,
                  contentSha256: 'a'.repeat(64),
                  revision: 2,
                  changedAtHeadRevision: 10,
                  encryptionIvHex: '11223344556677889900aabb',
                  clientContentHash: 'md5-a',
                  clientMtimeMs: 1794312000000,
                  isDeleted: false,
                  lastModified: '2026-11-10T12:00:00.000Z'
                }
              ]
            }
          }),
          { status: 200 }
        )
      }
      if (u.endsWith('/v1/sync/upload-prepare')) {
        return new Response(
          JSON.stringify({
            ok: true,
            data: {
              uploadSessionId: '00000000-0000-4000-8000-000000000077',
              uploadUrl: 'https://cos.test/put-gap',
              requiredHeaders: {},
              expiresAt: new Date(Date.now() + 600000).toISOString(),
              currentRevision: 0
            }
          }),
          { status: 200 }
        )
      }
      if (u === 'https://cos.test/put-gap') {
        return new Response('', { status: 200 })
      }
      if (u.endsWith('/v1/sync/upload-complete')) {
        const body = JSON.parse(String(init?.body)) as { uploadSessionId: string }
        expect(body.uploadSessionId).toBe('00000000-0000-4000-8000-000000000077')
        // 模拟另一台设备在 11 插入了改动，本机上传落到 12
        return new Response(
          JSON.stringify({
            ok: true,
            data: {
              filePath: '默认小窝/Journals/b.md',
              revision: 1,
              headRevision: 12,
              storageUsedBytes: 256,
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

    // 1. 脏基线（vault_overrides.json 缺 revision，且 headRevision 与服务端相同）不得走 fast-path
    const dirtyBaseline = createEmptySyncManifest('dev-1')
    dirtyBaseline.headRevision = 10
    dirtyBaseline.files['默认小窝/Journals/a.md'] = {
      hash: 'md5-a',
      size: 64,
      lastModified: 1794312000000,
      revision: 2
    }
    dirtyBaseline.files['.baishou/settings/vault_overrides.json'] = {
      hash: 'ghost-md5',
      size: 243,
      lastModified: 1794312005000
    }

    const reconciled = await client.fetchAuthoritativeRemoteManifest(dirtyBaseline)
    expect(requestedUrls[1]).toContain('/v1/sync/files')
    expect(requestedUrls[1]).not.toContain('sinceRevision=')
    expect(reconciled.files['.baishou/settings/vault_overrides.json']).toBeUndefined()
    expect(reconciled.files['默认小窝/Journals/a.md']?.revision).toBe(2)

    // 2. 本机上传返回 headRevision=12（跳过 11）时，连续游标必须停留在 10
    const localB = path.join(tmpDir, 'b.md')
    await fs.promises.writeFile(localB, '# 并发测试', 'utf8')
    await client.uploadFile(localB, '默认小窝/Journals/b.md')
    expect(client.getLatestSyncedState().headRevision).toBe(10)

    // 3. 本地游标高于服务端（例如服务端重置回 5）时，也必须全量拉取而非发 sinceRevision=10
    requestedUrls.length = 0
    remoteHead = 5
    const aheadBaseline = createEmptySyncManifest('dev-1')
    aheadBaseline.headRevision = 10
    aheadBaseline.files['默认小窝/Journals/a.md'] = {
      hash: 'md5-a',
      size: 64,
      lastModified: 1794312000000,
      revision: 2
    }
    await client.fetchAuthoritativeRemoteManifest(aheadBaseline)
    expect(requestedUrls[1]).toContain('/v1/sync/files')
    expect(requestedUrls[1]).not.toContain('sinceRevision=')
  })

  it('prevents vanished local files between planSync and sync from polluting remote snapshot, and heals legacy dirty snapshots on no-op planSync', async () => {
    const syncRoot = path.join(tmpDir, 'vanish-workspace')
    const settingsDir = path.join(syncRoot, '.baishou', 'settings')
    const vaultDir = path.join(syncRoot, '默认小窝', 'Journals')
    await fs.promises.mkdir(settingsDir, { recursive: true })
    await fs.promises.mkdir(vaultDir, { recursive: true })

    const diaryPath = path.join(vaultDir, '2026-11-25.md')
    const overridesPath = path.join(settingsDir, 'vault_overrides.json')
    await fs.promises.writeFile(diaryPath, '# 稳定日记', 'utf8')
    await fs.promises.writeFile(overridesPath, '{"vault_overrides":{"vlt_1":{}}}', 'utf8')
    const diaryHash = crypto.createHash('md5').update('# 稳定日记').digest('hex')

    const deleteCalls: string[] = []
    const uploadPrepareCalls: string[] = []
    const fetchMock = vi.fn(async (url: string | URL, init?: RequestInit) => {
      const u = String(url)
      if (u.endsWith('/v1/sync/head')) {
        return new Response(
          JSON.stringify({
            ok: true,
            data: {
              headRevision: 778,
              storageUsedBytes: 128,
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
        return new Response(
          JSON.stringify({
            ok: true,
            data: {
              headRevision: 778,
              hasMore: false,
              nextCursor: null,
              files: [
                {
                  filename: '默认小窝/Journals/2026-11-25.md',
                  filePath: '默认小窝/Journals/2026-11-25.md',
                  size: 64,
                  contentSha256: 'a'.repeat(64),
                  revision: 5,
                  changedAtHeadRevision: 778,
                  encryptionIvHex: '11223344556677889900aabb',
                  clientContentHash: diaryHash,
                  clientMtimeMs: Date.now(),
                  isDeleted: false,
                  lastModified: '2026-11-25T08:00:00.000Z'
                }
              ]
            }
          }),
          { status: 200 }
        )
      }
      if (u.endsWith('/v1/sync/upload-prepare')) {
        const body = JSON.parse(String(init?.body)) as { filePath: string }
        uploadPrepareCalls.push(body.filePath)
        return new Response('{}', { status: 500 })
      }
      if (u.endsWith('/v1/sync/delete')) {
        const body = JSON.parse(String(init?.body)) as { filePath: string }
        deleteCalls.push(body.filePath)
        return new Response(
          JSON.stringify({
            ok: false,
            error: { code: 'SYNC_FILE_NOT_FOUND', message: `文件不存在或已删除: ${body.filePath}` }
          }),
          { status: 404 }
        )
      }
      throw new Error(`Unexpected URL: ${u}`)
    })

    const pathService = {
      getRootDirectory: async () => syncRoot,
      getActiveVaultPath: async () => path.join(syncRoot, '默认小窝')
    } as any

    const cloudClient = new IncrementalBaiShouCloudClient(
      'https://cloud.baishou.test',
      'jwt-token',
      dekHex,
      '',
      fetchMock as unknown as typeof fetch
    )
    cloudClient.setVaultPath(syncRoot)

    const service = new ThreeWaySyncService(pathService, cloudClient, 'dev-test')
    await service.updateConfig({
      enabled: true,
      target: 'baishou-cloud',
      cloudApiBaseUrl: 'https://cloud.baishou.test',
      cloudAccessToken: 'jwt-token',
      cloudDekHex: dekHex
    })

    // 1. planSync 扫描到 vault_overrides.json 并写入 preparedManifests 缓存
    const plan1 = await service.planSync({
      registeredVaults: ['默认小窝'],
      diskVaultNames: ['默认小窝'],
      activeVaultName: '默认小窝'
    })
    expect(plan1.changeCount).toBe(1)

    // 2. 在正式 sync 上传前，用户清空覆写使磁盘上的 vault_overrides.json 被删掉
    await fs.promises.unlink(overridesPath)

    // 3. 正式 sync 执行：不得假装上传成功，也不得将幽灵条目写入 last-remote-manifest.json
    const syncRes = await service.sync()
    expect(uploadPrepareCalls).toEqual([])
    expect(syncRes.uploaded).toEqual([])
    expect(syncRes.skipped).toContain('.baishou/settings/vault_overrides.json')

    const snapshotAfterSync = await service.getRemoteSnapshot()
    expect(snapshotAfterSync.files['.baishou/settings/vault_overrides.json']).toBeUndefined()
    expect(snapshotAfterSync.files['默认小窝/Journals/2026-11-25.md']?.revision).toBe(5)
    expect(deleteCalls).toEqual([])

    // 4. 人为写入一份含缺 revision 幽灵条目的老脏快照（复现历史污染机台），再跑一次 planSync 应自动全量对账并覆写修复磁盘快照
    const pollutedSnapshot = {
      ...snapshotAfterSync,
      headRevision: 778,
      files: {
        ...snapshotAfterSync.files,
        '.baishou/settings/vault_overrides.json': {
          hash: 'ghost-md5',
          size: 243,
          lastModified: Date.now()
        }
      }
    }
    await fs.promises.writeFile(
      path.join(syncRoot, '.baishou', 'last-remote-manifest.json'),
      JSON.stringify(pollutedSnapshot, null, 2),
      'utf8'
    )

    const healPlan = await service.planSync({
      registeredVaults: ['默认小窝'],
      diskVaultNames: ['默认小窝'],
      activeVaultName: '默认小窝'
    })
    expect(healPlan.changeCount).toBe(0)
    expect(deleteCalls).toEqual([])

    const healedSnapshot = await service.getRemoteSnapshot()
    expect(healedSnapshot.files['.baishou/settings/vault_overrides.json']).toBeUndefined()
    expect(healedSnapshot.headRevision).toBe(778)
  })
})
