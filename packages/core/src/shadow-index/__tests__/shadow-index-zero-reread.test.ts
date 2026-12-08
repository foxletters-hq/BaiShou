import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import * as fs from 'node:fs/promises'
import * as os from 'node:os'
import * as path from 'node:path'
import { ShadowIndexConnectionManager, ShadowIndexRepository } from '@baishou/database'
import { parseDateStr } from '@baishou/shared'
import { DiaryService } from '../../diary/diary.service'
import { FileSyncServiceImpl } from '../../diary/file-sync.service'
import { VaultIndexServiceImpl } from '../../diary/vault-index.service'
import { createNodeFileSystem } from '../../fs/create-node-file-system'
import { md5Hex } from '../../fs/md5'
import { MonthlyJsonlStore } from '../../raw-data/stores/monthly-jsonl.store'
import { ShadowIndexSyncService } from '../shadow-index-sync.service'

describe('Zero-reread diary save & MonthlyJsonlStore hash reuse', () => {
  let tempDir: string

  beforeEach(async () => {
    tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'baishou-zero-reread-'))
  })

  afterEach(async () => {
    vi.restoreAllMocks()
    await fs.rm(tempDir, { recursive: true, force: true }).catch(() => undefined)
  })

  it('DiaryService.create indexes newly written journal without reading it back from disk', async () => {
    const journalsDir = path.join(tempDir, 'VaultA', 'Journals')
    await fs.mkdir(journalsDir, { recursive: true })

    const nodeFs = createNodeFileSystem()
    const readFileSpy = vi.spyOn(nodeFs, 'readFile')
    const pathService = {
      getJournalsBaseDirectory: vi.fn().mockResolvedValue(journalsDir)
    } as never
    const vaultService = {
      getActiveVault: vi.fn().mockReturnValue({ id: 'vlt_zero', name: 'VaultA' })
    } as never

    const shadowManager = new ShadowIndexConnectionManager()
    await shadowManager.connect(tempDir)
    try {
      const shadowRepo = new ShadowIndexRepository(shadowManager.getDb(), 'vlt_zero')
      const fileSync = new FileSyncServiceImpl(pathService, nodeFs)
      const shadowSync = new ShadowIndexSyncService(shadowRepo, pathService, vaultService, nodeFs)
      const vaultIndex = new VaultIndexServiceImpl()
      const diaryService = new DiaryService(shadowRepo, fileSync, shadowSync, vaultIndex)

      const created = await diaryService.create({
        date: parseDateStr('2026-02-15'),
        content: 'Synthetic test entry body with zero reread',
        tags: 'alpha,beta',
        isFavorite: true
      })

      expect(created.id).toBeDefined()
      // File did not exist prior to create(), and ShadowIndexSyncService reused the in-memory snapshot
      expect(readFileSpy).not.toHaveBeenCalled()

      const indexed = await shadowRepo.findByDate('2026-02-15')
      expect(indexed).not.toBeNull()
      expect(indexed?.rawContent).toContain('Synthetic test entry body with zero reread')
    } finally {
      await shadowManager.disconnect()
    }
  })

  it('MonthlyJsonlStore.refreshShardHashAfterExternalWrite reuses knownContentHash without reading shard', async () => {
    const shardRoot = path.join(tempDir, 'Memory')
    await fs.mkdir(shardRoot, { recursive: true })
    const shardFile = path.join(shardRoot, '2026-02.jsonl')
    const rawJsonl = `${JSON.stringify({ id: 'mem-1', updatedAt: 100 })}\n`
    await fs.writeFile(shardFile, rawJsonl, 'utf8')
    const expectedHash = md5Hex(rawJsonl)

    const nodeFs = createNodeFileSystem()
    const readFileSpy = vi.spyOn(nodeFs, 'readFile')
    const store = new MonthlyJsonlStore({ fs: nodeFs, rootDir: shardRoot })

    const hash = await store.refreshShardHashAfterExternalWrite('2026-02', expectedHash)
    expect(hash).toBe(expectedHash)

    // Only shards.manifest.json may be read; the .jsonl shard itself must NOT be read
    const readPaths = readFileSpy.mock.calls.map((c) => String(c[0]))
    expect(readPaths.some((p) => p.endsWith('2026-02.jsonl'))).toBe(false)

    readFileSpy.mockClear()
    const pending = await store.listPendingIndex()
    expect(pending).toHaveLength(1)
    expect(pending[0]?.contentHash).toBe(expectedHash)
    // listPendingIndex reads shards.manifest.json only once via _scanShardsAndManifest
    const manifestReads = readFileSpy.mock.calls.filter((c) =>
      String(c[0]).endsWith('shards.manifest.json')
    )
    expect(manifestReads).toHaveLength(1)
  })
})
