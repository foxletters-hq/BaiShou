import { describe, expect, it } from 'vitest'
import { EMBEDDING_MIGRATION_STATE_KEY, LEGACY_UPGRADE_RAG_NOTICE_COUNT_KEY } from '@baishou/shared'
import {
  SETTINGS_SYNC_EXCLUDED_KEYS,
  groupSettingsByDomainFile,
  isExcludedSettingsSyncKey,
  shouldApplyDiskSettingsKey
} from '../settings-domain.util'

describe('shouldApplyDiskSettingsKey', () => {
  it('applies disk when sqlite has no entry', () => {
    expect(shouldApplyDiskSettingsKey(1000, null)).toBe(true)
  })

  it('applies disk when disk file is newer than sqlite', () => {
    const sqliteUpdatedAt = new Date('2026-06-16T10:00:00.000Z')
    expect(shouldApplyDiskSettingsKey(sqliteUpdatedAt.getTime() + 1000, sqliteUpdatedAt)).toBe(true)
  })

  it('skips disk when sqlite is newer than disk file', () => {
    const sqliteUpdatedAt = new Date('2026-06-16T12:00:00.000Z')
    expect(shouldApplyDiskSettingsKey(sqliteUpdatedAt.getTime() - 1000, sqliteUpdatedAt)).toBe(
      false
    )
  })
})

describe('groupSettingsByDomainFile', () => {
  it('excludes device-local vector migration state and strips transient embed and legacy telemetry fields', () => {
    const grouped = groupSettingsByDomainFile({
      [EMBEDDING_MIGRATION_STATE_KEY]: { status: 'running', updatedAt: 12345 },
      [LEGACY_UPGRADE_RAG_NOTICE_COUNT_KEY]: 2,
      rag_config: {
        ragEnabled: true,
        ragTopK: 8,
        lastDiaryEmbedFailureAt: 99999,
        lastDiaryEmbedFailureMessage: 'network timeout'
      },
      feature_settings: {
        compressImagesOnInsert: true,
        telemetryEnabled: true,
        telemetryInstallId: '00000000-0000-4000-8000-000000000001',
        telemetryLastPingDate: '2026-11-18'
      },
      settings: {
        language: 'zh',
        telemetryEnabled: false,
        telemetryInstallId: '00000000-0000-4000-8000-000000000002',
        telemetryLastPingDate: '2026-11-18'
      }
    })

    const prefs = grouped['app_preferences.json'] ?? {}
    expect(prefs[EMBEDDING_MIGRATION_STATE_KEY]).toBeUndefined()
    expect(prefs[LEGACY_UPGRADE_RAG_NOTICE_COUNT_KEY]).toBeUndefined()
    expect(prefs.rag_config).toEqual({
      ragEnabled: true,
      ragTopK: 8
    })
    expect(prefs.feature_settings).toEqual({
      compressImagesOnInsert: true
    })
    expect(prefs.settings).toEqual({
      language: 'zh'
    })
  })

  it('excludes internal database migration keys and any __* prefixed keys from cloud sync', () => {
    expect(SETTINGS_SYNC_EXCLUDED_KEYS.has('__agent_fts_rowid_sync_version')).toBe(true)
    expect(SETTINGS_SYNC_EXCLUDED_KEYS.has('__agent_schema_compat_version')).toBe(true)
    expect(isExcludedSettingsSyncKey('__agent_fts_rowid_sync_version')).toBe(true)
    expect(isExcludedSettingsSyncKey('__agent_schema_compat_version')).toBe(true)
    expect(isExcludedSettingsSyncKey('__future_internal_migration_flag')).toBe(true)
    expect(isExcludedSettingsSyncKey('theme')).toBe(false)

    const grouped = groupSettingsByDomainFile({
      __agent_fts_rowid_sync_version: 'v2',
      __agent_schema_compat_version: 'v2',
      __future_internal_flag: { done: true },
      theme: 'light'
    })

    const allEmittedKeys = Object.values(grouped).flatMap((section) => Object.keys(section))
    expect(allEmittedKeys).toEqual(['theme'])
  })
})
