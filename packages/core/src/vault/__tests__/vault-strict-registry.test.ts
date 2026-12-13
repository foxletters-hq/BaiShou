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

  it('ensureVaultsRegistered respects downloaded .baishou/vault.json id without overwriting it and ignores local unrelated folders in strict mode', async () => {
    await service.initRegistry()
    expect(await service.isStrictRegistryMode()).toBe(true)

    // 用户自行放在根目录的无关文件夹
    await fs.mkdir(path.join(tempDir, 'LocalMovies'), { recursive: true })
    await fs.writeFile(path.join(tempDir, 'LocalMovies', 'video.mkv'), 'raw')

    // 模拟远端同步将 Personal3985（含远端真实 UUID 的 .baishou/vault.json）下载到磁盘
    const remoteMetaRaw = JSON.stringify(
      {
        id: 'vlt_1234567890abcdef',
        displayName: 'Personal3985',
        createdAt: '2026-01-15T08:00:00.000Z'
      },
      null,
      2
    )
    await fs.mkdir(path.join(tempDir, 'Personal3985', '.baishou'), { recursive: true })
    await fs.writeFile(
      path.join(tempDir, 'Personal3985', '.baishou', 'vault.json'),
      remoteMetaRaw,
      'utf8'
    )
    await fs.mkdir(path.join(tempDir, 'Personal3985', 'Journals'), { recursive: true })
    await fs.writeFile(path.join(tempDir, 'Personal3985', 'Journals', '2026-11-28.md'), '# synced')

    // 仅传远端 downloaded 提取出的小窝名（同时混入隐藏目录/系统目录应被忽略）
    const added = await service.ensureVaultsRegistered([
      'Personal3985',
      '.baishou',
      'Journals',
      'AI'
    ])
    expect(added).toEqual(['Personal3985'])

    const adopted = service.getAllVaults().find((v) => v.name === 'Personal3985')
    expect(adopted?.id).toBe('vlt_1234567890abcdef')
    expect(adopted?.createdAt.toISOString()).toBe('2026-01-15T08:00:00.000Z')

    // 磁盘上的 vault.json 必须保持原样不被覆写
    const metaAfter = await fs.readFile(
      path.join(tempDir, 'Personal3985', '.baishou', 'vault.json'),
      'utf8'
    )
    expect(metaAfter).toBe(remoteMetaRaw)

    // 注册表已持久化真实远端 ID，且未误收编 LocalMovies
    const registry = JSON.parse(
      await fs.readFile(path.join(tempDir, 'vault_registry.json'), 'utf8')
    ) as Array<{ id: string; name: string }>
    expect(registry.find((v) => v.name === 'Personal3985')?.id).toBe('vlt_1234567890abcdef')
    expect(registry.some((v) => v.name === 'LocalMovies')).toBe(false)
    await expect(
      fs.stat(path.join(tempDir, 'LocalMovies', '.baishou', 'vault.json'))
    ).rejects.toThrow()
  })

  it('ensureVaultsRegistered falls back to legacy id when vault.json is absent, aligns id once vault.json arrives, and prevents duplicate ids', async () => {
    const { deriveLegacyVaultId } = await import('../vault-id.util')
    await service.initRegistry()

    // 1. 磁盘尚无 vault.json（例如预注册或老客户端远端小窝）：回退确定性 legacy id 且不写 vault.json
    const firstAdded = await service.ensureVaultsRegistered(['LegacyRemote'])
    expect(firstAdded).toEqual(['LegacyRemote'])
    expect(service.getAllVaults().find((v) => v.name === 'LegacyRemote')?.id).toBe(
      deriveLegacyVaultId('LegacyRemote')
    )
    await expect(
      fs.stat(path.join(tempDir, 'LegacyRemote', '.baishou', 'vault.json'))
    ).rejects.toThrow()

    // 2. 随后远端真实的 .baishou/vault.json 落盘：再次调用应将注册表 ID 对齐为磁盘真实 ID 且不重复计入 added
    await fs.mkdir(path.join(tempDir, 'LegacyRemote', '.baishou'), { recursive: true })
    await fs.writeFile(
      path.join(tempDir, 'LegacyRemote', '.baishou', 'vault.json'),
      JSON.stringify({
        id: 'vlt_abcdef0123456789',
        displayName: 'LegacyRemote',
        createdAt: '2025-11-01T00:00:00.000Z'
      }),
      'utf8'
    )
    const secondAdded = await service.ensureVaultsRegistered(['LegacyRemote'])
    expect(secondAdded).toEqual([])
    expect(service.getAllVaults().find((v) => v.name === 'LegacyRemote')?.id).toBe(
      'vlt_abcdef0123456789'
    )

    // 3. 若另一个陌生目录持有相同 vault.json ID，拒绝重复登记同 ID 条目
    await fs.mkdir(path.join(tempDir, 'LegacyRemoteCopy', '.baishou'), { recursive: true })
    await fs.writeFile(
      path.join(tempDir, 'LegacyRemoteCopy', '.baishou', 'vault.json'),
      JSON.stringify({
        id: 'vlt_abcdef0123456789',
        displayName: 'LegacyRemoteCopy',
        createdAt: '2025-11-01T00:00:00.000Z'
      }),
      'utf8'
    )
    const dupAdded = await service.ensureVaultsRegistered(['LegacyRemoteCopy'])
    expect(dupAdded).toEqual([])
    expect(service.vaultExists('LegacyRemoteCopy')).toBe(false)
  })
})
