import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { createNodeFileSystem } from '../../fs/create-node-file-system'
import { isVaultEmptyPlaceholderOnDisk } from '../vault-empty-placeholder.util'

describe('isVaultEmptyPlaceholderOnDisk', () => {
  let tempDir: string
  let vaultDir: string
  const fileSystem = createNodeFileSystem()

  beforeEach(async () => {
    tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'baishou-empty-placeholder-'))
    vaultDir = path.join(tempDir, 'Personal')
    await fs.mkdir(vaultDir, { recursive: true })
  })

  afterEach(async () => {
    await fs.rm(tempDir, { recursive: true, force: true }).catch(() => null)
  })

  it('returns true for a freshly initialized vault shell with empty dirs, metadata, default assistant and 0-message session', async () => {
    await fs.mkdir(path.join(vaultDir, '.baishou'), { recursive: true })
    await fs.writeFile(
      path.join(vaultDir, '.baishou', 'vault.json'),
      JSON.stringify({ id: 'vlt_1111222233334444', displayName: 'Personal' })
    )
    await fs.mkdir(path.join(vaultDir, 'Journals'), { recursive: true })
    await fs.mkdir(path.join(vaultDir, 'Archives', 'Weekly'), { recursive: true })
    await fs.mkdir(path.join(vaultDir, 'Assistants'), { recursive: true })
    await fs.writeFile(
      path.join(vaultDir, 'Assistants', 'latte.json'),
      JSON.stringify({ id: 'latte', name: 'Latte' })
    )
    await fs.mkdir(path.join(vaultDir, 'Sessions'), { recursive: true })
    await fs.writeFile(
      path.join(vaultDir, 'Sessions', 'empty-session.json'),
      JSON.stringify({ id: 'empty-session', messages: [] })
    )
    await fs.writeFile(
      path.join(vaultDir, 'Sessions', 'greeting-only.json'),
      JSON.stringify({
        id: 'greeting-only',
        messages: [{ id: 'm0', role: 'assistant', content: 'Hello!' }]
      })
    )

    expect(await isVaultEmptyPlaceholderOnDisk(fileSystem, vaultDir)).toBe(true)
  })

  it('returns false as soon as any journal markdown exists under Journals or Diary or externalJournalsDir', async () => {
    await fs.mkdir(path.join(vaultDir, 'Journals', '2026', '11'), { recursive: true })
    await fs.writeFile(path.join(vaultDir, 'Journals', '2026', '11', '2026-11-28.md'), '# hello')
    expect(await isVaultEmptyPlaceholderOnDisk(fileSystem, vaultDir)).toBe(false)

    // External journals dir check
    const cleanVault = path.join(tempDir, 'CleanVault')
    const extJournals = path.join(tempDir, 'ExternalJournals')
    await fs.mkdir(cleanVault, { recursive: true })
    await fs.mkdir(extJournals, { recursive: true })
    await fs.writeFile(path.join(extJournals, 'note.md'), '# ext')
    expect(
      await isVaultEmptyPlaceholderOnDisk(fileSystem, cleanVault, {
        externalJournalsDir: extJournals
      })
    ).toBe(false)
  })

  it('returns false when any summary markdown exists under Archives or Summaries', async () => {
    await fs.mkdir(path.join(vaultDir, 'Archives', 'Weekly'), { recursive: true })
    await fs.writeFile(path.join(vaultDir, 'Archives', 'Weekly', '2026-W48.md'), '# weekly')
    expect(await isVaultEmptyPlaceholderOnDisk(fileSystem, vaultDir)).toBe(false)
  })

  it('returns false when any session file contains a user message or cold shard or invalid JSON', async () => {
    await fs.mkdir(path.join(vaultDir, 'Sessions'), { recursive: true })
    await fs.writeFile(
      path.join(vaultDir, 'Sessions', 'chat-1.json'),
      JSON.stringify({
        id: 'chat-1',
        messages: [{ id: 'u1', role: 'user', content: 'hi' }]
      })
    )
    expect(await isVaultEmptyPlaceholderOnDisk(fileSystem, vaultDir)).toBe(false)

    // Cold shard present
    await fs.rm(path.join(vaultDir, 'Sessions', 'chat-1.json'))
    await fs.writeFile(path.join(vaultDir, 'Sessions', 'chat-2.part-0001.json'), '[]')
    expect(await isVaultEmptyPlaceholderOnDisk(fileSystem, vaultDir)).toBe(false)

    // Corrupted JSON is treated conservatively as non-empty
    await fs.rm(path.join(vaultDir, 'Sessions', 'chat-2.part-0001.json'))
    await fs.writeFile(path.join(vaultDir, 'Sessions', 'broken.json'), '{not-valid-json')
    expect(await isVaultEmptyPlaceholderOnDisk(fileSystem, vaultDir)).toBe(false)
  })
})
