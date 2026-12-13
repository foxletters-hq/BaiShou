import { describe, expect, it, vi, beforeEach } from 'vitest'
import type { IFileSystem } from '@baishou/core-mobile'
import {
  createEmptySyncManifest,
  threeWayMerge,
  type S3SyncConfig,
  type SyncManifest
} from '@baishou/shared'

vi.mock('../mobile-app-paths', () => ({
  getAppCacheDirectory: () => '/cache/',
  getAppDocumentDirectory: () => '/docs/'
}))

vi.mock('../mobile-baishou-cloud-session.store', () => ({
  mobileBaiShouCloudSessionStore: {
    ensureLoaded: async () => {},
    peekCached: () => ({ apiBaseUrl: 'https://cloud.example.com', accessToken: 'tok-demo' }),
    getDeviceId: () => 'dev-mobile-resume',
    getEncryptionKeyBytes: () => new Uint8Array(32).fill(5),
    createApiClient: () => {
      throw new Error('not used')
    }
  }
}))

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
    setTransferProgressCallback = mockClientActions.setTransferProgressCallback
    setTransferActivityCallback = mockClientActions.setTransferActivityCallback
    getLatestSyncedState = mockClientActions.getLatestSyncedState
    setVaultPath() {}
    setAbortSignal() {}
    seedRemoteStateFromManifest() {}
  }
}))

import { createCheckpointRuntime } from '../mobile-incremental-engine-checkpoint.helpers'
import { applyDecisionToManifest } from '../mobile-incremental-engine-manifest.ops'
import { markMobileMonthlyJsonlPending } from '../mobile-incremental-engine-jsonl.helpers'
import { runSyncThreeWay } from '../mobile-incremental-engine-sync.ops'
import {
  readIncrementalSyncSession,
  writeIncrementalSyncSession,
  type IncrementalSyncSessionMode,
  type IncrementalSyncSessionCountScope
} from '../mobile-incremental-sync-session.util'
import type { MobileIncrementalEngineWorker } from '../mobile-incremental-engine.worker'

function createInMemoryFs(initial: Record<string, string> = {}): {
  fs: IFileSystem
  files: Map<string, { content: string; mtimeMs: number }>
} {
  const files = new Map<string, { content: string; mtimeMs: number }>()
  let clock = 10_000
  for (const [k, v] of Object.entries(initial)) {
    files.set(k, { content: v, mtimeMs: ++clock })
  }

  const norm = (p: string) => p.replace(/\\/g, '/').replace(/\/+$/, '')

  const fs: IFileSystem = {
    async exists(p: string) {
      const target = norm(p)
      if (files.has(target)) return true
      const prefix = `${target}/`
      for (const key of files.keys()) {
        if (key.startsWith(prefix)) return true
      }
      return false
    },
    async mkdir() {},
    async readFile(p: string, encoding?: string) {
      const hit = files.get(norm(p))
      if (!hit) throw Object.assign(new Error(`ENOENT: ${p}`), { code: 'ENOENT' })
      if (encoding === 'base64') {
        return Buffer.from(hit.content, 'utf8').toString('base64')
      }
      return hit.content
    },
    async writeFile(p: string, data: string) {
      files.set(norm(p), { content: data, mtimeMs: ++clock })
    },
    async appendFile(p: string, data: string) {
      const key = norm(p)
      const prev = files.get(key)?.content ?? ''
      files.set(key, { content: prev + data, mtimeMs: ++clock })
    },
    async copyFile(src: string, dest: string) {
      const hit = files.get(norm(src))
      if (!hit) throw Object.assign(new Error(`ENOENT: ${src}`), { code: 'ENOENT' })
      files.set(norm(dest), { content: hit.content, mtimeMs: ++clock })
    },
    async unlink(p: string) {
      files.delete(norm(p))
    },
    async readdir(dir: string) {
      const prefix = `${norm(dir)}/`
      const children = new Set<string>()
      for (const key of files.keys()) {
        if (!key.startsWith(prefix)) continue
        const rest = key.slice(prefix.length)
        const seg = rest.split('/')[0]
        if (seg) children.add(seg)
      }
      return [...children]
    },
    async stat(p: string) {
      const target = norm(p)
      const hit = files.get(target)
      if (hit) {
        return {
          isFile: true,
          isDirectory: false,
          size: Buffer.byteLength(hit.content, 'utf8'),
          mtimeMs: hit.mtimeMs
        }
      }
      const prefix = `${target}/`
      for (const key of files.keys()) {
        if (key.startsWith(prefix)) {
          return { isFile: false, isDirectory: true, size: 0, mtimeMs: clock }
        }
      }
      throw Object.assign(new Error(`ENOENT: ${p}`), { code: 'ENOENT' })
    },
    async rename(from: string, to: string) {
      const hit = files.get(norm(from))
      if (hit) {
        files.set(norm(to), hit)
        files.delete(norm(from))
      }
    },
    async rm(p: string) {
      const target = norm(p)
      files.delete(target)
      const prefix = `${target}/`
      for (const key of [...files.keys()]) {
        if (key.startsWith(prefix)) files.delete(key)
      }
    }
  }

  return { fs, files }
}

describe('mobile incremental resume baseline & shard manifest concurrency', () => {
  const cloudConfig: S3SyncConfig = {
    enabled: true,
    target: 'baishou-cloud',
    endpoint: '',
    region: '',
    bucket: '',
    path: '',
    accessKey: '',
    secretKey: '',
    cloudApiBaseUrl: 'https://cloud.example.com',
    fileConcurrency: 1
  }

  beforeEach(() => {
    vi.clearAllMocks()
    mockClientActions.cloudFileRevisions.clear()
  })

  it('does not pollute ancestor snapshot or advance headRevision with unexecuted Graph shards when interrupted mid-sync', async () => {
    const syncRoot = '/sync-root'
    const metaDir = '/sync-root/.baishou'
    const { fs, files } = createInMemoryFs({
      '/sync-root/vault_registry.json': JSON.stringify([{ id: 'v1', name: 'DemoVault' }]),
      '/sync-root/DemoVault/Journals/skip-1.md': 'same',
      '/sync-root/DemoVault/Graph/nodes/2025-02.jsonl': '{"id":"old","updatedAt":1}\n'
    })

    const localManifest: SyncManifest = {
      ...createEmptySyncManifest('dev-mobile-resume'),
      files: {
        'vault_registry.json': { hash: 'h-reg', size: 42, lastModified: 100, revision: 1 },
        'DemoVault/Journals/skip-1.md': { hash: 'h-skip', size: 4, lastModified: 100, revision: 2 },
        'DemoVault/Graph/nodes/2025-02.jsonl': {
          hash: 'h-graph-old',
          size: 27,
          lastModified: 100,
          revision: 3
        }
      }
    }

    const ancestorSnapshot: SyncManifest = {
      ...createEmptySyncManifest('dev-remote'),
      headRevision: 10,
      files: {
        'vault_registry.json': { hash: 'h-reg', size: 42, lastModified: 100, revision: 1 },
        'DemoVault/Journals/skip-1.md': { hash: 'h-skip', size: 4, lastModified: 100, revision: 2 },
        'DemoVault/Graph/nodes/2025-02.jsonl': {
          hash: 'h-graph-old',
          size: 27,
          lastModified: 100,
          revision: 3
        }
      }
    }

    // 远端有 1 个小文件下载 + 2 个体积更大的图谱文件下载（第 2 个大文件下载时模拟断网中断）
    const remoteManifest: SyncManifest = {
      ...createEmptySyncManifest('dev-remote'),
      headRevision: 25,
      files: {
        'vault_registry.json': { hash: 'h-reg', size: 42, lastModified: 100, revision: 1 },
        'DemoVault/Journals/skip-1.md': { hash: 'h-skip', size: 4, lastModified: 100, revision: 2 },
        'DemoVault/Journals/small-new.md': {
          hash: 'h-small-new',
          size: 20,
          lastModified: 200,
          revision: 21
        },
        'DemoVault/Graph/nodes/2025-02.jsonl': {
          hash: 'h-graph-v1',
          size: 5_000,
          lastModified: 300,
          revision: 24
        },
        'DemoVault/Graph/extract-state/2026-11.jsonl': {
          hash: 'h-extract-v1',
          size: 8_000,
          lastModified: 300,
          revision: 25
        }
      }
    }

    let persistedLocal: SyncManifest = localManifest
    let persistedSnapshot: SyncManifest = ancestorSnapshot
    const queue = {
      async run<T>(fn: () => Promise<T>): Promise<T> {
        return fn()
      }
    }

    let activeRemoteManifest: SyncManifest = remoteManifest
    const buildFakeWorker = (shouldFailOnGraph: boolean) => {
      const checkpoint = createCheckpointRuntime({
        saveLocalManifest: async (m) => {
          persistedLocal = m
        },
        saveRemoteSnapshot: async (m) => {
          persistedSnapshot = m
        },
        flushRemoteManifestCheckpoint: async () => {},
        touchSyncSession: async (state) => {
          await writeIncrementalSyncSession(fs, state.metaDir, {
            startedAt: state.startedAt ?? 1000,
            updatedAt: 2000,
            total: state.total,
            completed: state.completed,
            lastFile: state.lastFile,
            mode: state.mode as IncrementalSyncSessionMode,
            scope: state.scope as IncrementalSyncSessionCountScope
          })
        }
      })

      const worker = {
        host: {
          deviceId: 'dev-mobile-resume',
          fileSystem: fs,
          manifestCommitQueue: queue,
          pendingSyncLocalManifest: null,
          planManifestCache: null,
          invalidateExternalSyncMounts: () => {},
          takePendingSyncLocalManifest: () => null,
          takePendingSyncRemoteManifest: () => null,
          setLastConflicts: () => {}
        },
        syncRoot: async () => syncRoot,
        syncMetaDir: async () => metaDir,
        emptyManifest: () => createEmptySyncManifest('dev-mobile-resume'),
        buildLocalManifest: async () => persistedLocal,
        getRemoteManifest: async () => activeRemoteManifest,
        getSyncStorageHistoryState: async () => 'match',
        loadRemoteSnapshot: async () => persistedSnapshot,
        readLocalManifestFile: async () => persistedLocal,
        loadLocalVaultIdToNameMap: async () => ({ v1: 'DemoVault' }),
        loadLastRemoteVaultsSnapshot: async () => ({ vaults: { v1: 'DemoVault' } }),
        saveLastRemoteVaultsSnapshot: async () => {},
        resolveSyncFullPath: async (root: string, rel: string) => `${root}/${rel}`,
        backupLocalFile: async () => {
          // 即使备份目录偶发报错也不应阻断下载覆盖
          throw new Error('simulated transient backup failure')
        },
        downloadSyncFile: async (_client: unknown, relPath: string, fullPath: string) => {
          if (shouldFailOnGraph && relPath.includes('/Graph/')) {
            throw new Error('network interrupted on large graph shard')
          }
          await fs.writeFile(fullPath, `downloaded:${relPath}\n`)
          mockClientActions.cloudFileRevisions.set(
            relPath,
            remoteManifest.files[relPath]?.revision ?? 1
          )
          return true
        },
        bindTransferProgress: () => () => undefined,
        trackInFlightTransfer: () => {},
        emitFileTransferStart: () => {},
        createCheckpointRuntime: () => checkpoint,
        applyDecisionToManifest: (
          m: SyncManifest,
          d: Parameters<typeof applyDecisionToManifest>[2],
          root: string,
          rev?: number,
          opts?: { rehashDiskFile?: boolean }
        ) => applyDecisionToManifest(worker as never, m, d, root, rev, opts),
        saveLocalManifest: async (m: SyncManifest) => {
          persistedLocal = m
        },
        saveRemoteSnapshot: async (m: SyncManifest) => {
          persistedSnapshot = m
        },
        touchSyncSession: async (
          dir: string,
          mode: IncrementalSyncSessionMode,
          total: number,
          completed: number,
          lastFile?: string,
          startedAt?: number,
          scope: IncrementalSyncSessionCountScope = 'changes'
        ) => {
          await writeIncrementalSyncSession(fs, dir, {
            startedAt: startedAt ?? 1000,
            updatedAt: 2000,
            total,
            completed,
            lastFile,
            mode,
            scope
          })
        }
      } as unknown as MobileIncrementalEngineWorker

      return worker
    }

    mockClientActions.getLatestSyncedState.mockReturnValue({
      headRevision: 25,
      fileRevisions: {
        'DemoVault/Journals/small-new.md': 21,
        'DemoVault/Graph/nodes/2025-02.jsonl': 24,
        'DemoVault/Graph/extract-state/2026-11.jsonl': 25
      }
    })

    // 第一轮：small-new.md 下载完成，遇到 Graph 分片时断网抛错中断
    await expect(runSyncThreeWay(buildFakeWorker(true), cloudConfig)).rejects.toThrow(
      'network interrupted on large graph shard'
    )

    // 关键断言 1：sync-session.json 仅统计真实变更项（total=3 而非含 skip 的 5）
    const interrupted = await readIncrementalSyncSession(fs, metaDir)
    expect(interrupted?.scope).toBe('changes')
    expect(interrupted?.total).toBe(3)

    // 关键断言 2：中途快照 headRevision 仍保持旧基线 10（未提前升为 25），且未下载的 Graph 分片绝未污染 ancestor
    expect(persistedSnapshot.headRevision).toBe(10)
    expect(persistedSnapshot.files['DemoVault/Journals/small-new.md']).toBeDefined()
    expect(persistedSnapshot.files['DemoVault/Graph/nodes/2025-02.jsonl']?.hash).toBe('h-graph-old')
    expect(persistedSnapshot.files['DemoVault/Graph/extract-state/2026-11.jsonl']).toBeUndefined()

    // 关键断言 3：即使对端在中断期间把 2025-02.jsonl 再次更新为 v2，重跑 threeWayMerge 依然是干净的 download，绝不变成假冲突！
    const remoteV2: SyncManifest = {
      ...remoteManifest,
      headRevision: 26,
      files: {
        ...remoteManifest.files,
        'DemoVault/Journals/small-new.md': {
          ...persistedLocal.files['DemoVault/Journals/small-new.md']!,
          revision: 21
        },
        'DemoVault/Graph/nodes/2025-02.jsonl': {
          hash: 'h-graph-v2',
          size: 5_200,
          lastModified: 400,
          revision: 26
        }
      }
    }
    const nextDecisions = threeWayMerge(persistedLocal, remoteV2, persistedSnapshot)
    expect(nextDecisions.find((d) => d.filePath === 'DemoVault/Journals/small-new.md')?.type).toBe(
      'skip'
    )
    expect(
      nextDecisions.find((d) => d.filePath === 'DemoVault/Graph/nodes/2025-02.jsonl')?.type
    ).toBe('download')
    expect(
      nextDecisions.find((d) => d.filePath === 'DemoVault/Graph/extract-state/2026-11.jsonl')?.type
    ).toBe('download')

    // 第二轮：网络恢复完成续传（且即便 backupLocalFile 抛错也不阻断），sync-session.json 彻底清除
    activeRemoteManifest = remoteV2
    const resumedOutcome = await runSyncThreeWay(buildFakeWorker(false), cloudConfig)
    expect(resumedOutcome.downloaded).toBe(2)
    expect(await readIncrementalSyncSession(fs, metaDir)).toBeNull()
    expect(files.has('/sync-root/DemoVault/Graph/nodes/2025-02.jsonl')).toBe(true)
    expect(files.has('/sync-root/DemoVault/Graph/extract-state/2026-11.jsonl')).toBe(true)
  })

  it('serializes concurrent markMobileMonthlyJsonlPending writes to the same Graph/nodes shards.manifest.json', async () => {
    const months = ['2025-02', '2025-07', '2025-08', '2026-10', '2026-11']
    const initial: Record<string, string> = {}
    for (const m of months) {
      initial[`/sync-root/DemoVault/Graph/nodes/${m}.jsonl`] = `{"id":"n-${m}","updatedAt":1}\n`
    }
    const { fs } = createInMemoryFs(initial)
    const worker = {
      host: {
        fileSystem: fs,
        getRawDataSourceManager: () => null
      }
    } as unknown as MobileIncrementalEngineWorker

    await Promise.all(
      months.map((m, idx) =>
        markMobileMonthlyJsonlPending(
          worker,
          `DemoVault/Graph/nodes/${m}.jsonl`,
          `/sync-root/DemoVault/Graph/nodes/${m}.jsonl`,
          `hash-${idx}`
        )
      )
    )

    const rawManifest = await fs.readFile('/sync-root/DemoVault/Graph/nodes/shards.manifest.json')
    const parsed = JSON.parse(rawManifest) as { shards: Record<string, { contentHash: string }> }
    expect(Object.keys(parsed.shards).sort()).toEqual(months.map((m) => `${m}.jsonl`).sort())
    months.forEach((m, idx) => {
      expect(parsed.shards[`${m}.jsonl`]?.contentHash).toBe(`hash-${idx}`)
    })
  })
})
