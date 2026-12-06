import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import os from 'node:os'
import path from 'node:path'
import fs from 'node:fs/promises'
import { deriveLegacyVaultId } from '@baishou/shared'
import { createNodeFileSystem } from '../../fs/create-node-file-system'
import { VaultService } from '../vault.service'
import { listDiskVaultFolderNames, ROOT_VAULT_SKIP_DIR_NAMES } from '../vault-disk.util'
import {
  discoverLegacyVaultNamesOnDisk,
  vaultDirectoryHasLegacyContent
} from '../vault-registry.util'
import { pickActiveVault, pickActiveVaultNameFromRegistryEntries } from '../active-vault.util'
import { createMockPathService } from './vault-service.test-helpers'

describe('Vault cold-start stability & misplaced directory guards (Item #4a)', () => {
  let tempDir: string
  const nodeFs = createNodeFileSystem()

  beforeEach(async () => {
    tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'baishou-cold-start-'))
  })

  afterEach(async () => {
    await fs.rm(tempDir, { recursive: true, force: true }).catch(() => null)
  })

  it('skips misplaced system/content directories in ROOT_VAULT_SKIP_DIR_NAMES', async () => {
    const misplacedDirs = [
      'Journals',
      'Archives',
      'Summaries',
      'Assistants',
      'Attachments',
      'Sessions',
      'Memory',
      'Graph',
      'Notebooks',
      'Backups',
      'Emojis',
      'avatars',
      '.trash',
      '.git',
      '.obsidian',
      '.baishou'
    ]
    for (const dir of misplacedDirs) {
      expect(ROOT_VAULT_SKIP_DIR_NAMES.has(dir) || dir.startsWith('.')).toBe(true)
      await fs.mkdir(path.join(tempDir, dir), { recursive: true })
    }
    await fs.mkdir(path.join(tempDir, 'Personal', 'Journals'), { recursive: true })
    await fs.mkdir(path.join(tempDir, 'Secondary', 'Journals'), { recursive: true })

    const diskVaults = await listDiskVaultFolderNames(nodeFs, tempDir)
    expect(diskVaults.sort()).toEqual(['Personal', 'Secondary'])

    const legacyVaults = await discoverLegacyVaultNamesOnDisk(nodeFs, tempDir)
    expect(legacyVaults.sort()).toEqual(['Personal', 'Secondary'])
  })

  it('recognizes .baishou/external_paths.json in vaultDirectoryHasLegacyContent', async () => {
    const extOnlyVaultDir = path.join(tempDir, 'Secondary')
    await fs.mkdir(path.join(extOnlyVaultDir, '.baishou'), { recursive: true })
    expect(await vaultDirectoryHasLegacyContent(nodeFs, tempDir, 'Secondary')).toBe(false)

    await fs.writeFile(
      path.join(extOnlyVaultDir, '.baishou', 'external_paths.json'),
      JSON.stringify({ journalsPath: '/sdcard/Notes/Journals' })
    )
    expect(await vaultDirectoryHasLegacyContent(nodeFs, tempDir, 'Secondary')).toBe(true)
  })

  it('preserves random vlt_... IDs and localActiveVaultId on cold start without registering misplaced dirs or letting new folders steal active vault', async () => {
    let localActiveVaultId: string | null = 'vlt_random_secondary_999'

    await fs.mkdir(path.join(tempDir, 'Personal', '.baishou'), { recursive: true })
    await fs.writeFile(
      path.join(tempDir, 'Personal', '.baishou', 'vault.json'),
      JSON.stringify({ id: 'vlt_random_personal_111', createdAt: '2026-01-01T00:00:00.000Z' })
    )

    await fs.mkdir(path.join(tempDir, 'Secondary', '.baishou'), { recursive: true })
    await fs.writeFile(
      path.join(tempDir, 'Secondary', '.baishou', 'vault.json'),
      JSON.stringify({ id: 'vlt_random_secondary_999', createdAt: '2026-02-01T00:00:00.000Z' })
    )
    await fs.writeFile(
      path.join(tempDir, 'Secondary', '.baishou', 'external_paths.json'),
      JSON.stringify({ journalsPath: '/sdcard/external-journals' })
    )

    // Misplaced content folders in storage root + newly synced disk vault folder
    await fs.mkdir(path.join(tempDir, 'Journals'), { recursive: true })
    await fs.mkdir(path.join(tempDir, 'Attachments'), { recursive: true })
    await fs.mkdir(path.join(tempDir, 'avatars'), { recursive: true })
    await fs.mkdir(path.join(tempDir, 'NewSyncedVault', 'Journals'), { recursive: true })

    await fs.writeFile(
      path.join(tempDir, 'vault_registry.json'),
      JSON.stringify([
        {
          id: 'vlt_random_personal_111',
          name: 'Personal',
          path: path.join(tempDir, 'Personal'),
          createdAt: '2026-01-01T00:00:00.000Z',
          lastAccessedAt: '2026-05-01T00:00:00.000Z'
        },
        {
          id: 'vlt_random_secondary_999',
          name: 'Secondary',
          path: path.join(tempDir, 'Secondary'),
          createdAt: '2026-02-01T00:00:00.000Z',
          lastAccessedAt: '2026-06-01T00:00:00.000Z'
        }
      ])
    )

    const mockPathService = createMockPathService(
      tempDir,
      async () => localActiveVaultId,
      async (id) => {
        localActiveVaultId = id
      }
    )
    const service = new VaultService(mockPathService, nodeFs)
    await service.initRegistry()

    const all = service.getAllVaults()
    expect(all.map((v) => v.name).sort()).toEqual(['NewSyncedVault', 'Personal', 'Secondary'])

    const personal = all.find((v) => v.name === 'Personal')!
    const secondary = all.find((v) => v.name === 'Secondary')!
    const newlyDiscovered = all.find((v) => v.name === 'NewSyncedVault')!

    // Random IDs must NEVER be clobbered with deriveLegacyVaultId
    expect(personal.id).toBe('vlt_random_personal_111')
    expect(personal.id).not.toBe(deriveLegacyVaultId('Personal'))
    expect(secondary.id).toBe('vlt_random_secondary_999')
    expect(secondary.id).not.toBe(deriveLegacyVaultId('Secondary'))

    // Newly discovered disk folder gets epoch 0 timestamp so it cannot steal active vault
    expect(newlyDiscovered.lastAccessedAt.getTime()).toBe(0)
    expect(service.getActiveVault()?.name).toBe('Secondary')
    expect(service.getActiveVault()?.id).toBe('vlt_random_secondary_999')
    expect(localActiveVaultId).toBe('vlt_random_secondary_999')
  })

  it('restores vault.json id when vault_registry.json entry lacks id field', async () => {
    let localActiveVaultId: string | null = 'vlt_from_vault_json_777'

    await fs.mkdir(path.join(tempDir, 'Secondary', '.baishou'), { recursive: true })
    await fs.writeFile(
      path.join(tempDir, 'Secondary', '.baishou', 'vault.json'),
      JSON.stringify({ id: 'vlt_from_vault_json_777', createdAt: '2026-03-01T00:00:00.000Z' })
    )
    await fs.mkdir(path.join(tempDir, 'Secondary', 'Journals'), { recursive: true })

    await fs.writeFile(
      path.join(tempDir, 'vault_registry.json'),
      JSON.stringify([
        {
          name: 'Secondary',
          path: path.join(tempDir, 'Secondary'),
          createdAt: '2026-03-01T00:00:00.000Z',
          lastAccessedAt: '2026-03-02T00:00:00.000Z'
        }
      ])
    )

    const mockPathService = createMockPathService(
      tempDir,
      async () => localActiveVaultId,
      async (id) => {
        localActiveVaultId = id
      }
    )
    const service = new VaultService(mockPathService, nodeFs)
    await service.initRegistry()

    expect(service.getActiveVault()?.name).toBe('Secondary')
    expect(service.getActiveVault()?.id).toBe('vlt_from_vault_json_777')
  })

  it('prefers Personal over arbitrary newly scanned folders when preference is missing and lastAccessedAt is tied/missing', () => {
    const tiedDate = new Date(0)
    const vaults = [
      { id: 'vlt_stray', name: 'RandomFolder', lastAccessedAt: tiedDate },
      { id: 'vlt_pers', name: 'Personal', lastAccessedAt: tiedDate }
    ]
    expect(pickActiveVault(vaults, null)?.name).toBe('Personal')
    expect(pickActiveVault(vaults, 'vlt_nonexistent')?.name).toBe('Personal')

    const entries = [
      { id: 'vlt_stray', name: 'RandomFolder' },
      { id: 'vlt_pers', name: 'Personal' }
    ]
    expect(pickActiveVaultNameFromRegistryEntries(entries, null)).toBe('Personal')
  })
})
