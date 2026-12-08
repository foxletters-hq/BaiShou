import * as fs from 'node:fs/promises'
import * as os from 'node:os'
import * as path from 'node:path'
import { createClient, type Client } from '@libsql/client'
import { drizzle } from 'drizzle-orm/libsql'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { deriveLegacyVaultId, SummaryType } from '@baishou/shared'
import { SummaryRepositoryImpl } from '../repositories/summary.repository.impl'
import type { AppDatabase } from '../types'

describe('SummaryRepositoryImpl generatedAt/updatedAt timestamp integrity', () => {
  let tempDir: string
  let client: Client
  let db: AppDatabase
  const vaultId = deriveLegacyVaultId('Personal')

  beforeEach(async () => {
    tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'baishou-summary-ts-'))
    client = createClient({ url: `file:${path.join(tempDir, 'agent.db')}` })
    db = drizzle(client) as unknown as AppDatabase
    await client.execute(`
      CREATE TABLE summaries (
        id INTEGER PRIMARY KEY AUTOINCREMENT NOT NULL,
        vault_id TEXT NOT NULL,
        type TEXT NOT NULL,
        start_date INTEGER NOT NULL,
        end_date INTEGER NOT NULL,
        content TEXT NOT NULL,
        source_ids TEXT,
        generated_at INTEGER DEFAULT (cast((julianday('now') - 2440587.5)*86400000 as integer)) NOT NULL,
        updated_at INTEGER
      )
    `)
    await client.execute(`
      CREATE UNIQUE INDEX summaries_vault_id_type_start_date_end_date_unique
      ON summaries (vault_id, type, start_date, end_date)
    `)
  })

  afterEach(async () => {
    client.close()
    void fs.rm(tempDir, { recursive: true, force: true }).catch(() => {})
  })

  it('writes generatedAt in epoch seconds on save/upsert instead of falling back to SQLite ms default', async () => {
    const repo = new SummaryRepositoryImpl(db, () => vaultId)
    const start = new Date('2026-11-23T00:00:00.000Z')
    const end = new Date('2026-11-29T00:00:00.000Z')

    const saved = await repo.save({
      type: SummaryType.weekly,
      startDate: start,
      endDate: end,
      content: '# Week 48'
    })
    expect(saved.generatedAt).toBeInstanceOf(Date)
    expect(saved.generatedAt!.getUTCFullYear()).toBeGreaterThanOrEqual(2025)
    expect(saved.generatedAt!.getUTCFullYear()).toBeLessThan(2100)

    const raw = await client.execute({
      sql: `SELECT generated_at FROM summaries WHERE id = ?`,
      args: [saved.id!]
    })
    const rawInt = Number(raw.rows[0]?.generated_at)
    // Epoch seconds (~1.7e9), never milliseconds (~1.7e12)
    expect(rawInt).toBeGreaterThan(1_700_000_000)
    expect(rawInt).toBeLessThan(4_102_444_800)

    const upserted = await repo.upsert({
      type: SummaryType.monthly,
      startDate: new Date('2026-11-01T00:00:00.000Z'),
      endDate: new Date('2026-11-30T00:00:00.000Z'),
      content: '# Nov 2026'
    })
    expect(upserted.generatedAt!.getUTCFullYear()).toBeLessThan(2100)
  })

  it('normalizes legacy rows written with SQLite millisecond default on read', async () => {
    const repo = new SummaryRepositoryImpl(db, () => vaultId)
    const startSec = Math.floor(Date.parse('2026-10-01T00:00:00.000Z') / 1000)
    const endSec = Math.floor(Date.parse('2026-10-31T00:00:00.000Z') / 1000)
    const legacyMs = Date.parse('2026-11-01T08:30:00.000Z')

    await client.execute({
      sql: `INSERT INTO summaries (vault_id, type, start_date, end_date, content, generated_at)
            VALUES (?, 'monthly', ?, ?, '# Legacy Row', ?)`,
      args: [vaultId, startSec, endSec, legacyMs]
    })

    const rows = await repo.getSummaries()
    expect(rows).toHaveLength(1)
    expect(rows[0]!.generatedAt!.toISOString()).toBe('2026-11-01T08:30:00.000Z')

    const byRange = await repo.getByDateRange(
      SummaryType.monthly,
      new Date('2026-10-01T00:00:00.000Z'),
      new Date('2026-10-31T00:00:00.000Z')
    )
    expect(byRange?.generatedAt?.toISOString()).toBe('2026-11-01T08:30:00.000Z')
  })
})
