import * as fs from 'fs'
import * as os from 'os'
import * as path from 'path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { SYNC_MANIFEST_FILENAME, SyncOversizedFilesError } from '@baishou/shared'
import { IncrementalBaiShouCloudClient } from '../incremental-baishou-cloud.client'
import { ThreeWaySyncService } from '../three-way-sync.service'
import type { IStoragePathService } from '../../vault/storage-path.types'

describe('ThreeWaySyncService oversized single-file isolation (403 FILE_TOO_LARGE_FOR_PLAN)', () => {
  const dekHex = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef'
  let syncRoot: string

  beforeEach(() => {
    syncRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'baishou-oversized-sync-'))
  })

  afterEach(() => {
    fs.rmSync(syncRoot, { recursive: true, force: true })
  })

  it('attaches relPath/sizeBytes/maxSingleFileSizeBytes on 403 FILE_TOO_LARGE_FOR_PLAN and completes syncing all normal files', async () => {
    const journalsDir = path.join(syncRoot, 'Personal', 'Journals', '2026', '12')
    const sessionsDir = path.join(syncRoot, 'Personal', 'Sessions')
    const metaDir = path.join(syncRoot, '.baishou')
    fs.mkdirSync(journalsDir, { recursive: true })
    fs.mkdirSync(sessionsDir, { recursive: true })
    fs.mkdirSync(metaDir, { recursive: true })

    fs.writeFileSync(
      path.join(syncRoot, 'vault_registry.json'),
      JSON.stringify([{ id: 'vlt_personal', name: 'Personal' }]),
      'utf8'
    )
    fs.writeFileSync(path.join(journalsDir, '2026-12-01.md'), '# Day 1', 'utf8')
    fs.writeFileSync(path.join(journalsDir, '2026-12-02.md'), '# Day 2', 'utf8')
    fs.writeFileSync(
      path.join(sessionsDir, '01f929d0-demo.json'),
      JSON.stringify({ id: '01f929d0-demo', messages: ['oversized-placeholder'] }),
      'utf8'
    )
    fs.writeFileSync(
      path.join(syncRoot, '.baishou-s3.json'),
      JSON.stringify({
        enabled: true,
        target: 'baishou-cloud',
        endpoint: '',
        region: '',
        bucket: '',
        path: '',
        accessKey: '',
        secretKey: '',
        cloudApiBaseUrl: 'https://cloud.example.com',
        cloudUserId: 'usr-demo-1',
        fileConcurrency: 2
      }),
      'utf8'
    )

    const uploadedRemotePaths: string[] = []
    let revSeq = 0
    const reportedOversizedBytes = Math.round(107.2 * 1024 * 1024)
    const maxSingleBytes = 100 * 1024 * 1024

    const fetchMock = vi.fn(async (url: string | URL, init?: RequestInit) => {
      const u = String(url)
      if (u.endsWith('/v1/sync/head')) {
        return new Response(
          JSON.stringify({
            ok: true,
            data: {
              headRevision: revSeq,
              storageUsedBytes: 0,
              storageQuotaBytes: 2 * 1024 * 1024 * 1024,
              historyUsedBytes: 0,
              historyQuotaBytes: 2 * 1024 * 1024 * 1024,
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
            data: { headRevision: revSeq, files: [], hasMore: false, nextCursor: null }
          }),
          { status: 200 }
        )
      }
      if (u.endsWith('/v1/sync/upload-prepare')) {
        const body = JSON.parse(String(init?.body)) as { filePath: string }
        if (body.filePath === 'Personal/Sessions/01f929d0-demo.json') {
          return new Response(
            JSON.stringify({
              ok: false,
              error: {
                code: 'FILE_TOO_LARGE_FOR_PLAN',
                message: '单文件体积超出当前套餐上限',
                details: {
                  sizeBytes: reportedOversizedBytes,
                  maxSingleFileSizeBytes: maxSingleBytes
                }
              }
            }),
            { status: 403 }
          )
        }
        uploadedRemotePaths.push(body.filePath)
        return new Response(
          JSON.stringify({
            ok: true,
            data: {
              uploadSessionId: `sess-${body.filePath}`,
              uploadUrl: `https://cos.example.com/${encodeURIComponent(body.filePath)}`,
              requiredHeaders: { 'content-type': 'application/octet-stream' },
              expiresAt: new Date(Date.now() + 60_000).toISOString(),
              currentRevision: 0
            }
          }),
          { status: 200 }
        )
      }
      if (u.startsWith('https://cos.example.com/')) {
        return new Response('', { status: 200 })
      }
      if (u.endsWith('/v1/sync/upload-complete')) {
        const body = JSON.parse(String(init?.body)) as { uploadSessionId: string }
        const filePath = body.uploadSessionId.replace(/^sess-/, '')
        revSeq += 1
        return new Response(
          JSON.stringify({
            ok: true,
            data: {
              filePath,
              revision: 1,
              headRevision: revSeq,
              storageUsedBytes: 128,
              historyUsedBytes: 0
            }
          }),
          { status: 200 }
        )
      }
      return new Response('{}', { status: 404 })
    })

    const client = new IncrementalBaiShouCloudClient(
      'https://cloud.example.com',
      'jwt-demo',
      dekHex,
      '',
      fetchMock as unknown as typeof fetch
    )
    client.setVaultPath(syncRoot)

    // 1. 直接验证 client.uploadFile 的错误透传字段
    let directErr: unknown
    try {
      await client.uploadFile(
        path.join(sessionsDir, '01f929d0-demo.json'),
        'Personal/Sessions/01f929d0-demo.json'
      )
    } catch (err) {
      directErr = err
    }
    expect(directErr).toMatchObject({
      code: 'FILE_TOO_LARGE_FOR_PLAN',
      relPath: 'Personal/Sessions/01f929d0-demo.json',
      sizeBytes: reportedOversizedBytes,
      maxSingleFileSizeBytes: maxSingleBytes
    })

    // 2. 验证完整 ThreeWaySyncService.sync：其余正常文件全部上传并写入基线，超限文件保留未同步且抛明确摘要错误
    const pathService = {
      getRootDirectory: vi.fn().mockResolvedValue(syncRoot),
      getActiveVaultPath: vi.fn().mockResolvedValue(path.join(syncRoot, 'Personal'))
    } as unknown as IStoragePathService
    const syncService = new ThreeWaySyncService(pathService, client, 'desktop-dev-1')

    let syncError: unknown
    try {
      await syncService.sync(undefined, { highDivergenceConfirmed: true })
    } catch (err) {
      syncError = err
    }

    expect(syncError).toBeInstanceOf(SyncOversizedFilesError)
    const oversizedErr = syncError as SyncOversizedFilesError
    expect(oversizedErr.code).toBe('FILE_TOO_LARGE_FOR_PLAN')
    expect(oversizedErr.message).toContain(
      'Personal/Sessions/01f929d0-demo.json (107.2 MB / 上限 100 MB)'
    )
    expect(uploadedRemotePaths).toContain('Personal/Journals/2026/12/2026-12-01.md')
    expect(uploadedRemotePaths).toContain('Personal/Journals/2026/12/2026-12-02.md')

    const savedManifest = JSON.parse(
      fs.readFileSync(path.join(metaDir, SYNC_MANIFEST_FILENAME), 'utf8')
    ) as { files: Record<string, unknown> }
    expect(savedManifest.files['Personal/Journals/2026/12/2026-12-01.md']).toBeDefined()
    expect(savedManifest.files['Personal/Journals/2026/12/2026-12-02.md']).toBeDefined()
    expect(savedManifest.files['Personal/Sessions/01f929d0-demo.json']).toBeUndefined()
  })
})
