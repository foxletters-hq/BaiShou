import { describe, expect, it, vi } from 'vitest'
import { coercePersistedDate, upsertAssistantFromDiskFile } from '../assistant-disk-sync.helper'

describe('coercePersistedDate', () => {
  it('converts finite epoch milliseconds and ISO strings into valid Date instances', () => {
    const epoch = 1_762_000_000_000
    const fromNumber = coercePersistedDate(epoch)
    expect(fromNumber).toBeInstanceOf(Date)
    expect(fromNumber?.getTime()).toBe(epoch)

    const fromIso = coercePersistedDate('2026-11-15T08:00:00.000Z')
    expect(fromIso?.toISOString()).toBe('2026-11-15T08:00:00.000Z')

    const fromNumericString = coercePersistedDate(String(epoch))
    expect(fromNumericString?.getTime()).toBe(epoch)
  })

  it('returns fallback when persisted date value is malformed or empty', () => {
    const fallback = new Date('2026-10-04T00:00:00.000Z')
    expect(coercePersistedDate('not-a-valid-date', fallback)).toBe(fallback)
    expect(coercePersistedDate('', fallback)).toBe(fallback)
    expect(coercePersistedDate(Number.NaN, fallback)).toBe(fallback)
    expect(coercePersistedDate(undefined)).toBeUndefined()
  })
})

describe('upsertAssistantFromDiskFile', () => {
  it('normalizes persisted timestamps into Date objects before creating repository rows', async () => {
    const create = vi.fn().mockResolvedValue(undefined)
    const repo = {
      findById: vi.fn().mockResolvedValue(null),
      create,
      update: vi.fn(),
      findAll: vi.fn(),
      delete: vi.fn()
    } as any
    const fileService = {
      readAssistant: vi.fn().mockResolvedValue({
        id: 'assistant-1',
        name: '测试伙伴',
        createdAt: 1_762_000_000_000,
        updatedAt: 'not-a-timestamp'
      })
    } as any

    const ok = await upsertAssistantFromDiskFile({ repo, fileService }, 'assistant-1', 'v-main')
    expect(ok).toBe(true)
    expect(create).toHaveBeenCalledTimes(1)
    const firstCall = create.mock.calls[0]
    expect(firstCall).toBeDefined()
    const payload = firstCall![0]
    expect(payload.createdAt).toBeInstanceOf(Date)
    expect(payload.createdAt.getTime()).toBe(1_762_000_000_000)
    expect(payload.updatedAt).toBeInstanceOf(Date)
    expect(payload.updatedAt.getTime()).toBe(1_762_000_000_000)
  })
})
