import * as fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import type { ISqlExecutor } from '@baishou/shared'
import { getPbtParams } from '../../__tests__/pbt.helper'
import { SETTINGS_SYNC_EXCLUDED_KEYS } from '../../settings/settings-domain.util'
import {
  SESSION_FILE_ALIASES_KEY,
  areSessionFileAliasMapsEqual,
  extractVaultFromSessionFileAliasKey,
  loadSessionFileAliases,
  saveSessionFileAliases,
  sessionFileAliasKey
} from '../session-file-alias.util'

const safeVaultArb = fc
  .stringMatching(/^[a-zA-Z0-9_\u4e00-\u9fa5 -]{1,16}$/)
  .filter((s) => s.trim().length > 0 && !s.includes('::'))

const sessionIdArb = fc.stringMatching(/^[a-zA-Z0-9_-]{3,24}$/)

const conflictSuffixArb = fc.constantFrom(
  '',
  ' (conflict)',
  ' (1)',
  ' - copy',
  '_backup_2026',
  '.renamed'
)

function createInMemorySettingsExecutor() {
  const store = new Map<string, string>()
  const sqlExecutor: ISqlExecutor = {
    execute: async (stmt) => {
      const sql = typeof stmt === 'string' ? stmt : stmt.sql
      const args = typeof stmt === 'string' ? [] : (stmt.args ?? [])
      if (/SELECT/i.test(sql)) {
        const key = String(args[0] ?? '')
        const value = store.get(key)
        return { rows: value !== undefined ? [{ value }] : [] }
      }
      if (/INSERT INTO system_settings/i.test(sql)) {
        store.set(String(args[0] ?? ''), String(args[1] ?? ''))
        return { rows: [], rowsAffected: 1 }
      }
      return { rows: [] }
    }
  }
  return { store, sqlExecutor }
}

describe('session-file-alias.util (property-based)', () => {
  it('excludes __session_file_aliases_v1 from settings disk sync', () => {
    expect(SETTINGS_SYNC_EXCLUDED_KEYS.has(SESSION_FILE_ALIASES_KEY)).toBe(true)
  })

  it('round-trips vault prefixes and collapses duplicate whitespace-padded vault names', () => {
    fc.assert(
      fc.property(
        safeVaultArb,
        sessionIdArb,
        conflictSuffixArb,
        fc.stringMatching(/^[ \t]{0,3}$/),
        fc.stringMatching(/^[ \t]{0,3}$/),
        (vault, sessionId, suffix, padLeft, padRight) => {
          const fileId = `${sessionId}${suffix}`
          const canonical = sessionFileAliasKey(vault, fileId)
          const paddedVault = sessionFileAliasKey(`${padLeft}${vault}${padRight}`, fileId)

          expect(paddedVault).toBe(canonical)
          expect(extractVaultFromSessionFileAliasKey(canonical)).toBe(vault.trim())
          expect(canonical.endsWith(`::${fileId}`)).toBe(true)
        }
      ),
      getPbtParams({ numRuns: 120 })
    )
  })

  it('returns empty vault prefix for null/undefined/blank vault names or separator-less keys', () => {
    fc.assert(
      fc.property(
        fc.constantFrom(null, undefined, '', '   ', '\t'),
        sessionIdArb,
        (blankVault, fileId) => {
          const key = sessionFileAliasKey(blankVault, fileId)
          expect(key).toBe(`::${fileId}`)
          expect(extractVaultFromSessionFileAliasKey(key)).toBe('')
          expect(extractVaultFromSessionFileAliasKey(fileId)).toBe('')
        }
      ),
      getPbtParams({ numRuns: 60 })
    )
  })

  it('satisfies reflexive, symmetric, and key-order-independent equality', () => {
    const aliasPairsArb = fc.uniqueArray(
      fc.tuple(safeVaultArb, sessionIdArb, conflictSuffixArb, sessionIdArb),
      {
        selector: ([v, fid, suffix]) => sessionFileAliasKey(v, `${fid}${suffix}`),
        minLength: 0,
        maxLength: 20
      }
    )

    fc.assert(
      fc.property(aliasPairsArb, (entries) => {
        const mapA: Record<string, string> = {}
        const mapB: Record<string, string> = {}

        for (const [v, fid, suffix, actualId] of entries) {
          mapA[sessionFileAliasKey(v, `${fid}${suffix}`)] = actualId
        }
        for (let i = entries.length - 1; i >= 0; i -= 1) {
          const [v, fid, suffix, actualId] = entries[i]!
          mapB[sessionFileAliasKey(v, `${fid}${suffix}`)] = actualId
        }

        expect(areSessionFileAliasMapsEqual(mapA, mapA)).toBe(true)
        expect(areSessionFileAliasMapsEqual(mapA, mapB)).toBe(true)
        expect(areSessionFileAliasMapsEqual(mapB, mapA)).toBe(true)

        if (entries.length > 0) {
          const [v, fid, suffix, actualId] = entries[0]!
          const targetKey = sessionFileAliasKey(v, `${fid}${suffix}`)
          const mutated = { ...mapA, [targetKey]: `${actualId}_other` }
          expect(areSessionFileAliasMapsEqual(mapA, mutated)).toBe(false)
          expect(areSessionFileAliasMapsEqual(mutated, mapA)).toBe(false)
        }
      }),
      getPbtParams({ numRuns: 100 })
    )
  })

  it('persists mismatched filename-to-sessionId aliases idempotently and strips invalid/blank entries', async () => {
    const aliasItemArb = fc.record({
      vault: safeVaultArb,
      fileStem: sessionIdArb,
      suffix: conflictSuffixArb,
      actualSessionId: sessionIdArb
    })

    await fc.assert(
      fc.asyncProperty(
        fc.uniqueArray(aliasItemArb, {
          selector: (item) => sessionFileAliasKey(item.vault, `${item.fileStem}${item.suffix}`),
          minLength: 0,
          maxLength: 16
        }),
        async (items) => {
          const { sqlExecutor } = createInMemorySettingsExecutor()
          const input: Record<string, string> = {
            '   ': 'dropped-blank-key',
            'Personal::blank-val': '   '
          }
          const expected: Record<string, string> = {}

          for (const item of items) {
            const key = sessionFileAliasKey(item.vault, `${item.fileStem}${item.suffix}`)
            input[`  ${key}  `] = `  ${item.actualSessionId}  `
            expected[key.trim()] = item.actualSessionId.trim()
          }

          await saveSessionFileAliases(sqlExecutor, input)
          const loaded1 = await loadSessionFileAliases(sqlExecutor)
          expect(loaded1).toEqual(expected)
          expect(areSessionFileAliasMapsEqual(loaded1, expected)).toBe(true)

          // 二次写入与回读严格幂等
          await saveSessionFileAliases(sqlExecutor, loaded1)
          const loaded2 = await loadSessionFileAliases(sqlExecutor)
          expect(areSessionFileAliasMapsEqual(loaded1, loaded2)).toBe(true)
        }
      ),
      getPbtParams({ numRuns: 70 })
    )
  })

  it('degrades safely on corrupted storage payloads or mixed non-string JSON values', async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.oneof(
          fc.constant(''),
          fc.constant('{broken'),
          fc.constant('[]'),
          fc.constant('null'),
          fc.constant('{"Work::s1":123,"Work::s2":null,"Work::s3":"sess-3","  ":"x"}')
        ),
        async (raw) => {
          const { store, sqlExecutor } = createInMemorySettingsExecutor()
          store.set(SESSION_FILE_ALIASES_KEY, raw)
          const loaded = await loadSessionFileAliases(sqlExecutor)
          if (raw.includes('sess-3')) {
            expect(loaded).toEqual({ 'Work::s3': 'sess-3' })
          } else {
            expect(loaded).toEqual({})
          }
        }
      ),
      getPbtParams({ numRuns: 30 })
    )
  })
})
