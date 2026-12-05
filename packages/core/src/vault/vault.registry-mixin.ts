import * as path from '../fs/path.util'
import {
  UnregisteredDiskVaultCandidate,
  VAULT_REGISTRY_STRICT_MARKER_FILENAME,
  VaultInfo
} from './vault.types'
import {
  findConflictingVaultName,
  sanitizeVaultDirectoryName,
  validateVaultName
} from './vault-name.util'
import { createRandomVaultId, deriveLegacyVaultId, isVaultId } from './vault-id.util'
import {
  readLegacyVaultRegistry,
  writeNextVaultRegistry
} from '../migration/legacy-migration.shared'
import { listDiskVaultFolderNames, ROOT_VAULT_SKIP_DIR_NAMES } from './vault-disk.util'
import {
  discoverAllVaultNamesOnDisk,
  discoverLegacyVaultNamesOnDisk,
  normalizeRegistryPath,
  parseRegistryTimestamp,
  vaultDirectoryHasLegacyContent
} from './vault-registry.util'
import { VaultIdentityBase } from './vault.identity-base'

export abstract class VaultRegistryMixin extends VaultIdentityBase {
  protected strictRegistryMarkerPath(rootDir: string): string {
    return path.join(rootDir, '.baishou', VAULT_REGISTRY_STRICT_MARKER_FILENAME)
  }

  protected async hasStrictRegistryMarker(rootDir: string): Promise<boolean> {
    try {
      return await this.fileSystem.exists(this.strictRegistryMarkerPath(rootDir))
    } catch {
      return false
    }
  }

  protected async ensureStrictRegistryMarker(rootDir: string): Promise<void> {
    const markerPath = this.strictRegistryMarkerPath(rootDir)
    if (await this.hasStrictRegistryMarker(rootDir)) return
    try {
      await this.fileSystem.mkdir(path.dirname(markerPath), { recursive: true })
      await this.fileSystem.writeFile(
        markerPath,
        JSON.stringify({ version: 1, adoptedAt: new Date().toISOString() }),
        'utf8'
      )
    } catch {
      // 标记落盘失败不阻断冷启动，下次启动会重试
    }
  }

  public async isStrictRegistryMode(): Promise<boolean> {
    const rootDir = await this.pathService.getRootDirectory()
    return this.hasStrictRegistryMarker(rootDir)
  }

  public async initRegistry(): Promise<void> {
    return this.runSerializedRegistryOp(() => this.initRegistryInternal())
  }

  private async initRegistryInternal(): Promise<void> {
    const rootDir = await this.pathService.getRootDirectory()
    const registryFile = path.join(rootDir, 'vault_registry.json')
    const strictMode = await this.hasStrictRegistryMarker(rootDir)

    let initialPreferredId: string | null = null
    try {
      initialPreferredId = ((await this.pathService.getLocalActiveVaultId?.()) ?? '').trim() || null
    } catch {
      initialPreferredId = null
    }

    let shouldSave = false
    let content: string | null = null

    try {
      content = await this.fileSystem.readFile(registryFile, 'utf8')
    } catch (e: any) {
      if (e.code !== 'ENOENT') {
        throw e
      }
    }

    if (!content) {
      const legacyEntries = await readLegacyVaultRegistry(this.fileSystem, rootDir)
      if (legacyEntries.length > 0) {
        this._vaults = await writeNextVaultRegistry(
          this.fileSystem,
          rootDir,
          legacyEntries.map((entry) => entry.name),
          legacyEntries
        )
        shouldSave = false
      } else {
        const discovered = await discoverAllVaultNamesOnDisk(this.fileSystem, rootDir)
        if (discovered.length > 0) {
          this._vaults = await writeNextVaultRegistry(this.fileSystem, rootDir, discovered)
          shouldSave = false
        } else {
          const defaultVaultName = 'Personal'
          const defaultVaultPath = await this.pathService.getVaultDirectory(defaultVaultName)

          this._vaults = [
            {
              id: createRandomVaultId(),
              name: defaultVaultName,
              path: defaultVaultPath,
              createdAt: new Date(),
              lastAccessedAt: new Date()
            }
          ]
          shouldSave = true
        }
      }
    } else {
      try {
        const rawList = JSON.parse(content)
        const fallbackNow = new Date()
        let hadSkippedVaults = false
        const filteredList = Array.isArray(rawList)
          ? rawList.filter((item: any) => {
              const name = typeof item?.name === 'string' ? item.name.trim() : ''
              if (!name || ROOT_VAULT_SKIP_DIR_NAMES.has(name)) {
                hadSkippedVaults = true
                return false
              }
              return true
            })
          : []
        const hydratedVaults: VaultInfo[] = []
        for (const item of filteredList) {
          const expectedPath = path.join(rootDir, sanitizeVaultDirectoryName(item.name))
          let id = isVaultId(item.id) ? item.id : ''
          if (!id && item.name) {
            const meta = (await this.fileSystem.exists(expectedPath))
              ? await this.readVaultIdentityMeta(expectedPath)
              : null
            id = meta?.id ?? deriveLegacyVaultId(item.name)
            shouldSave = true
          }
          const rawPath = typeof item.path === 'string' && item.path ? item.path : expectedPath
          if (normalizeRegistryPath(rawPath) !== normalizeRegistryPath(expectedPath)) {
            shouldSave = true
          }
          hydratedVaults.push({
            id,
            name: item.name,
            path: expectedPath,
            createdAt: parseRegistryTimestamp(item.createdAt, fallbackNow),
            lastAccessedAt: parseRegistryTimestamp(item.lastAccessedAt, fallbackNow)
          })
        }
        this._vaults = hydratedVaults

        if (hadSkippedVaults) {
          shouldSave = true
        }

        if (this._vaults.length === 0) {
          const defaultVaultName = 'Personal'
          const defaultVaultPath = await this.pathService.getVaultDirectory(defaultVaultName)
          this._vaults = [
            {
              id: createRandomVaultId(),
              name: defaultVaultName,
              path: defaultVaultPath,
              createdAt: fallbackNow,
              lastAccessedAt: fallbackNow
            }
          ]
          shouldSave = true
        }

        // 先恢复本机活跃仓偏好，避免下方依赖 getActiveVault() 的迁移检查读到空的 _activeVaultId
        await this.hydrateActiveVaultPreference()

        // 仅在尚未完成 2.0.0 严格白名单一次性纳管时执行历史磁盘自动发现；
        // 进入严格白名单模式后，用户自行放置在存储根目录的其它文件夹不再被自动收编。
        if (!strictMode) {
          const diskWithContent = await discoverLegacyVaultNamesOnDisk(this.fileSystem, rootDir)
          if (diskWithContent.length > this._vaults.length) {
            const legacyEntries = await readLegacyVaultRegistry(this.fileSystem, rootDir)
            if (
              await this.mergeDiscoveredVaultsPreservingRegistry(
                rootDir,
                diskWithContent,
                legacyEntries
              )
            ) {
              shouldSave = true
            }
          }

          const active = this.getActiveVault()
          if (
            active &&
            this._vaults.length === 1 &&
            !(await vaultDirectoryHasLegacyContent(this.fileSystem, rootDir, active.name))
          ) {
            const legacyEntries = await readLegacyVaultRegistry(this.fileSystem, rootDir)
            if (legacyEntries.length > 0) {
              if (
                await this.mergeDiscoveredVaultsPreservingRegistry(
                  rootDir,
                  legacyEntries.map((entry) => entry.name),
                  legacyEntries,
                  { replaceEmptyPlaceholder: true }
                )
              ) {
                shouldSave = true
              }
            } else {
              const discovered = await discoverAllVaultNamesOnDisk(this.fileSystem, rootDir)
              if (
                discovered.length > 0 &&
                (await this.mergeDiscoveredVaultsPreservingRegistry(rootDir, discovered, []))
              ) {
                shouldSave = true
              }
            }
          }
        }
      } catch {
        const defaultVaultPath = await this.pathService.getVaultDirectory('Personal')
        this._vaults = [
          {
            id: createRandomVaultId(),
            name: 'Personal',
            path: defaultVaultPath,
            createdAt: new Date(),
            lastAccessedAt: new Date()
          }
        ]
        shouldSave = true
      }
    }

    // 先落盘注册表修正，再 sync（含改名自愈 + 三级 ID 回写）。
    // 不可在 sync 前 ensure 写 vault.json，否则改名中断时会在旧路径造出幽灵目录。
    if (shouldSave) {
      await this.saveRegistry(registryFile)
    }

    await this.syncRegistryWithDiskInternal({ adoptUnregistered: !strictMode })

    if (
      initialPreferredId &&
      this._vaults.some((vault) => vault.id === initialPreferredId) &&
      this._activeVaultId !== initialPreferredId
    ) {
      await this.persistActiveVaultId(initialPreferredId)
    }

    await this.hydrateActiveVaultPreference()

    const activeVault = this.getActiveVault()
    if (activeVault) {
      await this.fileSystem.mkdir(activeVault.path, { recursive: true })
      try {
        await this.fileSystem.mkdir(path.join(activeVault.path, 'config'), { recursive: true })
      } catch {}
      // 全新安装时 sync 阶段目录可能尚不存在，此处补齐仓内身份文件
      await this.writeVaultIdentityMeta(activeVault)
    }

    // 首次升级到 2.0.0 完成历史收编后落盘严格白名单标记；后续启动不再自动收编陌生目录
    await this.ensureStrictRegistryMarker(rootDir)
  }

  private async mergeDiscoveredVaultsPreservingRegistry(
    rootDir: string,
    candidateNames: readonly string[],
    legacyEntries: ReadonlyArray<{ name: string; createdAt?: string; lastAccessedAt?: string }>,
    options?: { replaceEmptyPlaceholder?: boolean }
  ): Promise<boolean> {
    let changed = false
    const now = new Date()

    if (options?.replaceEmptyPlaceholder && this._vaults.length === 1 && legacyEntries.length > 0) {
      const placeholder = this._vaults[0]!
      const inLegacy = Boolean(
        findConflictingVaultName(
          placeholder.name,
          legacyEntries.map((entry) => entry.name)
        )
      )
      const hasMeta =
        (await this.fileSystem.exists(placeholder.path)) &&
        Boolean(await this.readVaultIdentityMeta(placeholder.path))
      const hasLegacy = await vaultDirectoryHasLegacyContent(
        this.fileSystem,
        rootDir,
        placeholder.name
      )
      if (!inLegacy && !hasMeta && !hasLegacy) {
        this._vaults = []
        changed = true
      }
    }

    for (const rawName of candidateNames) {
      const validated = validateVaultName(rawName)
      if (!validated.ok) continue
      const name = validated.name
      if (ROOT_VAULT_SKIP_DIR_NAMES.has(name)) continue
      if (
        findConflictingVaultName(
          name,
          this._vaults.map((v) => v.name)
        )
      ) {
        continue
      }
      const vaultPath = path.join(rootDir, sanitizeVaultDirectoryName(name))
      const meta = (await this.fileSystem.exists(vaultPath))
        ? await this.readVaultIdentityMeta(vaultPath)
        : null
      if (meta?.id && this._vaults.some((v) => v.id === meta.id)) {
        continue
      }
      const legacy = legacyEntries.find((entry) => entry.name === name)
      const createdAt =
        meta?.createdAt && !Number.isNaN(Date.parse(meta.createdAt))
          ? new Date(meta.createdAt)
          : legacy?.createdAt
            ? parseRegistryTimestamp(legacy.createdAt, now)
            : now
      const lastAccessedAt = legacy?.lastAccessedAt
        ? parseRegistryTimestamp(legacy.lastAccessedAt, new Date(0))
        : new Date(0)
      this._vaults.push({
        id: meta?.id ?? deriveLegacyVaultId(name),
        name,
        path: vaultPath,
        createdAt,
        lastAccessedAt
      })
      changed = true
    }

    return changed
  }

  public async syncRegistryWithDisk(): Promise<string[]> {
    return this.runSerializedRegistryOp(() => this.syncRegistryWithDiskInternal())
  }

  private async syncRegistryWithDiskInternal(options?: {
    adoptUnregistered?: boolean
  }): Promise<string[]> {
    const rootDir = await this.pathService.getRootDirectory()
    const registryFile = path.join(rootDir, 'vault_registry.json')
    const adoptUnregistered =
      options?.adoptUnregistered ?? !(await this.hasStrictRegistryMarker(rootDir))
    const diskNames = await listDiskVaultFolderNames(this.fileSystem, rootDir)
    const added: string[] = []
    let dirty = false

    const beforeCount = this._vaults.length
    this._vaults = this._vaults.filter((v) => !ROOT_VAULT_SKIP_DIR_NAMES.has(v.name.trim()))
    if (this._vaults.length !== beforeCount) {
      dirty = true
    }

    for (const diskName of diskNames) {
      if (this.registryCoversDiskFolder(diskName)) continue

      const diskPath = path.join(rootDir, diskName)
      const meta = await this.readVaultIdentityMeta(diskPath)
      if (meta?.id) {
        const existing = this._vaults.find((v) => v.id === meta.id)
        if (existing) {
          const validated = validateVaultName(diskName)
          const nextName = validated.ok ? validated.name : diskName
          const nextPath = await this.pathService.getVaultDirectory(nextName)
          if (
            existing.name !== nextName ||
            normalizeRegistryPath(existing.path) !== normalizeRegistryPath(nextPath)
          ) {
            existing.name = nextName
            existing.path = nextPath
            dirty = true
          }
          await this.writeVaultIdentityMeta(existing)
          continue
        }
      }

      // 严格白名单模式：未在注册表登记且未命中已有 vault.json ID 的陌生目录一律跳过，不收编也不写入 .baishou/vault.json
      if (!adoptUnregistered) {
        continue
      }

      const result = validateVaultName(diskName)
      if (!result.ok) continue
      if (
        findConflictingVaultName(
          result.name,
          this._vaults.map((v) => v.name)
        )
      ) {
        continue
      }

      await this.addNewVault(result.name, { touchAccess: false, idMode: 'legacy' })
      added.push(result.name)
      dirty = true
    }

    if (await this.ensureAllVaultIdentities()) {
      dirty = true
    }

    if (dirty) {
      await this.saveRegistry(registryFile)
    }

    return added
  }

  public async discoverUnregisteredDiskVaults(): Promise<UnregisteredDiskVaultCandidate[]> {
    const rootDir = await this.pathService.getRootDirectory()
    const diskNames = await listDiskVaultFolderNames(this.fileSystem, rootDir)
    const candidates: UnregisteredDiskVaultCandidate[] = []

    for (const diskName of diskNames) {
      if (this.registryCoversDiskFolder(diskName)) continue
      const validated = validateVaultName(diskName)
      if (!validated.ok) continue
      if (
        findConflictingVaultName(
          validated.name,
          this._vaults.map((v) => v.name)
        )
      ) {
        continue
      }
      const diskPath = path.join(rootDir, diskName)
      const meta = await this.readVaultIdentityMeta(diskPath)
      if (meta?.id && this._vaults.some((v) => v.id === meta.id)) {
        continue
      }
      const hasLegacyContent = await vaultDirectoryHasLegacyContent(
        this.fileSystem,
        rootDir,
        diskName
      )
      candidates.push({
        name: validated.name,
        hasVaultMeta: Boolean(meta?.id),
        hasLegacyContent
      })
    }

    candidates.sort((a, b) => {
      const scoreA = (a.hasVaultMeta ? 2 : 0) + (a.hasLegacyContent ? 1 : 0)
      const scoreB = (b.hasVaultMeta ? 2 : 0) + (b.hasLegacyContent ? 1 : 0)
      if (scoreA !== scoreB) return scoreB - scoreA
      return a.name.localeCompare(b.name)
    })

    return candidates
  }

  public async importDiskVaultFolders(folderNames: readonly string[]): Promise<string[]> {
    return this.runSerializedRegistryOp(async () => {
      const rootDir = await this.pathService.getRootDirectory()
      const registryFile = path.join(rootDir, 'vault_registry.json')
      const imported: string[] = []

      for (const rawName of folderNames) {
        const validated = validateVaultName(rawName)
        if (!validated.ok) continue
        const name = validated.name
        if (
          findConflictingVaultName(
            name,
            this._vaults.map((v) => v.name)
          )
        ) {
          continue
        }
        const diskPath = path.join(rootDir, sanitizeVaultDirectoryName(name))
        if (!(await this.fileSystem.exists(diskPath))) continue
        const meta = await this.readVaultIdentityMeta(diskPath)
        if (meta?.id && this._vaults.some((v) => v.id === meta.id)) {
          continue
        }
        await this.addNewVault(name, { touchAccess: false, idMode: 'legacy' })
        imported.push(name)
      }

      if (imported.length > 0) {
        await this.saveRegistry(registryFile)
      }

      return imported
    })
  }

  public async ensureVaultsRegistered(vaultNames: Iterable<string>): Promise<string[]> {
    return this.runSerializedRegistryOp(async () => {
      const rootDir = await this.pathService.getRootDirectory()
      const registryFile = path.join(rootDir, 'vault_registry.json')
      const added: string[] = []
      let registryDirty = false

      for (const rawName of vaultNames) {
        const result = validateVaultName(rawName)
        if (!result.ok) continue
        const name = result.name
        if (name.startsWith('.') || ROOT_VAULT_SKIP_DIR_NAMES.has(name)) continue

        const vaultPath = await this.pathService.getVaultDirectory(name)
        const existingMeta = (await this.fileSystem.exists(vaultPath))
          ? await this.readVaultIdentityMeta(vaultPath)
          : null

        // 大小写 / 消毒目录撞名一律视为已覆盖，避免二次登记共用同一磁盘目录；
        // 若远端已落盘合法 `.baishou/vault.json`，优先将其真实 ID 对齐进注册表（不覆写磁盘 vault.json）。
        const conflict = findConflictingVaultName(
          name,
          this._vaults.map((v) => v.name)
        )
        if (conflict) {
          if (existingMeta?.id) {
            const existingVault = this._vaults.find((v) => v.name === conflict.existing)
            if (
              existingVault &&
              existingVault.id !== existingMeta.id &&
              !this._vaults.some((v) => v.id === existingMeta.id && v.name !== existingVault.name)
            ) {
              const wasActive = this._activeVaultId === existingVault.id
              existingVault.id = existingMeta.id
              if (existingMeta.createdAt && !Number.isNaN(Date.parse(existingMeta.createdAt))) {
                existingVault.createdAt = new Date(existingMeta.createdAt)
              }
              if (wasActive) {
                await this.persistActiveVaultId(existingMeta.id)
              }
              registryDirty = true
            }
          }
          continue
        }

        // 若磁盘 `.baishou/vault.json` ID 已被注册表中另一小窝占用（如改名残留），跳过防重复 ID
        if (existingMeta?.id && this._vaults.some((v) => v.id === existingMeta.id)) {
          continue
        }

        await this.addNewVault(name, {
          touchAccess: false,
          idMode: 'legacy',
          writeIdentityMeta: false
        })
        added.push(name)
      }

      if (added.length > 0 || registryDirty) {
        await this.saveRegistry(registryFile)
      }

      return added
    })
  }

  public async pruneOrphanRegistryVaults(
    manifestVaultScopes: ReadonlySet<string>,
    diskVaultNames: readonly string[]
  ): Promise<string[]> {
    return this.runSerializedRegistryOp(async () => {
      const activeName = this.getActiveVault()?.name ?? null
      const removed: string[] = []
      const kept: VaultInfo[] = []

      for (const vault of this._vaults) {
        const onDisk = diskVaultNames.some((diskName) =>
          this.vaultMatchesDiskFolder(vault, diskName)
        )
        const hasSyncData = manifestVaultScopes.has(vault.name)
        const isActive = vault.name === activeName
        if (isActive || onDisk || hasSyncData) {
          kept.push(vault)
        } else {
          removed.push(vault.name)
        }
      }

      if (removed.length === 0) return []

      this._vaults = kept
      if (this._vaults.length === 0) {
        const personalPath = await this.pathService.getVaultDirectory('Personal')
        const personal: VaultInfo = {
          id: deriveLegacyVaultId('Personal'),
          name: 'Personal',
          path: personalPath,
          createdAt: new Date(),
          lastAccessedAt: new Date()
        }
        this._vaults.push(personal)
        await this.writeVaultIdentityMeta(personal)
      }

      const rootDir = await this.pathService.getRootDirectory()
      await this.saveRegistry(path.join(rootDir, 'vault_registry.json'))
      return removed
    })
  }
}
