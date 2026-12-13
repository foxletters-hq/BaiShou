import { describe, expect, it } from 'vitest'
import type { BaiShouCloudSyncFileItemDto } from '../baishou-cloud-sync.util'
import {
  buildHistoryMonthCalendarCells,
  buildVaultDiaryHistoryIndex,
  collectAvailableHistoryMonths,
  isRecoverableCloudDiarySyncFile,
  parseCloudDiaryRelPath
} from '../baishou-cloud-diary-history-index.util'

function makeCloudFile(
  partial: Partial<BaiShouCloudSyncFileItemDto> & Pick<BaiShouCloudSyncFileItemDto, 'filePath'>
): BaiShouCloudSyncFileItemDto {
  const filename = partial.filename ?? partial.filePath.split('/').pop() ?? partial.filePath
  return {
    filePath: partial.filePath,
    filename,
    size: partial.size ?? 512,
    contentSha256: partial.contentSha256 ?? 'sha256-sample',
    encryptionIvHex: partial.encryptionIvHex ?? '00112233445566778899aabb',
    clientContentHash: partial.clientContentHash ?? null,
    clientMtimeMs: partial.clientMtimeMs ?? null,
    revision: partial.revision ?? 1,
    changedAtHeadRevision: partial.changedAtHeadRevision ?? partial.revision ?? 1,
    isDeleted: partial.isDeleted ?? false,
    ...(partial.hasArchivedVersions !== undefined
      ? { hasArchivedVersions: partial.hasArchivedVersions }
      : {}),
    lastModified: partial.lastModified ?? '2026-11-20T08:00:00.000Z'
  }
}

describe('baishou-cloud-diary-history-index.util', () => {
  it('parses standard YYYY-MM-DD and YYYY/MM-DD diary paths and skips non-diary files', () => {
    expect(parseCloudDiaryRelPath('Personal/Journals/2026/11/2026-11-23.md')).toEqual({
      relPath: 'Personal/Journals/2026/11/2026-11-23.md',
      vaultDirName: 'Personal',
      dateKey: '2026-11-23',
      displayName: '2026-11-23.md'
    })

    expect(parseCloudDiaryRelPath('Work/Journals/2026/11-08.md')).toEqual({
      relPath: 'Work/Journals/2026/11-08.md',
      vaultDirName: 'Work',
      dateKey: '2026-11-08',
      displayName: '11-08.md'
    })

    // Non-dated stray .md or overflow invalid calendar date yields dateKey: null
    expect(parseCloudDiaryRelPath('Personal/Journals/test.md')?.dateKey).toBeNull()
    expect(parseCloudDiaryRelPath('Personal/Journals/2026/02/2026-02-31.md')?.dateKey).toBeNull()

    expect(parseCloudDiaryRelPath('.baishou/settings/sync.json')).toBeNull()
    expect(parseCloudDiaryRelPath('Personal/Attachments/photo.png')).toBeNull()
  })

  it('groups by vault with active vault first, preserves deleted cloud entries, and merges local history accurately', () => {
    const groups = buildVaultDiaryHistoryIndex({
      cloudFiles: [
        makeCloudFile({
          filePath: 'Personal/Journals/2026/11/2026-11-20.md',
          revision: 3,
          lastModified: '2026-11-20T10:00:00.000Z'
        }),
        makeCloudFile({
          filePath: 'Personal/Journals/2026/11/2026-11-18.md',
          revision: 2,
          isDeleted: true,
          lastModified: '2026-11-19T12:00:00.000Z'
        }),
        makeCloudFile({
          filePath: 'Work/Journals/2026/10/2026-10-05.md',
          revision: 4,
          lastModified: '2026-10-05T18:00:00.000Z'
        })
      ],
      localHistoryItems: [
        {
          vaultKey: 'vault-personal-id',
          dateKey: '2026-11-20',
          lastModified: '2026-11-20T11:00:00.000Z',
          snapshotCount: 2
        },
        {
          // Local-only deleted diary (not yet synced to cloud)
          vaultKey: 'vault-personal-id',
          dateKey: '2026-11-22',
          lastModified: '2026-11-22T09:30:00.000Z',
          snapshotCount: 1
        },
        {
          // Raw directory segment key with matching disk file should remain active (not false-positive deleted)
          vaultKey: 'Work',
          dateKey: '2026-10-06',
          lastModified: '2026-10-06T09:30:00.000Z',
          snapshotCount: 1
        }
      ],
      localVaults: [
        { id: 'vault-personal-id', name: '个人小窝', dirName: 'Personal' },
        { id: 'vault-work-id', name: '工作笔记', dirName: 'Work' }
      ],
      activeVaultName: '工作笔记',
      existingLocalDiaryKeys: new Set(['vault-personal-id::2026-11-20', 'Work::2026-10-06'])
    })

    // Active vault ("工作笔记") comes first even though "个人小窝" has more entries
    expect(groups.map((g) => g.vaultName)).toEqual(['工作笔记', '个人小窝'])

    const workGroup = groups[0]!
    expect(workGroup.totalCount).toBe(2)
    expect(workGroup.deletedCount).toBe(0)
    expect(workGroup.entries.map((e) => e.dateKey)).toEqual(['2026-10-06', '2026-10-05'])
    expect(workGroup.entries[0]?.isDeleted).toBe(false)

    const personalGroup = groups[1]!
    expect(personalGroup.totalCount).toBe(3)
    expect(personalGroup.deletedCount).toBe(2)
    expect(personalGroup.entries.map((e) => e.dateKey)).toEqual([
      '2026-11-22',
      '2026-11-20',
      '2026-11-18'
    ])

    const localOnlyDeleted = personalGroup.entries[0]!
    expect(localOnlyDeleted.isDeleted).toBe(true)
    expect(localOnlyDeleted.hasLocal).toBe(true)
    expect(localOnlyDeleted.hasCloud).toBe(false)
    expect(localOnlyDeleted.relPath).toBe('Personal/Journals/2026/11/2026-11-22.md')

    const mergedActive = personalGroup.entries[1]!
    expect(mergedActive.isDeleted).toBe(false)
    expect(mergedActive.hasCloud).toBe(true)
    expect(mergedActive.hasLocal).toBe(true)
    expect(mergedActive.localSnapshotCount).toBe(2)

    const cloudDeleted = personalGroup.entries[2]!
    expect(cloudDeleted.isDeleted).toBe(true)
    expect(cloudDeleted.hasCloud).toBe(true)
  })

  it('collects unique sorted months and builds 7-column aligned calendar cells', () => {
    const groups = buildVaultDiaryHistoryIndex({
      cloudFiles: [
        makeCloudFile({ filePath: 'Personal/Journals/2026/11/2026-11-01.md' }),
        makeCloudFile({
          filePath: 'Personal/Journals/2026/11/2026-11-15.md',
          isDeleted: true
        }),
        makeCloudFile({ filePath: 'Personal/Journals/2026/09/2026-09-30.md' })
      ]
    })
    const entries = groups[0]!.entries

    expect(collectAvailableHistoryMonths(entries)).toEqual(['2026-11', '2026-09'])

    const cells = buildHistoryMonthCalendarCells(2026, 11, entries)
    expect(cells.length % 7).toBe(0)
    const nov1 = cells.find((c) => c.dateKey === '2026-11-01')
    const nov15 = cells.find((c) => c.dateKey === '2026-11-15')
    const nov2 = cells.find((c) => c.dateKey === '2026-11-02')
    expect(nov1?.entry?.isDeleted).toBe(false)
    expect(nov15?.entry?.isDeleted).toBe(true)
    expect(nov2?.entry).toBeNull()
  })

  it('filters out empty deleted cloud tombstones while preserving local-backed or archived deleted entries', () => {
    expect(
      isRecoverableCloudDiarySyncFile({
        filePath: 'Personal/Journals/2026/11/2026-11-01.md',
        isDeleted: true,
        hasArchivedVersions: false
      })
    ).toBe(false)
    expect(
      isRecoverableCloudDiarySyncFile({
        filePath: 'Personal/Journals/2026/11/2026-11-01.md',
        isDeleted: true,
        hasArchivedVersions: true
      })
    ).toBe(true)
    expect(
      isRecoverableCloudDiarySyncFile({
        filePath: 'Personal/Journals/2026/11/2026-11-01.md',
        isDeleted: true
      })
    ).toBe(true)
    expect(
      isRecoverableCloudDiarySyncFile({
        filePath: 'Personal/Attachments/cover.png',
        isDeleted: false,
        hasArchivedVersions: true
      })
    ).toBe(false)

    const groups = buildVaultDiaryHistoryIndex({
      cloudFiles: [
        // (a) Deleted vault with ONLY empty cloud tombstones -> entire empty vault group omitted
        makeCloudFile({
          filePath: 'vault-demo/Journals/2026/11/2026-11-01.md',
          isDeleted: true,
          hasArchivedVersions: false
        }),
        // (a) Empty cloud tombstone without local snapshots in Personal -> omitted
        makeCloudFile({
          filePath: 'Personal/Journals/2026/11/2026-11-02.md',
          isDeleted: true,
          hasArchivedVersions: false
        }),
        // (b) Empty cloud tombstone WITH local snapshots -> kept as local-only recoverable deleted entry
        makeCloudFile({
          filePath: 'Personal/Journals/2026/11/2026-11-03.md',
          isDeleted: true,
          hasArchivedVersions: false
        }),
        // (c) Deleted cloud entry with archived versions -> kept
        makeCloudFile({
          filePath: 'Personal/Journals/2026/11/2026-11-04.md',
          isDeleted: true,
          hasArchivedVersions: true
        }),
        // (c) Legacy server response where hasArchivedVersions is undefined -> kept
        makeCloudFile({
          filePath: 'Personal/Journals/2026/11/2026-11-05.md',
          isDeleted: true,
          hasArchivedVersions: undefined
        })
      ],
      localHistoryItems: [
        {
          vaultKey: 'Personal',
          dateKey: '2026-11-03',
          lastModified: '2026-11-03T12:00:00.000Z',
          snapshotCount: 2
        }
      ]
    })

    expect(groups.map((g) => g.vaultName)).toEqual(['Personal'])

    const personalGroup = groups[0]!
    expect(personalGroup.totalCount).toBe(3)
    expect(personalGroup.deletedCount).toBe(3)
    expect(personalGroup.entries.map((e) => e.dateKey)).toEqual([
      '2026-11-05',
      '2026-11-04',
      '2026-11-03'
    ])

    const legacyDeleted = personalGroup.entries.find((e) => e.dateKey === '2026-11-05')!
    expect(legacyDeleted).toMatchObject({
      isDeleted: true,
      hasCloud: true,
      hasLocal: false
    })

    const archivedDeleted = personalGroup.entries.find((e) => e.dateKey === '2026-11-04')!
    expect(archivedDeleted).toMatchObject({
      isDeleted: true,
      hasCloud: true,
      hasLocal: false
    })

    const localBackedDeleted = personalGroup.entries.find((e) => e.dateKey === '2026-11-03')!
    expect(localBackedDeleted).toMatchObject({
      isDeleted: true,
      hasCloud: false,
      hasLocal: true,
      localSnapshotCount: 2
    })
  })

  it('rejects undated stray .md and invalid calendar dates while preserving legacy 1970-01-01 local snapshots for cleanup', () => {
    expect(
      isRecoverableCloudDiarySyncFile({
        filePath: 'Personal/Journals/test.md',
        isDeleted: false,
        hasArchivedVersions: true
      })
    ).toBe(false)
    expect(
      isRecoverableCloudDiarySyncFile({
        filePath: 'Personal/Journals/2026/02/2026-02-31.md',
        isDeleted: false,
        hasArchivedVersions: true
      })
    ).toBe(false)
    expect(
      isRecoverableCloudDiarySyncFile({
        filePath: 'Personal/Journals/2024/02/2024-02-29.md',
        isDeleted: false
      })
    ).toBe(true)

    const groups = buildVaultDiaryHistoryIndex({
      cloudFiles: [
        makeCloudFile({
          filePath: 'Personal/Journals/test.md',
          isDeleted: false,
          hasArchivedVersions: true
        }),
        makeCloudFile({
          filePath: 'Personal/Journals/2026/02/2026-02-31.md',
          isDeleted: true,
          hasArchivedVersions: true
        }),
        makeCloudFile({
          filePath: 'Personal/Journals/2026/11/2026-11-27.md',
          isDeleted: false
        })
      ],
      localHistoryItems: [
        {
          vaultKey: 'Personal',
          dateKey: '2026-02-31',
          lastModified: '2026-02-28T10:00:00.000Z',
          snapshotCount: 1
        },
        {
          vaultKey: 'Personal',
          dateKey: '1970-01-01',
          lastModified: '2026-11-26T10:00:00.000Z',
          snapshotCount: 1
        }
      ],
      existingLocalDiaryKeys: new Set(['Personal::2026-11-27'])
    })

    expect(groups).toHaveLength(1)
    const entries = groups[0]!.entries
    expect(entries.map((e) => e.dateKey)).toEqual(['2026-11-27', '1970-01-01'])

    const legacyEpoch = entries.find((e) => e.dateKey === '1970-01-01')!
    expect(legacyEpoch).toMatchObject({
      isDeleted: true,
      hasLocal: true,
      hasCloud: false,
      localSnapshotCount: 1
    })
  })

  it('excludes foreign local diary snapshots outside current localVaults and cloudFiles when restrictLocalHistoryToKnownVaults is enabled', () => {
    const groups = buildVaultDiaryHistoryIndex({
      cloudFiles: [
        makeCloudFile({
          filePath: 'Personal/Journals/2026/12/2026-12-01.md',
          revision: 2
        }),
        makeCloudFile({
          filePath: 'ArchivedCloudVault/Journals/2026/11/2026-11-10.md',
          isDeleted: true,
          hasArchivedVersions: true
        })
      ],
      localVaults: [{ id: 'vlt_current_personal', name: 'Personal', dirName: 'Personal' }],
      localHistoryItems: [
        {
          vaultKey: 'vlt_current_personal',
          dateKey: '2026-12-01',
          lastModified: '2026-12-01T08:00:00.000Z',
          snapshotCount: 2
        },
        {
          vaultKey: 'ArchivedCloudVault',
          dateKey: '2026-11-10',
          lastModified: '2026-11-10T08:00:00.000Z',
          snapshotCount: 1
        },
        {
          // Foreign vault snapshot from another storage root / previous cloud account on the same machine
          vaultKey: 'vlt_foreign_other_account',
          dateKey: '2026-10-05',
          lastModified: '2026-10-05T08:00:00.000Z',
          snapshotCount: 4
        }
      ],
      activeVaultName: 'Personal',
      existingLocalDiaryKeys: new Set(['vlt_current_personal::2026-12-01']),
      restrictLocalHistoryToKnownVaults: true
    })

    expect(groups.map((g) => g.vaultName)).toEqual(['Personal', 'ArchivedCloudVault'])
    expect(groups.some((g) => g.vaultKey === 'vlt_foreign_other_account')).toBe(false)
    expect(groups[1]?.entries[0]).toMatchObject({
      dateKey: '2026-11-10',
      hasCloud: true,
      hasLocal: true,
      isDeleted: true
    })
  })
})
