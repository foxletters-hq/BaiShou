import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import * as fs from 'node:fs/promises'
import * as path from 'node:path'
import * as os from 'node:os'
import { ShadowIndexConnectionManager } from '../../shadow-index.connection.manager'
import {
  ShadowIndexRepository,
  ShadowIndexUpsertOps,
  UpsertShadowIndexPayload
} from '../shadow-index.repository'

const generateDummyPayload = (dateIso: string, text: string): UpsertShadowIndexPayload => ({
  date: dateIso,
  createdAt: dateIso,
  updatedAt: dateIso,
  contentHash: `hash-${dateIso}`,
  isFavorite: false,
  hasMedia: false,
  rawContent: text,
  tags: '',
  filePath: `journals/${dateIso.split('T')[0]}.md`
})

describe('ShadowIndexRepository - Embed Detection & Write Lock Preemption', () => {
  let manager: ShadowIndexConnectionManager
  let repo: ShadowIndexRepository
  let tempDir: string
  const TEST_VAULT_NAME = 'test-vault'

  beforeEach(async () => {
    tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'baishou-shadowrepo-embed-'))
    manager = new ShadowIndexConnectionManager()
    await manager.connect(tempDir)
    repo = new ShadowIndexRepository(manager.getDb(), TEST_VAULT_NAME)
  })

  afterEach(async () => {
    await manager.disconnect()
    await fs
      .rm(tempDir, { recursive: true, force: true, maxRetries: 6, retryDelay: 50 })
      .catch(() => {})
  })

  it('listForEmbedDetection returns more than 10000 rows and does not expose file content_hash', async () => {
    const client = manager.getClient()
    const stmts = Array.from({ length: 10001 }, (_, i) => {
      const dateIso = `1990-01-01T00:00:${String(i % 60).padStart(2, '0')}.${String(i).padStart(5, '0')}Z`
      return {
        sql: `INSERT INTO journals_index
          (vault_id, file_path, date, created_at, updated_at, content_hash, is_favorite, has_media, raw_content)
          VALUES (?, ?, ?, ?, ?, ?, 0, 0, ?)`,
        args: [
          TEST_VAULT_NAME,
          `journals/${i}.md`,
          dateIso,
          dateIso,
          dateIso,
          `file-md5-${i}`,
          `body-${i}`
        ]
      }
    })
    await client.batch(stmts)

    const rows = await repo.listForEmbedDetection()
    expect(rows).toHaveLength(10001)
    expect(rows[0]).toEqual(
      expect.objectContaining({
        id: expect.any(Number),
        date: expect.any(String),
        updatedAt: expect.any(String),
        rawContent: expect.any(String)
      })
    )
    expect(rows[0]).not.toHaveProperty('contentHash')
    expect(rows.some((row) => row.rawContent.startsWith('body-'))).toBe(true)
  }, 20000)

  it('listForEmbedDetection excludes Archives summary files', async () => {
    await repo.upsert(generateDummyPayload('2026-09-01T00:00:00.000Z', 'real diary'))
    await repo.upsert({
      ...generateDummyPayload('2026-09-02T00:00:00.000Z', 'monthly archive'),
      filePath: 'journals/Archives/2026-09.md'
    })

    const rows = await repo.listForEmbedDetection()
    expect(rows).toHaveLength(1)
    expect(rows[0]?.rawContent).toBe('real diary')
  })

  it('persists embed_content_hash on upsert, omits raw_content when requested, and supports batch backfill', async () => {
    const id = await repo.upsert(generateDummyPayload('2026-10-01T00:00:00.000Z', 'fresh diary'))
    const slim = await repo.listForEmbedDetection({ omitRawContentWhenHashed: true })
    const freshRow = slim.find((r) => r.id === id)
    expect(freshRow?.embedContentHash).toMatch(/^[0-9a-f]{64}$/)
    expect(freshRow?.rawContent).toBe('')

    const client = manager.getClient()
    await client.execute({
      sql: `INSERT INTO journals_index
        (vault_id, file_path, date, created_at, updated_at, content_hash, is_favorite, has_media, raw_content)
        VALUES (?, ?, ?, ?, ?, ?, 0, 0, ?)`,
      args: [
        TEST_VAULT_NAME,
        'journals/2026-10-02.md',
        '2026-10-02T00:00:00.000Z',
        '2026-10-02T00:00:00.000Z',
        '2026-10-02T00:00:00.000Z',
        'legacy-md5',
        'legacy body'
      ]
    })

    const beforeBackfill = await repo.listForEmbedDetection({ omitRawContentWhenHashed: true })
    const legacyBefore = beforeBackfill.find((r) => r.date.startsWith('2026-10-02'))!
    expect(legacyBefore.embedContentHash).toBeNull()
    expect(legacyBefore.rawContent).toBe('legacy body')

    await repo.updateEmbedContentHashes([{ id: legacyBefore.id, embedContentHash: 'a'.repeat(64) }])

    const afterBackfill = await repo.listForEmbedDetection({ omitRawContentWhenHashed: true })
    const legacyAfter = afterBackfill.find((r) => r.id === legacyBefore.id)!
    expect(legacyAfter.embedContentHash).toBe('a'.repeat(64))
    expect(legacyAfter.rawContent).toBe('')
  })

  it('releases write lock between 200-row chunks of updateEmbedContentHashes so foreground upsert preempts and waitForIdle waits for all chunks', async () => {
    const payloads: UpsertShadowIndexPayload[] = Array.from({ length: 420 }, (_, i) => {
      const day = `2025-01-01T00:${String(Math.floor(i / 60)).padStart(2, '0')}:${String(i % 60).padStart(2, '0')}.000Z`
      return {
        ...generateDummyPayload(day, `entry-${i}`),
        filePath: `journals/batch-${i}.md`
      }
    })
    const ids = await repo.batchUpsert(payloads)
    expect(ids).toHaveLength(420)

    const db = manager.getDb()
    const origTransaction = db.transaction.bind(db)
    const events: string[] = []
    let chunkTxIndex = 0
    let releaseFirstChunk!: () => void
    const firstChunkStarted = new Promise<void>((resolve) => {
      releaseFirstChunk = resolve
    })

    const txHolder = db as unknown as {
      transaction: typeof origTransaction
    }
    txHolder.transaction = (async (fn: Parameters<typeof origTransaction>[0]) => {
      chunkTxIndex += 1
      const currentChunk = chunkTxIndex
      events.push(`chunk-${currentChunk}:start`)
      if (currentChunk === 1) {
        releaseFirstChunk()
        await new Promise((r) => setTimeout(r, 15))
      }
      const res = await origTransaction(fn)
      events.push(`chunk-${currentChunk}:end`)
      return res
    }) as typeof origTransaction

    try {
      const backfillPromise = repo.updateEmbedContentHashes(
        ids.map((id, i) => ({
          id,
          embedContentHash: `${String(i).padStart(4, '0')}${'f'.repeat(60)}`
        }))
      )

      await firstChunkStarted
      const fgPromise = repo
        .upsert({
          ...generateDummyPayload('2026-11-26T00:00:00.000Z', 'foreground urgent diary'),
          filePath: 'journals/urgent.md'
        })
        .then((rowId) => {
          events.push('fg-upsert:done')
          return rowId
        })

      let idleResolved = false
      const idlePromise = ShadowIndexUpsertOps.waitForIdle().then(() => {
        idleResolved = true
        events.push('idle:resolved')
      })

      await fgPromise
      expect(idleResolved).toBe(false)

      await Promise.all([backfillPromise, idlePromise])

      const chunk1End = events.indexOf('chunk-1:end')
      const fgDone = events.indexOf('fg-upsert:done')
      const chunk3End = events.indexOf('chunk-3:end')
      const idleIdx = events.indexOf('idle:resolved')
      expect(chunk1End).toBeGreaterThanOrEqual(0)
      expect(fgDone).toBeGreaterThan(chunk1End)
      expect(fgDone).toBeLessThan(chunk3End)
      expect(idleIdx).toBeGreaterThan(chunk3End)

      expect((await repo.findByDate('2026-11-26T00:00:00.000Z'))?.rawContent).toBe(
        'foreground urgent diary'
      )
    } finally {
      txHolder.transaction = origTransaction
    }
  })
})
