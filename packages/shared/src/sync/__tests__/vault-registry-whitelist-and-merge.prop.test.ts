import * as fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { getPbtParams } from '../../__tests__/pbt.helper'
import { SYNC_MANIFEST_VERSION } from '../../constants/incremental-sync.constants'
import type { ManifestEntry, SyncManifest } from '../../types/version-control.types'
import {
  isPathAllowedBySyncVaultWhitelist,
  shouldIncludeIncrementalSyncFileWithWhitelist,
  shouldScanIncrementalSyncDirectoryWithWhitelist
} from '../../utils/incremental-sync-scan.util'
import { threeWayMerge } from '../three-way-merge'
import {
  mergeVaultRegistryEntries,
  sanitizeVaultRegistryDirName,
  VAULT_REGISTRY_FILENAME,
  type VaultRegistryFileEntry
} from '../vault-registry-merge.util'

const vaultIdArb = fc.constantFrom(
  'vlt_alpha0001',
  'vlt_beta00002',
  'vlt_gamma0003',
  'vlt_delta0004',
  'vlt_epsil0005'
)

const vaultNameArb = fc.constantFrom('Personal', 'Work', 'Journal', 'Study', 'Travel', 'Archive')

const isoTsArb = fc
  .integer({ min: 1_700_000_000_000, max: 1_700_010_000_000 })
  .map((ms) => new Date(ms).toISOString())

const registryEntryArb: fc.Arbitrary<VaultRegistryFileEntry> = fc.record({
  id: vaultIdArb,
  name: vaultNameArb,
  createdAt: isoTsArb,
  lastAccessedAt: isoTsArb
})

const manifestEntryArb: fc.Arbitrary<ManifestEntry> = fc.record({
  hash: fc.constantFrom('h1', 'h2', 'h3'),
  size: fc.integer({ min: 1, max: 10_000 }),
  lastModified: fc.integer({ min: 1_700_000_000_000, max: 1_700_005_000_000 })
})

function makeManifest(files: Record<string, ManifestEntry>): SyncManifest {
  return {
    version: SYNC_MANIFEST_VERSION,
    updatedAt: 1_700_005_000_000,
    deviceId: 'pbt-device',
    files
  }
}

describe('vault_registry merge & sync whitelist (fast-check property-based)', () => {
  it('mergeVaultRegistryEntries is commutative, idempotent, and never collides on directory names', () => {
    fc.assert(
      fc.property(
        fc.array(registryEntryArb, { maxLength: 6 }),
        fc.array(registryEntryArb, { maxLength: 6 }),
        fc.array(registryEntryArb, { maxLength: 4 }),
        (local, remote, ancestor) => {
          const ab = mergeVaultRegistryEntries(local, remote, ancestor)
          const ba = mergeVaultRegistryEntries(remote, local, ancestor)
          expect(ab).toEqual(ba)

          const idem = mergeVaultRegistryEntries(ab, ab, ancestor)
          expect(idem).toEqual(ab)

          const dirKeys = ab.map((e) => sanitizeVaultRegistryDirName(e.name).toLocaleLowerCase())
          expect(new Set(dirKeys).size).toBe(dirKeys.length)
        }
      ),
      getPbtParams({ numRuns: 120 })
    )
  })

  it('mergeVaultRegistryEntries preserves vaults created independently on two offline devices', () => {
    fc.assert(
      fc.property(isoTsArb, isoTsArb, (tsA, tsB) => {
        const ancestor: VaultRegistryFileEntry[] = [
          {
            id: 'vlt_shared0001',
            name: 'Personal',
            createdAt: '2026-01-01T00:00:00.000Z',
            lastAccessedAt: '2026-01-02T00:00:00.000Z'
          }
        ]
        const local: VaultRegistryFileEntry[] = [
          ...ancestor,
          { id: 'vlt_deviceA001', name: 'WorkA', createdAt: tsA, lastAccessedAt: tsA }
        ]
        const remote: VaultRegistryFileEntry[] = [
          ...ancestor,
          { id: 'vlt_deviceB002', name: 'StudyB', createdAt: tsB, lastAccessedAt: tsB }
        ]

        const merged = mergeVaultRegistryEntries(local, remote, ancestor)
        const ids = new Set(merged.map((e) => e.id))
        expect(ids.has('vlt_shared0001')).toBe(true)
        expect(ids.has('vlt_deviceA001')).toBe(true)
        expect(ids.has('vlt_deviceB002')).toBe(true)
      }),
      getPbtParams()
    )
  })

  it('mergeVaultRegistryEntries propagates unilateral delete unless the other side renamed the vault', () => {
    const ancestor: VaultRegistryFileEntry[] = [
      { id: 'vlt_keep0001', name: 'Personal', createdAt: '2026-01-01T00:00:00.000Z' },
      { id: 'vlt_del00002', name: 'OldVault', createdAt: '2026-01-02T00:00:00.000Z' },
      { id: 'vlt_ren00003', name: 'Draft', createdAt: '2026-01-03T00:00:00.000Z' }
    ]
    const local: VaultRegistryFileEntry[] = [
      ancestor[0]!,
      // Deleted OldVault locally; renamed Draft -> DraftRenamed locally
      { ...ancestor[2]!, name: 'DraftRenamed' }
    ]
    const remote: VaultRegistryFileEntry[] = [
      ancestor[0]!,
      ancestor[1]! // Unchanged OldVault
      // Deleted Draft remotely
    ]

    const merged = mergeVaultRegistryEntries(local, remote, ancestor)
    expect(merged.map((e) => e.name).sort()).toEqual(['DraftRenamed', 'Personal'])
  })

  it('mergeVaultRegistryEntries prefers stable vault id and valid createdAt over id-less stub on same directory', () => {
    const stubEntry: VaultRegistryFileEntry = { name: 'Personal', path: '/local' }
    const canonicalEntry: VaultRegistryFileEntry = {
      id: 'vlt_aaaaaaaaaaaaaaaa',
      name: 'Personal',
      path: '/remote/Personal',
      createdAt: '2026-01-01T00:00:00.000Z',
      lastAccessedAt: '2026-01-02T00:00:00.000Z'
    }
    expect(mergeVaultRegistryEntries([stubEntry], [canonicalEntry], [])[0]?.id).toBe(
      'vlt_aaaaaaaaaaaaaaaa'
    )
    expect(mergeVaultRegistryEntries([canonicalEntry], [stubEntry], [])[0]?.id).toBe(
      'vlt_aaaaaaaaaaaaaaaa'
    )
  })

  it('whitelist scan always blocks stray root files and unregistered folders while allowing registered vaults and system settings', () => {
    const strayRootFileArb = fc.constantFrom(
      'notes.txt',
      'backup.zip',
      'photo.jpg',
      'README.md',
      'other_registry.json'
    )
    const strayDirArb = fc.constantFrom('Movies', 'Photos', 'ObsidianVault', 'Downloads', 'Misc')
    const allowedVaultsArb = fc.subarray(['Personal', 'Work', 'Study'], { minLength: 1 })

    fc.assert(
      fc.property(
        allowedVaultsArb,
        strayRootFileArb,
        strayDirArb,
        (allowedVaults, strayFile, strayDir) => {
          expect(
            isPathAllowedBySyncVaultWhitelist(VAULT_REGISTRY_FILENAME, false, allowedVaults)
          ).toBe(true)
          expect(
            shouldIncludeIncrementalSyncFileWithWhitelist(
              'vault_overrides.json',
              '.baishou/settings/vault_overrides.json',
              allowedVaults
            )
          ).toBe(true)
          expect(
            shouldIncludeIncrementalSyncFileWithWhitelist(
              'SKILL.md',
              '.agents/skills/demo/SKILL.md',
              allowedVaults
            )
          ).toBe(true)

          // Stray root files are strictly excluded
          expect(
            shouldIncludeIncrementalSyncFileWithWhitelist(strayFile, strayFile, allowedVaults)
          ).toBe(false)

          // Unregistered top-level folders and their nested files are strictly excluded
          expect(
            shouldScanIncrementalSyncDirectoryWithWhitelist(strayDir, strayDir, allowedVaults)
          ).toBe(false)
          expect(
            shouldIncludeIncrementalSyncFileWithWhitelist(
              'note.md',
              `${strayDir}/Journals/note.md`,
              allowedVaults
            )
          ).toBe(false)

          // Registered vaults remain fully scannable
          for (const v of allowedVaults) {
            expect(shouldScanIncrementalSyncDirectoryWithWhitelist(v, v, allowedVaults)).toBe(true)
            expect(
              shouldIncludeIncrementalSyncFileWithWhitelist(
                '2026-05-01.md',
                `${v}/Journals/2026/05/2026-05-01.md`,
                allowedVaults
              )
            ).toBe(true)
          }
        }
      ),
      getPbtParams({ numRuns: 100 })
    )
  })

  it('threeWayMerge with allowedVaultDirNames never uploads, downloads, or deletes remote for non-whitelisted paths', () => {
    const nonWhitelistedPathArb = fc.constantFrom(
      'loose_root_file.txt',
      'backup_archive.zip',
      'Movies/clip.mp4',
      'UnregisteredFolder/Journals/a.md',
      'Photos/2026/img.png'
    )
    const whitelistedPathArb = fc.constantFrom(
      'vault_registry.json',
      '.baishou/settings/vault_overrides.json',
      '.agents/skills/demo/SKILL.md',
      'Personal/Journals/2026/05/01.md',
      'Work/Sessions/s1.json'
    )
    const allowedVaults = ['Personal', 'Work']

    fc.assert(
      fc.property(
        fc.dictionary(fc.oneof(nonWhitelistedPathArb, whitelistedPathArb), manifestEntryArb, {
          maxKeys: 8
        }),
        fc.dictionary(fc.oneof(nonWhitelistedPathArb, whitelistedPathArb), manifestEntryArb, {
          maxKeys: 8
        }),
        fc.dictionary(fc.oneof(nonWhitelistedPathArb, whitelistedPathArb), manifestEntryArb, {
          maxKeys: 8
        }),
        (localFiles, remoteFiles, ancestorFiles) => {
          const decisions = threeWayMerge(
            makeManifest(localFiles),
            makeManifest(remoteFiles),
            makeManifest(ancestorFiles),
            { allowedVaultDirNames: allowedVaults }
          )

          for (const d of decisions) {
            expect(isPathAllowedBySyncVaultWhitelist(d.filePath, false, allowedVaults)).toBe(true)
          }
        }
      ),
      getPbtParams({ numRuns: 120 })
    )
  })
})
