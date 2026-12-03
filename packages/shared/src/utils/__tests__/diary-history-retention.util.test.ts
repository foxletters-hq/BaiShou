import { describe, expect, it, vi } from 'vitest'
import {
  BaiShouCloudApiClient,
  BaiShouCloudHeadProtectedError,
  buildBaiShouCloudPruneVersionsBody,
  buildBaiShouCloudUpdateHistorySettingsBody,
  buildCloudHeadVersionId,
  DEFAULT_DIARY_HISTORY_MAX_SNAPSHOTS,
  DIARY_HISTORY_MAX_SNAPSHOTS_OPTIONS,
  DIARY_HISTORY_MAX_SNAPSHOTS_STORAGE_KEY,
  isCloudHeadCompositeOrVersionId,
  normalizeDiaryHistoryMaxSnapshots,
  pruneBaiShouCloudFileVersions,
  updateBaiShouCloudHistorySettings
} from '../../index'

describe('diary-history-retention.util', () => {
  it('exports the canonical options, default limit (5), and storage key from @baishou/shared', () => {
    expect(DIARY_HISTORY_MAX_SNAPSHOTS_OPTIONS).toEqual([3, 5, 10, 20, 30, 50, 100])
    expect(DEFAULT_DIARY_HISTORY_MAX_SNAPSHOTS).toBe(5)
    expect(DIARY_HISTORY_MAX_SNAPSHOTS_STORAGE_KEY).toBe('baishou.diary.localHistoryMaxSnapshots')
  })

  it('normalizes valid integer numbers and integer strings within [1, 100]', () => {
    expect(normalizeDiaryHistoryMaxSnapshots(5)).toBe(5)
    expect(normalizeDiaryHistoryMaxSnapshots(100)).toBe(100)
    expect(normalizeDiaryHistoryMaxSnapshots('20')).toBe(20)
    expect(normalizeDiaryHistoryMaxSnapshots(' 50 ')).toBe(50)
    expect(normalizeDiaryHistoryMaxSnapshots(0)).toBe(1)
    expect(normalizeDiaryHistoryMaxSnapshots(-12)).toBe(1)
    expect(normalizeDiaryHistoryMaxSnapshots('0')).toBe(1)
    expect(normalizeDiaryHistoryMaxSnapshots(999)).toBe(100)
    expect(normalizeDiaryHistoryMaxSnapshots('250')).toBe(100)
  })

  it('falls back to 5 for non-integer or invalid values', () => {
    expect(normalizeDiaryHistoryMaxSnapshots(undefined)).toBe(5)
    expect(normalizeDiaryHistoryMaxSnapshots(null)).toBe(5)
    expect(normalizeDiaryHistoryMaxSnapshots('')).toBe(5)
    expect(normalizeDiaryHistoryMaxSnapshots('   ')).toBe(5)
    expect(normalizeDiaryHistoryMaxSnapshots('abc')).toBe(5)
    expect(normalizeDiaryHistoryMaxSnapshots(12.5)).toBe(5)
    expect(normalizeDiaryHistoryMaxSnapshots('12.5')).toBe(5)
    expect(normalizeDiaryHistoryMaxSnapshots(Number.NaN)).toBe(5)
    expect(normalizeDiaryHistoryMaxSnapshots(Number.POSITIVE_INFINITY)).toBe(5)
    expect(normalizeDiaryHistoryMaxSnapshots(true)).toBe(5)
    expect(normalizeDiaryHistoryMaxSnapshots({})).toBe(5)
  })
})

describe('baishou-cloud-version-prune.util', () => {
  it('detects synthetic cloud head IDs in both raw and composite forms', () => {
    const headVerId = buildCloudHeadVersionId('默认小窝/Journals/2026/11/2026-11-14.md', 7)
    expect(isCloudHeadCompositeOrVersionId(headVerId)).toBe(true)
    expect(
      isCloudHeadCompositeOrVersionId(
        `cloud:${encodeURIComponent('默认小窝/Journals/2026/11/2026-11-14.md')}::${headVerId}`
      )
    ).toBe(true)
    expect(isCloudHeadCompositeOrVersionId('cloud-head:rev7')).toBe(true)
    expect(isCloudHeadCompositeOrVersionId('ver_01J9ABCDEF')).toBe(false)
    expect(
      isCloudHeadCompositeOrVersionId(
        'cloud:Personal%2FJournals%2F2026%2F11%2F2026-11-14.md::ver_01J9ABCDEF'
      )
    ).toBe(false)
  })

  it('rejects pruning synthetic cloud head versionId with BaiShouCloudHeadProtectedError', () => {
    const headVerId = buildCloudHeadVersionId('默认小窝/Journals/2026/11/2026-11-14.md', 3)
    expect(() => buildBaiShouCloudPruneVersionsBody({ versionId: headVerId })).toThrow(
      BaiShouCloudHeadProtectedError
    )
    expect(() => buildBaiShouCloudPruneVersionsBody({ versionId: 'cloud-head:3' })).toThrow(
      BaiShouCloudHeadProtectedError
    )
  })

  it('builds single-version, keepCount, and legacy keepLatestOne payloads cleanly', () => {
    expect(buildBaiShouCloudPruneVersionsBody()).toEqual({ keepLatestOne: true })
    expect(
      buildBaiShouCloudPruneVersionsBody({
        filePath: '默认小窝\\Journals\\2026\\11\\2026-11-14.md',
        versionId: ' ver_123 '
      })
    ).toEqual({
      filePath: '默认小窝/Journals/2026/11/2026-11-14.md',
      versionId: 'ver_123'
    })
    expect(
      buildBaiShouCloudPruneVersionsBody({
        filePath: '默认小窝/Journals/2026/11/2026-11-14.md',
        keepCount: 100
      })
    ).toEqual({
      filePath: '默认小窝/Journals/2026/11/2026-11-14.md',
      keepCount: 100
    })
    expect(() => buildBaiShouCloudPruneVersionsBody({ keepCount: 101 })).toThrow()
    expect(() => buildBaiShouCloudPruneVersionsBody({ filePath: '../outside.md' })).toThrow()
    expect(buildBaiShouCloudUpdateHistorySettingsBody(5)).toEqual({ maxVersions: 5 })
    expect(buildBaiShouCloudUpdateHistorySettingsBody(100)).toEqual({ maxVersions: 100 })
    expect(() => buildBaiShouCloudUpdateHistorySettingsBody(0)).toThrow()
    expect(() => buildBaiShouCloudUpdateHistorySettingsBody(101)).toThrow()
  })

  it('posts to /v1/sync/versions/prune via BaiShouCloudApiClient or standalone helper', async () => {
    const fetchMock = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      const parsed = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>
      return new Response(
        JSON.stringify({
          ok: true,
          data: {
            prunedCount: parsed.versionId ? 1 : 3,
            freedBytes: 4096,
            historyUsedBytes: 8192
          }
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      )
    })

    const client = new BaiShouCloudApiClient({
      apiBaseUrl: 'https://cloud.example.com',
      getAccessToken: () => 'tok_test',
      fetchImpl: fetchMock as unknown as typeof fetch
    })

    const res1 = await pruneBaiShouCloudFileVersions(client, { versionId: 'ver_abc' })
    expect(res1).toEqual({ prunedCount: 1, freedBytes: 4096, historyUsedBytes: 8192 })
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(fetchMock.mock.calls[0]?.[0]).toBe('https://cloud.example.com/v1/sync/versions/prune')
    expect(JSON.parse(String(fetchMock.mock.calls[0]?.[1]?.body))).toEqual({
      versionId: 'ver_abc'
    })

    const res2 = await pruneBaiShouCloudFileVersions(
      {
        apiBaseUrl: 'https://cloud.example.com',
        getAccessToken: () => 'tok_test',
        fetchImpl: fetchMock as unknown as typeof fetch
      },
      { filePath: '默认小窝/Journals/2026/11/2026-11-14.md', keepCount: 5 }
    )
    expect(res2).toEqual({ prunedCount: 3, freedBytes: 4096, historyUsedBytes: 8192 })
  })

  it('sends PUT /v1/sync/versions/settings via BaiShouCloudApiClient and standalone helper', async () => {
    const fetchMock = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      const parsed = JSON.parse(String(init?.body ?? '{}')) as { maxVersions?: number }
      return new Response(
        JSON.stringify({
          ok: true,
          data: {
            maxVersions: parsed.maxVersions ?? 5,
            prunedCount: 4,
            freedBytes: 2048,
            historyUsedBytes: 4096
          }
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      )
    })

    const client = new BaiShouCloudApiClient({
      apiBaseUrl: 'https://cloud.example.com',
      getAccessToken: () => 'tok_test',
      fetchImpl: fetchMock as unknown as typeof fetch
    })

    const res = await updateBaiShouCloudHistorySettings(client, 3)
    expect(res).toEqual({
      maxVersions: 3,
      prunedCount: 4,
      freedBytes: 2048,
      historyUsedBytes: 4096
    })
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(fetchMock.mock.calls[0]?.[0]).toBe('https://cloud.example.com/v1/sync/versions/settings')
    expect(fetchMock.mock.calls[0]?.[1]?.method).toBe('PUT')
    expect(JSON.parse(String(fetchMock.mock.calls[0]?.[1]?.body))).toEqual({ maxVersions: 3 })
  })
})
