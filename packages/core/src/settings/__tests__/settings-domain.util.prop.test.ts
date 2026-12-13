import { describe, expect, it } from 'vitest'
import * as fc from 'fast-check'
import { getPbtParams } from '../../__tests__/pbt.helper'
import {
  SETTINGS_SYNC_EXCLUDED_KEYS,
  groupSettingsByDomainFile,
  isExcludedSettingsSyncKey
} from '../settings-domain.util'

const excludedKeysList = [...SETTINGS_SYNC_EXCLUDED_KEYS]

/** 任意 `__*` 内部系统/迁移键生成器（覆盖 ASCII、Unicode、数字与符号后缀） */
const internalPrefixedKeyArb = fc
  .string({ minLength: 0, maxLength: 48 })
  .map((suffix) => `__${suffix}`)

/** 保证非排除、非 `__*`、且非 Object 原型保留字的普通设置键 */
const normalSyncKeyArb = fc
  .string({ minLength: 1, maxLength: 32 })
  .filter(
    (key) =>
      !key.startsWith('__') &&
      !SETTINGS_SYNC_EXCLUDED_KEYS.has(key) &&
      key !== 'constructor' &&
      key !== 'prototype' &&
      key !== 'toString' &&
      key !== 'valueOf'
  )

const safeJsonLeafArb = fc.oneof(
  fc.string({ maxLength: 32 }),
  fc.integer({ min: -10000, max: 10000 }),
  fc.boolean(),
  fc.constant(null)
)

describe('settings-domain.util property tests (fast-check)', () => {
  it('isExcludedSettingsSyncKey always returns true for arbitrary __* internal keys and explicit exclusions', () => {
    fc.assert(
      fc.property(fc.oneof(internalPrefixedKeyArb, fc.constantFrom(...excludedKeysList)), (key) => {
        expect(isExcludedSettingsSyncKey(key)).toBe(true)
      }),
      getPbtParams({ numRuns: 200 })
    )
  })

  it('groupSettingsByDomainFile never leaks any __* internal key or SETTINGS_SYNC_EXCLUDED_KEYS into any domain file', () => {
    const entryArb = fc.oneof(
      fc.tuple(internalPrefixedKeyArb, safeJsonLeafArb),
      fc.tuple(fc.constantFrom(...excludedKeysList), safeJsonLeafArb),
      fc.tuple(normalSyncKeyArb, safeJsonLeafArb)
    )

    fc.assert(
      fc.property(fc.array(entryArb, { minLength: 0, maxLength: 40 }), (entries) => {
        const input: Record<string, unknown> = Object.create(null)
        const expectedSyncKeys = new Set<string>()

        for (const [key, value] of entries) {
          input[key] = value
          if (isExcludedSettingsSyncKey(key)) {
            expectedSyncKeys.delete(key)
          } else {
            expectedSyncKeys.add(key)
          }
        }

        const grouped = groupSettingsByDomainFile(input)
        const emittedKeys = new Set<string>()
        for (const section of Object.values(grouped)) {
          for (const key of Object.keys(section)) {
            expect(key.startsWith('__')).toBe(false)
            expect(SETTINGS_SYNC_EXCLUDED_KEYS.has(key)).toBe(false)
            expect(isExcludedSettingsSyncKey(key)).toBe(false)
            emittedKeys.add(key)
          }
        }

        // 所有非排除键都必须无损保留在对应域文件中
        expect(emittedKeys).toEqual(expectedSyncKeys)
      }),
      getPbtParams({ numRuns: 150 })
    )
  })

  it('groupSettingsByDomainFile always strips transient failure and legacy telemetry fields across arbitrary payloads', () => {
    fc.assert(
      fc.property(
        fc.record({
          ragEnabled: fc.boolean(),
          lastDiaryEmbedFailureAt: fc.integer({ min: 0, max: 9_999_999_999 }),
          lastDiaryEmbedFailureMessage: fc.string({ maxLength: 40 })
        }),
        fc.record({
          compressImagesOnInsert: fc.boolean(),
          telemetryEnabled: fc.boolean(),
          telemetryInstallId: fc.string({ maxLength: 40 }),
          telemetryLastPingDate: fc.string({ maxLength: 20 })
        }),
        fc.record({
          language: fc.constantFrom('zh', 'en'),
          telemetryEnabled: fc.boolean(),
          telemetryInstallId: fc.string({ maxLength: 40 }),
          telemetryLastPingDate: fc.string({ maxLength: 20 })
        }),
        (ragConfig, featureSettings, settings) => {
          const grouped = groupSettingsByDomainFile({
            rag_config: ragConfig,
            feature_settings: featureSettings,
            settings,
            __agent_fts_rowid_sync_version: 'v2',
            __agent_schema_compat_version: 'v2'
          })

          const prefs = grouped['app_preferences.json'] ?? {}
          expect(prefs['__agent_fts_rowid_sync_version']).toBeUndefined()
          expect(prefs['__agent_schema_compat_version']).toBeUndefined()
          expect(prefs.rag_config).toEqual({ ragEnabled: ragConfig.ragEnabled })
          expect(prefs.feature_settings).toEqual({
            compressImagesOnInsert: featureSettings.compressImagesOnInsert
          })
          expect(prefs.settings).toEqual({ language: settings.language })
        }
      ),
      getPbtParams({ numRuns: 100 })
    )
  })
})
