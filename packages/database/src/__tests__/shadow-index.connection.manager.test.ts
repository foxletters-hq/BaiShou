import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import * as fs from 'node:fs/promises'
import * as path from 'node:path'
import * as os from 'node:os'

import { ShadowIndexConnectionManager } from '../shadow-index.connection.manager'
import { SHADOW_INDEX_DB_FILENAME } from '../shadow-index-schema.shared'
import { ShadowIndexRepository } from '../repositories/shadow-index.repository'

import { sql } from 'drizzle-orm'
import { existsSync } from 'node:fs'

describe('ShadowIndexConnectionManager', () => {
  let manager: ShadowIndexConnectionManager
  let tempDir: string

  beforeEach(async () => {
    tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'baishou-shadow-test-'))
    manager = new ShadowIndexConnectionManager()
  })

  afterEach(async () => {
    if (manager.isConnected()) {
      manager.disconnect()
    }
    try {
      await fs.rm(tempDir, { recursive: true, force: true })
    } catch (e) {
      // ignore
    }
    vi.clearAllMocks()
  })

  it('should initialize successfully in global shadow directory', async () => {
    await manager.connect(tempDir)
    expect(manager.isConnected()).toBe(true)
    expect(existsSync(path.join(tempDir, SHADOW_INDEX_DB_FILENAME))).toBe(true)

    const db = manager.getDb()
    await db.run(sql`PRAGMA journal_mode`)
    expect(db).toBeDefined()
  })

  it('should throw an error when getDb is called before connection', () => {
    expect(() => manager.getDb()).toThrowError(
      '[ShadowDB] 影子索引数据库尚未连接，请先调用 connect()'
    )
  })

  it('should ensure journals_fts and journals_index tables are initialized with vault_id', async () => {
    await manager.connect(tempDir)
    const db = manager.getDb()

    const tablesResult = await db.all(
      sql`SELECT name FROM sqlite_master WHERE type='table' AND name IN ('journals_index', 'journals_fts')`
    )

    const tableNames = tablesResult.map((row) => (row as any).name)
    expect(tableNames).toContain('journals_index')
    expect(tableNames).toContain('journals_fts')

    const columnsResult = await db.all(sql`PRAGMA table_info(journals_index)`)
    const columnNames = columnsResult.map((row) => (row as any).name)
    expect(columnNames).toContain('vault_id')
  })

  it('should migrate legacy schema without vault_id by rebuilding tables', async () => {
    const dbFile = path.join(tempDir, SHADOW_INDEX_DB_FILENAME)
    await fs.mkdir(tempDir, { recursive: true })

    const { createClient } = await import('@libsql/client')
    const legacy = createClient({ url: `file:${dbFile}` })
    await legacy.execute(`
      CREATE TABLE journals_index (
        id INTEGER PRIMARY KEY AUTOINCREMENT NOT NULL,
        file_path TEXT NOT NULL,
        date TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        content_hash TEXT NOT NULL
      )
    `)
    await legacy.execute('PRAGMA user_version = 1')
    legacy.close()

    await manager.connect(tempDir)
    expect(manager.isConnected()).toBe(true)

    const db = manager.getDb()
    const columnsResult = await db.all(sql`PRAGMA table_info(journals_index)`)
    const columnNames = columnsResult.map((row) => (row as any).name)
    expect(columnNames).toContain('vault_id')

    const versionResult = await db.all(sql`PRAGMA user_version`)
    expect((versionResult[0] as any).user_version).toBe(5)
  })

  it('should in-place migrate vault_name to vault_id without dropping rows', async () => {
    const dbFile = path.join(tempDir, SHADOW_INDEX_DB_FILENAME)
    await fs.mkdir(tempDir, { recursive: true })

    const { createClient } = await import('@libsql/client')
    const { deriveLegacyVaultId } = await import('@baishou/shared')
    const legacy = createClient({ url: `file:${dbFile}` })
    await legacy.execute(`
      CREATE TABLE journals_index (
        id INTEGER PRIMARY KEY AUTOINCREMENT NOT NULL,
        vault_name TEXT NOT NULL,
        file_path TEXT NOT NULL,
        date TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        content_hash TEXT NOT NULL
      )
    `)
    await legacy.execute(`
      INSERT INTO journals_index (vault_name, file_path, date, created_at, updated_at, content_hash)
      VALUES ('Personal', 'a.md', '2026-01-01', '2026-01-01', '2026-01-01', 'h')
    `)
    await legacy.execute('PRAGMA user_version = 3')
    legacy.close()

    await manager.connect(tempDir)
    const db = manager.getDb()
    const columnsResult = await db.all(sql`PRAGMA table_info(journals_index)`)
    const columnNames = columnsResult.map((row) => (row as any).name)
    expect(columnNames).toContain('vault_id')
    expect(columnNames).not.toContain('vault_name')

    const rows = await db.all(sql`SELECT vault_id, file_path FROM journals_index`)
    expect(rows).toHaveLength(1)
    expect((rows[0] as any).vault_id).toBe(deriveLegacyVaultId('Personal'))
    expect((rows[0] as any).file_path).toBe('a.md')

    const versionResult = await db.all(sql`PRAGMA user_version`)
    expect((versionResult[0] as any).user_version).toBe(5)
  })

  it('should in-place migrate schema v4 to v5 adding nullable title column and supporting FTS title search', async () => {
    const dbFile = path.join(tempDir, SHADOW_INDEX_DB_FILENAME)
    await fs.mkdir(tempDir, { recursive: true })

    const { createClient } = await import('@libsql/client')
    const { ShadowIndexRepository } = await import('../repositories/shadow-index.repository')
    const legacy = createClient({ url: `file:${dbFile}` })
    await legacy.execute(`
      CREATE TABLE journals_index (
        id INTEGER PRIMARY KEY AUTOINCREMENT NOT NULL,
        vault_id TEXT NOT NULL,
        file_path TEXT NOT NULL,
        date TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        content_hash TEXT NOT NULL,
        file_mtime_ms INTEGER,
        file_size INTEGER,
        weather TEXT,
        mood TEXT,
        location TEXT,
        location_detail TEXT,
        is_favorite INTEGER NOT NULL DEFAULT 0,
        has_media INTEGER NOT NULL DEFAULT 0,
        raw_content TEXT,
        embed_content_hash TEXT,
        tags TEXT,
        tag_colors TEXT
      )
    `)
    await legacy.execute(`
      INSERT INTO journals_index (vault_id, file_path, date, created_at, updated_at, content_hash, raw_content, tags)
      VALUES ('vlt_test', 'Journals/2026/05/2026-05-01.md', '2026-05-01', '2026-05-01', '2026-05-01', 'h1', '旧日记正文', '')
    `)
    await legacy.execute('PRAGMA user_version = 4')
    legacy.close()

    await manager.connect(tempDir)
    const db = manager.getDb()
    const columnsResult = await db.all(sql`PRAGMA table_info(journals_index)`)
    const columnNames = columnsResult.map((row) => (row as any).name)
    expect(columnNames).toContain('title')

    const existingRows = await db.all(sql`SELECT file_path, title FROM journals_index`)
    expect(existingRows).toHaveLength(1)
    expect((existingRows[0] as any).file_path).toBe('Journals/2026/05/2026-05-01.md')
    expect((existingRows[0] as any).title).toBeNull()

    const repo = new ShadowIndexRepository(db, 'vlt_test')
    await repo.upsert({
      filePath: 'Journals/2026/05/2026-05-02.md',
      date: '2026-05-02',
      createdAt: '2026-05-02T10:00:00.000Z',
      updatedAt: '2026-05-02T10:00:00.000Z',
      contentHash: 'h2',
      title: '雨夜海边散步',
      isFavorite: false,
      hasMedia: false,
      rawContent: '今晚出去走了一会儿，风很舒服。',
      tags: ''
    })

    const hits = await repo.searchFTS('海边散步', 10)
    expect(hits).toHaveLength(1)
    expect(hits[0]?.indexRow?.title).toBe('雨夜海边散步')

    const versionResult = await db.all(sql`PRAGMA user_version`)
    expect((versionResult[0] as any).user_version).toBe(5)
  })

  it('should be able to recover from a corrupted database file', async () => {
    const dbFile = path.join(tempDir, SHADOW_INDEX_DB_FILENAME)
    await fs.mkdir(tempDir, { recursive: true })
    await fs.writeFile(dbFile, 'THIS_IS_NOT_A_SQLITE_FILE_TOTALLY_CORRUPT')

    await expect(manager.connect(tempDir)).resolves.not.toThrow()
    expect(manager.isConnected()).toBe(true)

    const db = manager.getDb()
    const tablesResult = await db.all(
      sql`SELECT name FROM sqlite_master WHERE type='table' AND name='journals_index'`
    )
    expect(tablesResult.length).toBeGreaterThan(0)
  })

  it('should reuse connection when connect is called again with same global dir', async () => {
    await manager.connect(tempDir)
    const firstDb = manager.getDb()
    await manager.connect(tempDir)
    expect(manager.getDb()).toBe(firstDb)
  })

  it('should disconnect successfully without errors', async () => {
    await manager.connect(tempDir)
    expect(manager.isConnected()).toBe(true)

    manager.disconnect()
    expect(manager.isConnected()).toBe(false)
  })

  it('should clear all records across all vaults via deleteAllRecords before archive restore', async () => {
    await manager.connect(tempDir)
    const db = manager.getDb()
    const oldPhoneRepo = new ShadowIndexRepository(db, 'vlt_old_phone')
    const restoredRepo = new ShadowIndexRepository(db, 'vlt_restored')

    await oldPhoneRepo.upsert({
      filePath: 'Journals/2026/01/2026-01-01.md',
      date: '2026-01-01T00:00:00.000Z',
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-01T00:00:00.000Z',
      contentHash: 'h1',
      isFavorite: false,
      hasMedia: false,
      rawContent: 'old phone diary',
      tags: ''
    })
    await restoredRepo.upsert({
      filePath: 'Journals/2026/01/2026-01-02.md',
      date: '2026-01-02T00:00:00.000Z',
      createdAt: '2026-01-02T00:00:00.000Z',
      updatedAt: '2026-01-02T00:00:00.000Z',
      contentHash: 'h2',
      isFavorite: false,
      hasMedia: false,
      rawContent: 'restored diary',
      tags: ''
    })

    const cleaner = new ShadowIndexRepository(db, '__all__')
    await cleaner.deleteAllRecords()

    expect(await oldPhoneRepo.count()).toBe(0)
    expect(await restoredRepo.count()).toBe(0)
  })
})
