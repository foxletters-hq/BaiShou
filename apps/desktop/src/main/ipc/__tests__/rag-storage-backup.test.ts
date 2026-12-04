import { beforeEach, describe, expect, it, vi } from 'vitest'
import { SAFETY_BACKUP_TABLE } from '../rag-storage.util'

const { mockDb, mockResolveActiveVaultId } = vi.hoisted(() => ({
  mockDb: {
    all: vi.fn(),
    run: vi.fn(),
    delete: vi.fn(),
    select: vi.fn()
  },
  mockResolveActiveVaultId: vi.fn().mockReturnValue('vlt_active_demo')
}))

vi.mock('../../db', () => ({
  getAppDb: () => mockDb
}))

vi.mock('../vault.ipc', () => ({
  resolveActiveVaultId: () => mockResolveActiveVaultId()
}))

import { backupBeforeClear, exportEmbeddings, restoreFromSafetyBackup } from '../rag-storage-backup'
import { loadMetadataByEmbeddingIds } from '../rag-query-entries.util'

function extractSqlText(query: unknown): string {
  if (typeof query === 'string') return query
  if (query && typeof query === 'object') {
    const chunks = (query as { queryChunks?: unknown[] }).queryChunks
    if (Array.isArray(chunks)) {
      return chunks.map((c) => extractSqlText(c)).join('')
    }
    if ('value' in query) {
      const val = (query as { value: unknown }).value
      return Array.isArray(val) ? val.join('') : String(val ?? '')
    }
  }
  return String(query ?? '')
}

describe('rag-storage-backup vault_id preservation (P0-3)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockResolveActiveVaultId.mockReturnValue('vlt_active_demo')
  })

  it('includes vault_id in backupBeforeClear CREATE TABLE SELECT', async () => {
    mockDb.all.mockResolvedValueOnce([{ c: 3 }])
    mockDb.run.mockResolvedValueOnce(undefined)

    const count = await backupBeforeClear()
    expect(count).toBe(3)
    expect(mockDb.run).toHaveBeenCalledTimes(1)
    const createSql = extractSqlText(mockDb.run.mock.calls[0]?.[0])
    expect(createSql).toContain('CREATE TABLE IF NOT EXISTS')
    expect(createSql).toContain('vault_id')
  })

  it('restores vault_id when safety backup table has vault_id column', async () => {
    const tableName = `${SAFETY_BACKUP_TABLE}_2026-11-29T00-00-00-000Z`
    mockDb.all
      .mockResolvedValueOnce([{ name: tableName }]) // sqlite_master check
      .mockResolvedValueOnce([{ name: 'embedding_id' }, { name: 'vault_id' }]) // PRAGMA table_info
      .mockResolvedValueOnce([{ c: 4 }]) // final count
    mockDb.delete.mockResolvedValueOnce(undefined)
    mockDb.run.mockResolvedValue(undefined)

    const restored = await restoreFromSafetyBackup(tableName)
    expect(restored).toBe(4)

    const runSqls = mockDb.run.mock.calls.map((c) => extractSqlText(c[0]))
    expect(runSqls.some((s) => s.includes('SAVEPOINT'))).toBe(true)
    const insertSql = runSqls.find((s) => s.includes('INSERT INTO memory_embeddings')) ?? ''
    expect(insertSql).toContain('vault_id')
    expect(insertSql).toContain('COALESCE(NULLIF(TRIM(vault_id)')
  })

  it('backfills active vaultId via PRAGMA table_info when restoring legacy backup without vault_id', async () => {
    const tableName = `${SAFETY_BACKUP_TABLE}_2026-01-01T00-00-00-000Z`
    mockDb.all
      .mockResolvedValueOnce([{ name: tableName }]) // sqlite_master
      .mockResolvedValueOnce([{ name: 'embedding_id' }, { name: 'source_id' }]) // legacy table: no vault_id
      .mockResolvedValueOnce([{ c: 2 }]) // final count
    mockDb.delete.mockResolvedValueOnce(undefined)
    mockDb.run.mockResolvedValue(undefined)

    const restored = await restoreFromSafetyBackup(tableName)
    expect(restored).toBe(2)

    const insertSql =
      mockDb.run.mock.calls
        .map((c) => extractSqlText(c[0]))
        .find((s) => s.includes('INSERT INTO memory_embeddings')) ?? ''
    expect(insertSql).toContain('vault_id')
    expect(insertSql).toContain('vlt_active_demo')
  })

  it('exports vaultId in exportEmbeddings', async () => {
    mockDb.all.mockResolvedValueOnce([
      {
        embedding_id: 'emb-1',
        source_type: 'memory',
        source_id: 'mem-1',
        group_id: 'memory',
        vault_id: 'vlt_active_demo',
        chunk_index: 0,
        chunk_text: 'Alice 记录',
        metadata_json: '{}',
        dimension: 3,
        model_id: 'm1',
        created_at: 1700000000000,
        source_created_at: 1700000000000
      }
    ])

    const exported = await exportEmbeddings()
    expect(exported).toHaveLength(1)
    expect(exported[0]?.vaultId).toBe('vlt_active_demo')
  })
})

describe('loadMetadataByEmbeddingIds batch IN query (P1-6)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('loads metadata for multiple embeddingIds in a single batched IN query instead of N+1', async () => {
    const whereMock = vi.fn().mockResolvedValue([
      { embeddingId: 'e1', sourceId: 's1', metadataJson: '{"a":1}' },
      { embeddingId: 'e2', sourceId: 's2', metadataJson: '{"a":2}' }
    ])
    const fromMock = vi.fn().mockReturnValue({ where: whereMock })
    mockDb.select.mockReturnValue({ from: fromMock })

    const map = await loadMetadataByEmbeddingIds(['e1', 'e2', 'e1'])
    expect(mockDb.select).toHaveBeenCalledTimes(1)
    expect(map.size).toBe(2)
    expect(map.get('e1')).toEqual({ sourceId: 's1', metadataJson: '{"a":1}' })
    expect(map.get('e2')).toEqual({ sourceId: 's2', metadataJson: '{"a":2}' })
  })
})
