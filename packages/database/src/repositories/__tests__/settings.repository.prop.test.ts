import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import * as fc from 'fast-check'
import { createClient, type Client } from '@libsql/client'
import { drizzle } from 'drizzle-orm/libsql'
import { getPbtParams } from '../../__tests__/pbt.helper'
import { SettingsRepository, notifySystemSettingsExternalMutation } from '../settings.repository'

const KEY_POOL = ['pref_alpha', 'pref_beta', 'pref_gamma', 'pref_delta'] as const

const settingKeyArb = fc.constantFrom<(typeof KEY_POOL)[number]>(...KEY_POOL)
const repoIdxArb = fc.constantFrom<0 | 1>(0, 1)

/** 覆盖原始类型、嵌套对象/数组与带 __proto__ 自有键的合法 JSON 值 */
const settingValueArb: fc.Arbitrary<unknown> = fc.oneof(
  fc.string({ maxLength: 24 }),
  fc.integer({ min: -1000, max: 1000 }),
  fc.boolean(),
  fc.constant(null),
  fc.array(
    fc.oneof(fc.string({ maxLength: 10 }), fc.integer({ min: -50, max: 50 }), fc.boolean()),
    {
      maxLength: 5
    }
  ),
  fc.record({
    label: fc.string({ maxLength: 12 }),
    count: fc.integer({ min: 0, max: 50 }),
    nested: fc.record({
      flag: fc.boolean(),
      items: fc.array(fc.integer({ min: 0, max: 10 }), { maxLength: 3 })
    })
  }),
  fc
    .string({ maxLength: 10 })
    .map((tag) =>
      JSON.parse(
        JSON.stringify({ normal: tag }).replace('}', `,"__proto__":{"tag":${JSON.stringify(tag)}}}`)
      )
    )
)

type RepoOp =
  | { kind: 'set'; repo: 0 | 1; key: string; value: unknown }
  | { kind: 'delete'; repo: 0 | 1; key: string }
  | { kind: 'get'; repo: 0 | 1; key: string; mutateReturned: boolean }
  | { kind: 'getAll'; repo: 0 | 1; mutateReturned: boolean }
  | { kind: 'invalidate'; repo: 0 | 1; key?: string }
  | { kind: 'externalUpsert'; key: string; value: unknown; broadcastAll: boolean }
  | { kind: 'externalDelete'; key: string; broadcastAll: boolean }

const repoOpArb: fc.Arbitrary<RepoOp> = fc.oneof(
  fc.record({
    kind: fc.constant<'set'>('set'),
    repo: repoIdxArb,
    key: settingKeyArb,
    value: settingValueArb
  }),
  fc.record({
    kind: fc.constant<'delete'>('delete'),
    repo: repoIdxArb,
    key: settingKeyArb
  }),
  fc.record({
    kind: fc.constant<'get'>('get'),
    repo: repoIdxArb,
    key: settingKeyArb,
    mutateReturned: fc.boolean()
  }),
  fc.record({
    kind: fc.constant<'getAll'>('getAll'),
    repo: repoIdxArb,
    mutateReturned: fc.boolean()
  }),
  fc.record({
    kind: fc.constant<'invalidate'>('invalidate'),
    repo: repoIdxArb,
    key: fc.option(settingKeyArb, { nil: undefined })
  }),
  fc.record({
    kind: fc.constant<'externalUpsert'>('externalUpsert'),
    key: settingKeyArb,
    value: settingValueArb,
    broadcastAll: fc.boolean()
  }),
  fc.record({
    kind: fc.constant<'externalDelete'>('externalDelete'),
    key: settingKeyArb,
    broadcastAll: fc.boolean()
  })
)

function normalizeJson(value: unknown): unknown {
  return JSON.parse(JSON.stringify(value))
}

function mutateInPlace(value: unknown): void {
  if (Array.isArray(value)) {
    value.push('__mutated_by_caller__')
    return
  }
  if (value && typeof value === 'object') {
    const record = value as Record<string, unknown>
    record.__caller_poison__ = true
    if (record.nested && typeof record.nested === 'object') {
      ;(record.nested as Record<string, unknown>).flag = 'poisoned'
    }
  }
}

describe('SettingsRepository write-through cache property tests (fast-check)', () => {
  let client: Client
  let db: ReturnType<typeof drizzle>

  beforeAll(async () => {
    client = createClient({ url: ':memory:' })
    db = drizzle(client)
    await client.execute(`
      CREATE TABLE IF NOT EXISTS system_settings (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL,
        updated_at INTEGER NOT NULL
      );
    `)
  })

  afterAll(() => {
    client.close()
  })

  it('maintains exact equivalence with SQLite truth across two repository instances, caller mutations, and external raw-SQL notifications', async () => {
    await fc.assert(
      fc.asyncProperty(fc.array(repoOpArb, { minLength: 1, maxLength: 24 }), async (ops) => {
        await client.execute('DELETE FROM system_settings')
        const repos = [
          new SettingsRepository(db as any),
          new SettingsRepository(db as any)
        ] as const
        const model = new Map<string, unknown>()

        for (const op of ops) {
          switch (op.kind) {
            case 'set': {
              const normalized = normalizeJson(op.value)
              await repos[op.repo].set(op.key, op.value)
              model.set(op.key, normalized)
              break
            }
            case 'delete': {
              await repos[op.repo].delete(op.key)
              model.delete(op.key)
              break
            }
            case 'get': {
              const actual = await repos[op.repo].get(op.key)
              const expected = model.has(op.key) ? model.get(op.key) : null
              expect(actual).toEqual(expected)
              if (op.mutateReturned) {
                mutateInPlace(actual)
              }
              break
            }
            case 'getAll': {
              const actualAll = await repos[op.repo].getAll()
              const expectedAll: Record<string, unknown> = {}
              for (const [k, v] of model.entries()) {
                expectedAll[k] = v
              }
              expect(actualAll).toEqual(expectedAll)
              if (op.mutateReturned) {
                for (const val of Object.values(actualAll)) {
                  mutateInPlace(val)
                }
              }
              break
            }
            case 'invalidate': {
              repos[op.repo].invalidateCache(op.key)
              break
            }
            case 'externalUpsert': {
              const serialized = JSON.stringify(op.value)
              const nowSec = Math.floor(Date.now() / 1000)
              await client.execute({
                sql: `INSERT INTO system_settings (key, value, updated_at)
                      VALUES (?, ?, ?)
                      ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
                args: [op.key, serialized, nowSec]
              })
              notifySystemSettingsExternalMutation(op.broadcastAll ? undefined : op.key)
              model.set(op.key, JSON.parse(serialized))
              break
            }
            case 'externalDelete': {
              await client.execute({
                sql: 'DELETE FROM system_settings WHERE key = ?',
                args: [op.key]
              })
              notifySystemSettingsExternalMutation(op.broadcastAll ? undefined : op.key)
              model.delete(op.key)
              break
            }
          }
        }

        // 序列终态：两个实例对全部键的读取均必须与 SQLite 真值严格一致，且无原型污染
        expect(({} as Record<string, unknown>).tag).toBeUndefined()
        expect(({} as Record<string, unknown>).__caller_poison__).toBeUndefined()

        for (const repo of repos) {
          for (const key of KEY_POOL) {
            const actual = await repo.get(key)
            const expected = model.has(key) ? model.get(key) : null
            expect(actual).toEqual(expected)
          }
        }
      }),
      getPbtParams({ numRuns: 60 })
    )
  }, 30000)
})
