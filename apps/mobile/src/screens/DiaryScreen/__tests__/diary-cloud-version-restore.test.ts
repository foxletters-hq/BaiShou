import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('@baishou/ui/native', () => ({
  guessImageMimeType: () => 'image/jpeg',
  isLikelyEditorBundleLeak: () => false
}))
vi.mock('expo-sharing', () => ({
  isAvailableAsync: vi.fn(async () => false),
  shareAsync: vi.fn(async () => {})
}))
vi.mock('../../../cache/mobile-cache-coordinator', () => ({
  emitSyncMutation: vi.fn()
}))
vi.mock('../../../services/mobile-diary-attachment.service', () => ({
  getDiaryInsertMarkdown: vi.fn(() => ''),
  pickDiaryImagesFromLibrary: vi.fn(async () => null),
  uploadDiaryAttachments: vi.fn(async () => []),
  uploadPastedDiaryImages: vi.fn(async () => [])
}))
vi.mock('../../../services/diary-cm-attachment-url.service', () => ({
  resolveDiaryAttachmentUrlForWebView: vi.fn(async () => null)
}))
vi.mock('../../../utils/mobile-diary-attachment-resolver', () => ({
  clearDiaryAttachmentAbsPathCache: vi.fn()
}))
vi.mock('@react-native-async-storage/async-storage', () => ({
  default: {
    getItem: vi.fn(async () => null),
    setItem: vi.fn(async () => {}),
    removeItem: vi.fn(async () => {})
  }
}))

import type { IFileSystem, IStoragePathService } from '@baishou/core-mobile'
import {
  buildCloudHeadVersionId,
  computeDiaryMarkdownHashVariants,
  encryptPayloadWithDekHex
} from '@baishou/shared'
import { mobileBaiShouCloudSessionStore } from '../../../services/mobile-baishou-cloud-session.store'
import { restoreMobileCloudFileVersionToLocal } from '../../../services/mobile-baishou-cloud-versions.service'
import {
  CURRENT_SAVED_STATE_SNAPSHOT_ID,
  captureMobileDiarySnapshot,
  listMobileDiarySnapshots
} from '../diary-local-history.util'
import {
  buildMobileMergedDiaryHistoryTimeline,
  previewMobileHistoryVersionItem
} from '../diary-history-timeline.util'
import { previewCloudSnapshotReadOnly } from '../diary-cloud-history-preview.util'
import { promptMobileDiaryLeaveDecision } from '../useDiaryEditorAttachments'

const TEST_DEK_HEX = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef'

function createMemoryFs(): IFileSystem & { files: Map<string, string> } {
  const files = new Map<string, string>()
  const dirs = new Set<string>(['/sandbox'])

  return {
    files,
    async exists(path: string) {
      return files.has(path) || dirs.has(path)
    },
    async mkdir(path: string) {
      dirs.add(path)
    },
    async readFile(path: string) {
      const val = files.get(path)
      if (val === undefined) throw new Error(`ENOENT: ${path}`)
      return val
    },
    async writeFile(path: string, data: string) {
      files.set(path, data)
    },
    async readdir(dir: string) {
      const prefix = `${dir.replace(/\/+$/, '')}/`
      const out: string[] = []
      for (const k of files.keys()) {
        if (k.startsWith(prefix)) {
          const rest = k.slice(prefix.length)
          if (!rest.includes('/')) out.push(rest)
        }
      }
      return out
    },
    async stat(path: string) {
      if (files.has(path)) {
        const val = files.get(path)!
        return { isFile: true, isDirectory: false, size: val.length, mtimeMs: Date.now() }
      }
      if (dirs.has(path)) {
        return { isFile: false, isDirectory: true, size: 0, mtimeMs: Date.now() }
      }
      throw new Error(`ENOENT: ${path}`)
    },
    async unlink(path: string) {
      files.delete(path)
    },
    async rm(path: string) {
      files.delete(path)
      dirs.delete(path)
    },
    async copyFile(src: string, dest: string) {
      const val = files.get(src)
      if (val === undefined) throw new Error(`ENOENT: ${src}`)
      files.set(dest, val)
    },
    async rename(oldPath: string, newPath: string) {
      const val = files.get(oldPath)
      if (val !== undefined) {
        files.set(newPath, val)
        files.delete(oldPath)
      }
    }
  } as IFileSystem & { files: Map<string, string> }
}

function createPathServiceMock(syncRoot: string, baseDir: string): IStoragePathService {
  return {
    getRootDirectory: async () => syncRoot,
    getGlobalRegistryDirectory: async () => baseDir,
    getLocalActiveVaultId: async () => 'Personal',
    getActiveVaultNameForContext: async () => 'Personal'
  } as unknown as IStoragePathService
}

describe('P0 cloud version rollback & local/cloud timeline parity', () => {
  const originalFetch = globalThis.fetch

  beforeEach(() => {
    const mockSession = {
      apiBaseUrl: 'https://cloud.example.test',
      accessToken: 'test-access-token',
      refreshToken: 'test-refresh-token',
      dekHex: TEST_DEK_HEX,
      userEmail: 'tester@example.test'
    }
    vi.spyOn(mobileBaiShouCloudSessionStore, 'ensureLoaded').mockResolvedValue(mockSession as never)
    vi.spyOn(mobileBaiShouCloudSessionStore, 'peekCached').mockReturnValue(mockSession as never)
  })

  afterEach(() => {
    globalThis.fetch = originalFetch
    vi.restoreAllMocks()
  })

  it('skips refreshCheckpointForPaths and captures before-restore snapshot when rolling back non-head cloud version', async () => {
    const fs = createMemoryFs()
    const syncRoot = '/sandbox/BaiShou_Root'
    const baseDir = '/sandbox/.baishou_global'
    const relPath = 'Personal/Journals/2026/05/2026-05-10.md'
    const localJournalPath = `${syncRoot}/${relPath}`

    await fs.writeFile(
      localJournalPath,
      ['---', 'date: 2026-05-10', '---', '', '#日常', '回退前的当前最新正文内容'].join('\n')
    )

    const restoredMarkdown = [
      '---',
      'date: 2026-05-10',
      '---',
      '',
      '#日常',
      '来自历史版本 r2 的旧版正文内容'
    ].join('\n')
    const plainBytes = new TextEncoder().encode(restoredMarkdown)
    const encrypted = await encryptPayloadWithDekHex(plainBytes, TEST_DEK_HEX)

    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url.endsWith('/v1/sync/versions/download-url')) {
        return new Response(
          JSON.stringify({
            ok: true,
            data: {
              filePath: relPath,
              downloadUrl: 'https://storage.example.test/blob-r2',
              sizeBytes: encrypted.ciphertextWithTag.byteLength,
              contentSha256: encrypted.sha256Hex,
              revision: 2,
              encryptionIvHex: encrypted.ivHex
            }
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        )
      }
      if (url === 'https://storage.example.test/blob-r2') {
        return new Response(encrypted.ciphertextWithTag as unknown as BodyInit, { status: 200 })
      }
      throw new Error(`Unexpected fetch URL: ${url}`)
    }) as typeof fetch

    const refreshCheckpointForPaths = vi.fn(async () => {})
    await restoreMobileCloudFileVersionToLocal({
      relPath,
      versionId: 'ver_hist_r2',
      pathService: createPathServiceMock(syncRoot, baseDir),
      fileSystem: fs,
      incrementalSyncService: { refreshCheckpointForPaths } as never
    })

    expect(refreshCheckpointForPaths).not.toHaveBeenCalled()
    expect(await fs.readFile(localJournalPath)).toBe(restoredMarkdown)

    const snapshots = await listMobileDiarySnapshots({
      fileSystem: fs,
      baseDir,
      vaultKey: 'Personal',
      dateStr: '2026-05-10',
      syncRoot,
      journalFilePath: localJournalPath
    })
    const beforeRestore = snapshots.find((s) => s.reason === 'before-restore')
    expect(beforeRestore).toBeDefined()
  })

  it('calls refreshCheckpointForPaths when restoring cloud-head version', async () => {
    const fs = createMemoryFs()
    const syncRoot = '/sandbox/BaiShou_Root'
    const baseDir = '/sandbox/.baishou_global'
    const relPath = 'Personal/Journals/2026/05/2026-05-11.md'

    const headMarkdown = ['---', 'date: 2026-05-11', '---', '', '云端最新 head 内容'].join('\n')
    const encrypted = await encryptPayloadWithDekHex(
      new TextEncoder().encode(headMarkdown),
      TEST_DEK_HEX
    )

    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url.endsWith('/v1/sync/download-url')) {
        return new Response(
          JSON.stringify({
            ok: true,
            data: {
              filePath: relPath,
              downloadUrl: 'https://storage.example.test/blob-head',
              sizeBytes: encrypted.ciphertextWithTag.byteLength,
              contentSha256: encrypted.sha256Hex,
              revision: 5,
              encryptionIvHex: encrypted.ivHex
            }
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        )
      }
      return new Response(encrypted.ciphertextWithTag as unknown as BodyInit, { status: 200 })
    }) as typeof fetch

    const refreshCheckpointForPaths = vi.fn(async () => {})
    await restoreMobileCloudFileVersionToLocal({
      relPath,
      versionId: buildCloudHeadVersionId(relPath, 5),
      pathService: createPathServiceMock(syncRoot, baseDir),
      fileSystem: fs,
      incrementalSyncService: { refreshCheckpointForPaths } as never
    })

    expect(refreshCheckpointForPaths).toHaveBeenCalledTimes(1)
    expect(refreshCheckpointForPaths).toHaveBeenCalledWith([relPath])
  })

  it('deduplicates delayed cloud sync (>5s) via snapshot plainHashes and supports savedDiary DB fallback', async () => {
    const fs = createMemoryFs()
    const baseDir = '/sandbox/.baishou_global'
    const vaultKey = 'Personal'
    const dateStr = '2026-05-12'
    const relPath = 'Personal/Journals/2026/05/2026-05-12.md'
    const diskMarkdown = [
      '---',
      'date: 2026-05-12',
      '---',
      '',
      '#随笔',
      '延迟两分钟同步的正文'
    ].join('\n')
    const journalPath = `/sandbox/BaiShou_Root/${relPath}`
    await fs.writeFile(journalPath, diskMarkdown)

    await captureMobileDiarySnapshot({
      fileSystem: fs,
      baseDir,
      vaultKey,
      dateStr,
      content: '延迟两分钟同步的正文',
      tags: ['随笔'],
      reason: 'save',
      journalFilePath: journalPath,
      createdAt: new Date('2026-05-12T10:00:00.000Z')
    })

    const localItems = await listMobileDiarySnapshots({
      fileSystem: fs,
      baseDir,
      vaultKey,
      dateStr,
      journalFilePath: journalPath
    })
    expect(localItems).toHaveLength(1)
    expect(localItems[0]!.plainHashes?.length).toBeGreaterThan(0)

    const cloudHash = computeDiaryMarkdownHashVariants(diskMarkdown)[0]!
    const merged = buildMobileMergedDiaryHistoryTimeline({
      localItems,
      relPath,
      cloudVersions: [
        {
          versionId: buildCloudHeadVersionId(relPath, 3),
          revision: 3,
          sizeBytes: diskMarkdown.length,
          contentSha256: 'cipher-sha',
          encryptionIvHex: '00112233445566778899aabb',
          clientContentHash: cloudHash,
          // Delayed by +120s (> 5_000ms fallback window)
          clientMtimeMs: Date.parse('2026-05-12T10:02:00.000Z'),
          createdAt: '2026-05-12T10:02:00.000Z',
          modifiedByDevice: 'Pixel-Test',
          isLatestGuaranteed: true,
          expiresAt: null
        }
      ]
    })

    expect(merged).toHaveLength(1)
    expect(merged[0]!.sources).toEqual(['local', 'cloud'])

    // Verify DB fallback when disk file does not exist yet
    const dbFallbackItems = await listMobileDiarySnapshots({
      fileSystem: fs,
      baseDir,
      vaultKey,
      dateStr: '2026-05-13',
      savedDiary: {
        content: '仅存在于数据库的已存日记正文',
        tags: ['备份'],
        updatedAt: '2026-05-13T09:30:00.000Z'
      }
    })
    expect(dbFallbackItems).toHaveLength(1)
    expect(dbFallbackItems[0]!.id).toBe(CURRENT_SAVED_STATE_SNAPSHOT_ID)

    const fallbackPreview = await previewMobileHistoryVersionItem({
      version: {
        id: CURRENT_SAVED_STATE_SNAPSHOT_ID,
        source: 'local',
        sources: ['local'],
        localVersionId: CURRENT_SAVED_STATE_SNAPSHOT_ID,
        createdAt: dbFallbackItems[0]!.createdAt,
        sizeBytes: dbFallbackItems[0]!.sizeBytes,
        isLatest: true
      },
      dateKey: '2026-05-13',
      fileSystem: fs,
      baseDir,
      vaultKey,
      syncRoot: null,
      savedDiary: {
        content: '仅存在于数据库的已存日记正文',
        tags: ['备份'],
        updatedAt: '2026-05-13T09:30:00.000Z'
      }
    })
    expect(fallbackPreview?.editorContent).toContain('仅存在于数据库的已存日记正文')
  })

  it('sends X-Request-Id, X-Client-Platform, X-Client-Version on mobile cloud snapshot preview and reports reqId on error', async () => {
    let seenHeaders: Record<string, string> = {}
    globalThis.fetch = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      seenHeaders = { ...(init?.headers as Record<string, string>) }
      return new Response(JSON.stringify({ ok: false }), {
        status: 503,
        headers: { 'x-request-id': 'srv_preview_503' }
      })
    }) as typeof fetch

    await expect(
      previewCloudSnapshotReadOnly({
        relPath: 'Personal/Journals/2026/05/2026-05-10.md',
        versionId: 'ver_hist_r9',
        dateKey: '2026-05-10'
      })
    ).rejects.toThrow(/\[reqId=srv_preview_503\]/)

    expect(seenHeaders['X-Request-Id']).toMatch(/^req_[a-z0-9]+_[0-9a-f]{12}$/)
    expect(seenHeaders['X-Client-Platform']).toBeTruthy()
    expect(seenHeaders['X-Client-Version']).toBeTruthy()
  })
})

describe('promptMobileDiaryLeaveDecision 3-state exit guard', () => {
  const tStub = ((_k: string, fallback?: string) => fallback ?? _k) as never

  it('maps choose results to save-and-leave, discard-and-leave, and stay', async () => {
    const chooseMock = vi
      .fn()
      .mockResolvedValueOnce('save')
      .mockResolvedValueOnce('discard')
      .mockResolvedValueOnce(null)
    const confirmMock = vi.fn()

    expect(
      await promptMobileDiaryLeaveDecision({ choose: chooseMock, confirm: confirmMock }, tStub)
    ).toBe('save-and-leave')
    expect(
      await promptMobileDiaryLeaveDecision({ choose: chooseMock, confirm: confirmMock }, tStub)
    ).toBe('discard-and-leave')
    expect(
      await promptMobileDiaryLeaveDecision({ choose: chooseMock, confirm: confirmMock }, tStub)
    ).toBe('stay')
    expect(confirmMock).not.toHaveBeenCalled()
  })
})
