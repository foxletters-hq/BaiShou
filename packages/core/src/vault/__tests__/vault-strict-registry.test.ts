import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { createNodeFileSystem } from '../../fs/create-node-file-system'
import { VaultService } from '../vault.service'
import { VAULT_REGISTRY_STRICT_MARKER_FILENAME } from '../vault.types'
import { createMockPathService } from './vault-service.test-helpers'

describe('VaultService v2.0.0 strict whitelist registry', () => {
  let tempDir: string
  let localActiveVaultId: string | null
  let service: VaultService

  beforeEach(async () => {
    tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'baishou-strict-vault-'))
    localActiveVaultId = null
    const pathService = createMockPathService(
      tempDir,
      async () => localActiveVaultId,
      async (id) => {
        localActiveVaultId = id
      }
    )
    service = new VaultService(pathService as any, createNodeFileSystem())
  })

  afterEach(async () => {
    await fs.rm(tempDir, { recursive: true, force: true }).catch(() => null)
  })

  it('adopts existing disk folders once on 2.0.0 upgrade, then ignores user-added folders in strict mode', async () => {
    await fs.mkdir(path.join(tempDir, 'Personal', 'Journals'), { recursive: true })
    await fs.mkdir(path.join(tempDir, 'Work', 'Journals'), { recursive: true })

    // First 2.0.0 init: adopts existing folders and writes strict marker
    await service.initRegistry()
    expect(
      service
        .getAllVaults()
        .map((v) => v.name)
        .sort()
    ).toEqual(['Personal', 'Work'])
    expect(await service.isStrictRegistryMode()).toBe(true)
    await expect(
      fs.stat(path.join(tempDir, '.baishou', VAULT_REGISTRY_STRICT_MARKER_FILENAME))
    ).resolves.toBeDefined()

    // User places arbitrary non-vault folders & loose files into the storage root afterwards
    await fs.mkdir(path.join(tempDir, 'MyMovies'), { recursive: true })
    await fs.writeFile(path.join(tempDir, 'MyMovies', 'clip.mp4'), 'binary')
    await fs.mkdir(path.join(tempDir, 'ObsidianNotes', 'Journals'), { recursive: true })
    await fs.writeFile(path.join(tempDir, 'random_note.txt'), 'hello')

    // Subsequent syncRegistryWithDisk and cold-start initRegistry must NOT adopt them or pollute them
    const addedOnSync = await service.syncRegistryWithDisk()
    expect(addedOnSync).toEqual([])

    const restarted = new VaultService(
      createMockPathService(
        tempDir,
        async () => localActiveVaultId,
        async (id) => {
          localActiveVaultId = id
        }
      ) as any,
      createNodeFileSystem()
    )
    await restarted.initRegistry()

    expect(
      restarted
        .getAllVaults()
        .map((v) => v.name)
        .sort()
    ).toEqual(['Personal', 'Work'])
    await expect(
      fs.stat(path.join(tempDir, 'MyMovies', '.baishou', 'vault.json'))
    ).rejects.toThrow()
    await expect(
      fs.stat(path.join(tempDir, 'ObsidianNotes', '.baishou', 'vault.json'))
    ).rejects.toThrow()

    // Creating a vault in-app registers it cleanly
    await restarted.createVault('Study')
    expect(restarted.vaultExists('Study')).toBe(true)

    // Discovering unregistered folders and explicitly importing one works
    const candidates = await restarted.discoverUnregisteredDiskVaults()
    expect(candidates.map((c) => c.name)).toEqual(['ObsidianNotes', 'MyMovies'])
    expect(candidates[0]?.hasLegacyContent).toBe(true)
    expect(candidates[1]?.hasLegacyContent).toBe(false)

    const imported = await restarted.importDiskVaultFolders(['ObsidianNotes'])
    expect(imported).toEqual(['ObsidianNotes'])
    expect(restarted.vaultExists('ObsidianNotes')).toBe(true)
    expect(restarted.vaultExists('MyMovies')).toBe(false)
  })

  it('still heals folder renames via vault.json id in strict mode', async () => {
    await service.initRegistry()
    await service.createVault('Work')
    const work = service.getAllVaults().find((v) => v.name === 'Work')!

    // Simulate external disk folder rename while keeping .baishou/vault.json id intact
    await fs.rename(path.join(tempDir, 'Work'), path.join(tempDir, 'Career'))

    await service.syncRegistryWithDisk()
    const renamed = service.getAllVaults().find((v) => v.id === work.id)
    expect(renamed?.name).toBe('Career')
    expect(service.vaultExists('Work')).toBe(false)
  })
})
