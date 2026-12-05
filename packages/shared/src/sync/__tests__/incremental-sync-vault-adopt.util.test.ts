import { describe, expect, it } from 'vitest'
import {
  DEFAULT_PLACEHOLDER_VAULT_NAME,
  ROOT_VAULT_SKIP_DIR_NAMES,
  extractDownloadedRemoteVaultNames,
  extractDownloadedRemoteVaultStats,
  hasDownloadedBusinessFilesForVault,
  selectAutoSwitchVaultAfterIncrementalSync
} from '../incremental-sync-vault-adopt.util'

describe('incremental-sync-vault-adopt.util', () => {
  it('extracts valid top-level remote vault names and filters root files, hidden dirs and reserved dirs', () => {
    const downloaded = [
      'vault_registry.json',
      'readme.md',
      '.baishou/settings/app_preferences.json',
      '.agents/skills/demo/SKILL.md',
      '.git/HEAD',
      '__root__/misc.json',
      '__unknown__/orphan.md',
      'AI/skills/writer/SKILL.md',
      'Journals/2026/11/2026-11-28.md',
      'config/legacy.json',
      'assistant_avatars/a.png',
      'Personal3985/.baishou/vault.json',
      'Personal3985/Journals/2026/11/2026-11-28.md',
      'Personal3985\\Sessions\\sess-1.json',
      'Work/Journals/2026/11/2026-11-27.md'
    ]

    expect(extractDownloadedRemoteVaultNames(downloaded)).toEqual(['Personal3985', 'Work'])
    expect(extractDownloadedRemoteVaultStats(downloaded)).toEqual([
      { vaultName: 'Personal3985', totalFiles: 3, businessFiles: 2 },
      { vaultName: 'Work', totalFiles: 1, businessFiles: 1 }
    ])
  })

  it('ignores every directory listed in ROOT_VAULT_SKIP_DIR_NAMES', () => {
    const skippedPaths = [...ROOT_VAULT_SKIP_DIR_NAMES].map((dir) => `${dir}/sample.txt`)
    expect(extractDownloadedRemoteVaultNames(skippedPaths)).toEqual([])
  })

  it('distinguishes business files from hidden vault metadata files', () => {
    const metaOnly = ['Personal/.baishou/vault.json', 'Personal/.git/HEAD']
    expect(hasDownloadedBusinessFilesForVault(metaOnly, 'Personal')).toBe(false)

    const withJournal = [...metaOnly, 'Personal/Journals/2026/11/2026-11-28.md']
    expect(hasDownloadedBusinessFilesForVault(withJournal, 'Personal')).toBe(true)
    expect(hasDownloadedBusinessFilesForVault(withJournal, 'personal')).toBe(true)
  })

  it('selects the newly registered remote vault with the most downloaded files when Personal is an empty placeholder', () => {
    const downloaded = [
      'Personal3985/.baishou/vault.json',
      'Personal3985/Journals/2026/11/2026-11-28.md',
      'Personal3985/Journals/2026/11/2026-11-27.md',
      'Personal3985/Sessions/s1.json',
      'SideNotes/Journals/2026/11/2026-11-20.md',
      'EmptyRemote/.baishou/vault.json'
    ]

    const target = selectAutoSwitchVaultAfterIncrementalSync({
      activeVaultName: DEFAULT_PLACEHOLDER_VAULT_NAME,
      newlyRegisteredVaults: ['SideNotes', 'Personal3985', 'EmptyRemote'],
      downloadedPaths: downloaded,
      isActiveVaultEmptyPlaceholder: true
    })

    expect(target).toBe('Personal3985')
  })

  it('refuses to auto-switch when any safety condition is not met', () => {
    const baseDownloaded = [
      'Personal3985/.baishou/vault.json',
      'Personal3985/Journals/2026/11/2026-11-28.md'
    ]

    // 1. 当前活跃小窝不是默认 Personal
    expect(
      selectAutoSwitchVaultAfterIncrementalSync({
        activeVaultName: 'Work',
        newlyRegisteredVaults: ['Personal3985'],
        downloadedPaths: baseDownloaded,
        isActiveVaultEmptyPlaceholder: true
      })
    ).toBeNull()

    // 2. 当前 Personal 非空（已有本地日记或会话消息）
    expect(
      selectAutoSwitchVaultAfterIncrementalSync({
        activeVaultName: 'Personal',
        newlyRegisteredVaults: ['Personal3985'],
        downloadedPaths: baseDownloaded,
        isActiveVaultEmptyPlaceholder: false
      })
    ).toBeNull()

    // 3. 本次同步没有新注册任何远端小窝
    expect(
      selectAutoSwitchVaultAfterIncrementalSync({
        activeVaultName: 'Personal',
        newlyRegisteredVaults: [],
        downloadedPaths: baseDownloaded,
        isActiveVaultEmptyPlaceholder: true
      })
    ).toBeNull()

    // 4. 本次下载包含归属 Personal/ 的业务文件
    expect(
      selectAutoSwitchVaultAfterIncrementalSync({
        activeVaultName: 'Personal',
        newlyRegisteredVaults: ['Personal3985'],
        downloadedPaths: [...baseDownloaded, 'Personal/Journals/2026/11/2026-11-28.md'],
        isActiveVaultEmptyPlaceholder: true
      })
    ).toBeNull()

    // 5. 新注册小窝仅下载了 .baishou/vault.json 元数据，无任何业务文件
    expect(
      selectAutoSwitchVaultAfterIncrementalSync({
        activeVaultName: 'Personal',
        newlyRegisteredVaults: ['EmptyRemote'],
        downloadedPaths: ['EmptyRemote/.baishou/vault.json'],
        isActiveVaultEmptyPlaceholder: true
      })
    ).toBeNull()
  })

  it('allows auto-switch when Personal only received hidden metadata while remote vault received business files', () => {
    const target = selectAutoSwitchVaultAfterIncrementalSync({
      activeVaultName: 'Personal',
      newlyRegisteredVaults: ['Personal3985'],
      downloadedPaths: [
        'Personal/.baishou/vault.json',
        'Personal3985/.baishou/vault.json',
        'Personal3985/Journals/2026/11/2026-11-28.md'
      ],
      isActiveVaultEmptyPlaceholder: true
    })
    expect(target).toBe('Personal3985')
  })
})
