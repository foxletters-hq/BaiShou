import { describe, it, expect, afterEach } from 'vitest'
import { createClient, type Client } from '@libsql/client'
import * as fs from 'node:fs/promises'
import * as os from 'node:os'
import * as path from 'node:path'
import { KNOWLEDGE_DB_FILENAME, purgeLegacyKnowledgeVaultRows } from '../legacy-knowledge-purge'

describe('purgeLegacyKnowledgeVaultRows', () => {
  let client: Client | null = null
  let tempDir = ''

  afterEach(async () => {
    client?.close()
    client = null
    if (tempDir) {
      await fs.rm(tempDir, { recursive: true, force: true }).catch(() => undefined)
      tempDir = ''
    }
  })

  it('exports KNOWLEDGE_DB_FILENAME and purges only legacy knowledge rows idempotently', async () => {
    expect(KNOWLEDGE_DB_FILENAME).toBe('knowledge.db')

    tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'baishou-legacy-kb-purge-'))
    client = createClient({ url: `file:${path.join(tempDir, 'agent.db')}` })

    await client.execute(`
      CREATE TABLE system_settings (
        key TEXT PRIMARY KEY NOT NULL,
        value TEXT NOT NULL
      )
    `)
    await client.execute(`
      CREATE TABLE embed_ledger (
        id TEXT PRIMARY KEY NOT NULL,
        vault_id TEXT NOT NULL,
        source_type TEXT NOT NULL
      )
    `)
    await client.execute(`
      CREATE TABLE memory_embeddings (
        id TEXT PRIMARY KEY NOT NULL,
        vault_id TEXT NOT NULL,
        source_type TEXT NOT NULL
      )
    `)

    await client.execute(`
      INSERT INTO system_settings (key, value) VALUES
        ('knowledge_config', '{}'),
        ('knowledge_migration_state', '1'),
        ('rag_config', '{"ragEnabled":true}')
    `)
    await client.execute(`
      INSERT INTO embed_ledger (id, vault_id, source_type) VALUES
        ('k1', 'vault-a', 'knowledge'),
        ('k2', 'vault-b', 'knowledge'),
        ('d1', 'vault-a', 'diary')
    `)
    await client.execute(`
      INSERT INTO memory_embeddings (id, vault_id, source_type) VALUES
        ('mk1', 'vault-a', 'knowledge'),
        ('md1', 'vault-a', 'diary')
    `)

    await purgeLegacyKnowledgeVaultRows(client as never, 'vault-a')
    await purgeLegacyKnowledgeVaultRows(client as never, 'vault-a')

    const settings = await client.execute(`SELECT key FROM system_settings ORDER BY key`)
    expect(settings.rows.map((r) => String((r as { key?: unknown }).key))).toEqual(['rag_config'])

    const ledger = await client.execute(`SELECT id FROM embed_ledger ORDER BY id`)
    expect(ledger.rows.map((r) => String((r as { id?: unknown }).id))).toEqual(['d1', 'k2'])

    const embeddings = await client.execute(`SELECT id FROM memory_embeddings ORDER BY id`)
    expect(embeddings.rows.map((r) => String((r as { id?: unknown }).id))).toEqual(['md1'])

    await purgeLegacyKnowledgeVaultRows(client as never)
    const ledgerAfterAll = await client.execute(`SELECT id FROM embed_ledger ORDER BY id`)
    expect(ledgerAfterAll.rows.map((r) => String((r as { id?: unknown }).id))).toEqual(['d1'])
  })

  it('purges vault-scoped rows from legacy knowledge.db tables when present', async () => {
    tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'baishou-legacy-kb-db-'))
    client = createClient({ url: `file:${path.join(tempDir, 'knowledge.db')}` })

    await client.execute(`CREATE TABLE notebooks (id TEXT PRIMARY KEY, vault_id TEXT NOT NULL)`)
    await client.execute(
      `CREATE TABLE knowledge_chunks (id TEXT PRIMARY KEY, vault_id TEXT NOT NULL)`
    )
    await client.execute(
      `INSERT INTO notebooks (id, vault_id) VALUES ('n1', 'vault-a'), ('n2', 'vault-b')`
    )
    await client.execute(
      `INSERT INTO knowledge_chunks (id, vault_id) VALUES ('c1', 'vault-a'), ('c2', 'vault-b')`
    )

    await purgeLegacyKnowledgeVaultRows(client as never, 'vault-a')

    const notebooks = await client.execute(`SELECT id FROM notebooks ORDER BY id`)
    expect(notebooks.rows.map((r) => String((r as { id?: unknown }).id))).toEqual(['n2'])
    const chunks = await client.execute(`SELECT id FROM knowledge_chunks ORDER BY id`)
    expect(chunks.rows.map((r) => String((r as { id?: unknown }).id))).toEqual(['c2'])
  })
})
