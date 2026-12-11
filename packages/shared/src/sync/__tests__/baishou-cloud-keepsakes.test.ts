import { afterEach, describe, expect, it, vi } from 'vitest'
import zhExtra from '../../i18n/locales/zh/official-cloud-extra.json'
import zhTwExtra from '../../i18n/locales/zh-TW/official-cloud-extra.json'
import enExtra from '../../i18n/locales/en/official-cloud-extra.json'
import jaExtra from '../../i18n/locales/ja/official-cloud-extra.json'
import {
  BAISHOU_CLOUD_TITLE_STYLE_PRESETS,
  BaiShouCloudApiClient,
  clearCachedKeepsakes,
  getCachedKeepsakes,
  getKeepsakesCacheMutationEpoch,
  isKeepsakePaymentOrderTicket,
  normalizeBaiShouCloudTitleStylePreset,
  normalizeKeepsakesPagination,
  normalizeKeepsakesQuery,
  patchCachedKeepsakes,
  resolveBaiShouCloudTicketSeasonPreset,
  resolveCloudUserTitleDescription,
  resolveCloudUserTitleLabel,
  resolveCloudUserTitlePreset,
  setCachedKeepsakes,
  type BaiShouCloudAccountKeepsakesDto,
  type BaiShouCloudUserTitleDto
} from '../../index'

function jsonResponse(status: number, payload: unknown): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { 'content-type': 'application/json' }
  })
}

describe('BaiShouCloud keepsakes shared helpers, SWR cache & API client', () => {
  afterEach(() => {
    clearCachedKeepsakes()
  })

  it('normalizes 5 title style presets including pure and falls back unknown values to amber', () => {
    expect(BAISHOU_CLOUD_TITLE_STYLE_PRESETS).toEqual([
      'pure',
      'sakura',
      'breeze',
      'amber',
      'serene'
    ])
    expect(normalizeBaiShouCloudTitleStylePreset('pure')).toBe('pure')
    expect(normalizeBaiShouCloudTitleStylePreset(' PURE ')).toBe('pure')
    expect(normalizeBaiShouCloudTitleStylePreset('sakura')).toBe('sakura')
    expect(normalizeBaiShouCloudTitleStylePreset('BREEZE')).toBe('breeze')
    expect(normalizeBaiShouCloudTitleStylePreset(' amber ')).toBe('amber')
    expect(normalizeBaiShouCloudTitleStylePreset('serene')).toBe('serene')
    expect(normalizeBaiShouCloudTitleStylePreset('legendary_gold')).toBe('amber')
    expect(normalizeBaiShouCloudTitleStylePreset('')).toBe('amber')
    expect(normalizeBaiShouCloudTitleStylePreset(null)).toBe('amber')
    expect(normalizeBaiShouCloudTitleStylePreset(undefined)).toBe('amber')
  })

  it('maps both pure_white_promise and legacy walking_with_ai to Pure White Promise across 4 locales and upgrades legacy preset to pure', () => {
    const makeT = (locale: 'zh' | 'zh-TW' | 'en' | 'ja') =>
      ((key: string, fallback?: string) => {
        if (key === 'official_cloud.builtin_title_pure_white_promise_label') {
          if (locale === 'zh-TW') return '純白的約定'
          if (locale === 'en') return 'Pure White Promise'
          if (locale === 'ja') return '純白の約束'
          return '纯白的约定'
        }
        if (key === 'official_cloud.builtin_title_pure_white_promise_desc') {
          if (locale === 'zh-TW') return '守護初見時那份純白無瑕的約定'
          if (locale === 'en') return 'Keeping the pure promise made at first sight'
          if (locale === 'ja') return '出逢いの日に交わした純白の約束'
          return '守护初见时那份纯白无瑕的约定'
        }
        return fallback ?? key
      }) as never

    expect(
      resolveCloudUserTitleLabel(
        { label: '纯白的约定', i18nKey: 'pure_white_promise' },
        makeT('zh')
      )
    ).toBe('纯白的约定')
    expect(
      resolveCloudUserTitleLabel(
        { label: '纯白的约定', i18nKey: 'pure_white_promise' },
        makeT('zh-TW')
      )
    ).toBe('純白的約定')
    expect(
      resolveCloudUserTitleLabel(
        { label: '纯白的约定', i18nKey: 'pure_white_promise' },
        makeT('en')
      )
    ).toBe('Pure White Promise')
    expect(
      resolveCloudUserTitleLabel({ label: '与 AI 同行', i18nKey: 'walking_with_ai' }, makeT('ja'))
    ).toBe('純白の約束')

    expect(
      resolveCloudUserTitleDescription(
        { description: '与白守初见', i18nKey: 'walking_with_ai' },
        makeT('en')
      )
    ).toBe('Keeping the pure promise made at first sight')
    expect(
      resolveCloudUserTitleDescription(
        { description: '守护初见时那份纯白无瑕的约定', i18nKey: 'pure_white_promise' },
        makeT('ja')
      )
    ).toBe('出逢いの日に交わした純白の約束')

    expect(
      resolveCloudUserTitlePreset({ stylePreset: 'pure', i18nKey: 'pure_white_promise' })
    ).toBe('pure')
    expect(resolveCloudUserTitlePreset({ stylePreset: 'sakura', i18nKey: 'walking_with_ai' })).toBe(
      'pure'
    )
    expect(resolveCloudUserTitlePreset({ stylePreset: 'serene', i18nKey: null })).toBe('serene')
  })

  it('caches keepsakes per userId for 0ms SWR open, patches in-place, and purges on account switch or clear', () => {
    const alicePayload: BaiShouCloudAccountKeepsakesDto = {
      equippedTitleId: 't-pure',
      titles: [
        {
          id: 't-pure',
          label: '纯白的约定',
          stylePreset: 'pure',
          description: '守护初见时那份纯白无瑕的约定',
          grantedAt: '2026-12-01T00:00:00.000Z',
          i18nKey: 'pure_white_promise'
        }
      ],
      redeemedTickets: [
        {
          id: 'tk-1',
          codeMasked: 'BS-1111-****-2222',
          plainCode: 'BS-1111-ABCD-2222',
          planId: 'sakura_yearly',
          durationDays: 365,
          adminMessage: null,
          userNote: null,
          redeemedAt: '2026-12-01T00:00:00.000Z'
        }
      ]
    }

    expect(getCachedKeepsakes('user-alice')).toBeNull()
    expect(getCachedKeepsakes(null)).toBeNull()

    setCachedKeepsakes('user-alice', alicePayload)
    expect(getCachedKeepsakes('user-alice')?.equippedTitleId).toBe('t-pure')

    const epochBeforePatch = getKeepsakesCacheMutationEpoch()
    patchCachedKeepsakes('user-alice', (prev) => ({
      ...prev,
      equippedTitleId: null,
      redeemedTickets: prev.redeemedTickets.map((tk) => ({ ...tk, userNote: '初见手账' }))
    }))
    expect(getKeepsakesCacheMutationEpoch()).toBeGreaterThan(epochBeforePatch)
    expect(getCachedKeepsakes('user-alice')?.equippedTitleId).toBeNull()
    expect(getCachedKeepsakes('user-alice')?.redeemedTickets[0]?.userNote).toBe('初见手账')

    // Switching to Bob automatically purges Alice's cached entry
    setCachedKeepsakes('user-bob', {
      equippedTitleId: null,
      titles: [],
      redeemedTickets: []
    })
    expect(getCachedKeepsakes('user-alice')).toBeNull()
    expect(getCachedKeepsakes('user-bob')).toEqual({
      equippedTitleId: null,
      titles: [],
      redeemedTickets: []
    })

    clearCachedKeepsakes()
    expect(getCachedKeepsakes('user-bob')).toBeNull()
  })

  it('maps redeemed ticket planId to seasonal ticket presets', () => {
    expect(resolveBaiShouCloudTicketSeasonPreset('sakura_yearly')).toBe('sakura')
    expect(resolveBaiShouCloudTicketSeasonPreset('breeze_monthly')).toBe('breeze')
    expect(resolveBaiShouCloudTicketSeasonPreset('amber_quarterly')).toBe('amber')
    expect(resolveBaiShouCloudTicketSeasonPreset('serene_yearly')).toBe('serene')
    expect(resolveBaiShouCloudTicketSeasonPreset('addon_download_10gb')).toBe('serene')
    expect(resolveBaiShouCloudTicketSeasonPreset('unknown_plan')).toBe('amber')
    expect(resolveBaiShouCloudTicketSeasonPreset(null)).toBe('amber')
  })

  it('calls GET /v1/account/keepsakes, PUT /v1/account/titles/equip, and PATCH /v1/account/keepsakes/tickets/:id/note with both implicit and explicit accessToken', async () => {
    const calls: Array<{ url: string; method: string; auth?: string; body?: unknown }> = []
    const sampleTitle: BaiShouCloudUserTitleDto = {
      id: 'title-001',
      label: '纯白的约定',
      stylePreset: 'pure',
      description: '守护初见时那份纯白无瑕的约定',
      grantedAt: '2026-12-01T00:00:00.000Z',
      i18nKey: 'pure_white_promise'
    }
    const sampleKeepsakes: BaiShouCloudAccountKeepsakesDto = {
      equippedTitleId: 'title-001',
      titles: [sampleTitle],
      redeemedTickets: [
        {
          id: 'ticket/001',
          codeMasked: 'BS-9ZTJ-****-AJC5',
          plainCode: 'BS-9ZTJ-ABCD-AJC5',
          planId: 'sakura_yearly',
          durationDays: 365,
          adminMessage: '春樱常驻，岁岁长安',
          userNote: null,
          redeemedAt: '2026-12-01T08:00:00.000Z'
        }
      ]
    }

    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      const headers = (init?.headers ?? {}) as Record<string, string>
      calls.push({
        url,
        method: init?.method ?? 'GET',
        auth: headers.Authorization,
        body: init?.body ? JSON.parse(String(init.body)) : undefined
      })

      if (url.endsWith('/v1/account/keepsakes')) {
        return jsonResponse(200, { ok: true, data: sampleKeepsakes })
      }
      if (url.endsWith('/v1/account/titles/equip')) {
        const parsed = JSON.parse(String(init?.body ?? '{}')) as { titleId: string | null }
        return jsonResponse(200, {
          ok: true,
          data: {
            equippedTitleId: parsed.titleId,
            equippedTitle: parsed.titleId ? sampleTitle : null
          }
        })
      }
      return jsonResponse(200, {
        ok: true,
        data: {
          id: 'ticket/001',
          userNote: (JSON.parse(String(init?.body ?? '{}')) as { userNote: string | null }).userNote
        }
      })
    })

    const client = new BaiShouCloudApiClient({
      apiBaseUrl: 'https://sync.foxletters.com',
      getAccessToken: () => 'session-token-1',
      fetchImpl: fetchMock as unknown as typeof fetch
    })

    const keepsakes1 = await client.getKeepsakes()
    expect(keepsakes1.equippedTitleId).toBe('title-001')
    expect(calls[0]).toEqual({
      url: 'https://sync.foxletters.com/v1/account/keepsakes',
      method: 'GET',
      auth: 'Bearer session-token-1',
      body: undefined
    })

    await client.getKeepsakes('override-token-2')
    expect(calls[1]?.auth).toBe('Bearer override-token-2')

    const equipRes = await client.equipTitle({ titleId: 'title-001' })
    expect(equipRes.equippedTitle?.label).toBe('纯白的约定')
    expect(calls[2]).toEqual({
      url: 'https://sync.foxletters.com/v1/account/titles/equip',
      method: 'PUT',
      auth: 'Bearer session-token-1',
      body: { titleId: 'title-001' }
    })

    const unequipRes = await client.equipTitle('override-token-3', { titleId: null })
    expect(unequipRes).toEqual({ equippedTitleId: null, equippedTitle: null })
    expect(calls[3]).toEqual({
      url: 'https://sync.foxletters.com/v1/account/titles/equip',
      method: 'PUT',
      auth: 'Bearer override-token-3',
      body: { titleId: null }
    })

    const noteRes = await client.updateKeepsakeTicketNote('ticket/001', {
      userNote: '  第一张纪念年卡  '
    })
    expect(noteRes).toEqual({ id: 'ticket/001', userNote: '第一张纪念年卡' })
    expect(calls[4]).toEqual({
      url: 'https://sync.foxletters.com/v1/account/keepsakes/tickets/ticket%2F001/note',
      method: 'PATCH',
      auth: 'Bearer session-token-1',
      body: { userNote: '第一张纪念年卡' }
    })

    const clearNoteRes = await client.updateKeepsakeTicketNote('override-token-4', 'ticket/001', {
      userNote: '   '
    })
    expect(clearNoteRes).toEqual({ id: 'ticket/001', userNote: null })
    expect(calls[5]).toEqual({
      url: 'https://sync.foxletters.com/v1/account/keepsakes/tickets/ticket%2F001/note',
      method: 'PATCH',
      auth: 'Bearer override-token-4',
      body: { userNote: null }
    })

    const paidOrderTicketId = 'order:00000000-0000-4000-8000-000000000401'
    await client.updateKeepsakeTicketNote(paidOrderTicketId, {
      userNote: '  微信实付票根批注  '
    })
    expect(calls[6]).toEqual({
      url: 'https://sync.foxletters.com/v1/account/keepsakes/tickets/order%3A00000000-0000-4000-8000-000000000401/note',
      method: 'PATCH',
      auth: 'Bearer session-token-1',
      body: { userNote: '微信实付票根批注' }
    })

    await client.getKeepsakes({ page: 2, pageSize: 50 })
    expect(calls[7]).toEqual({
      url: 'https://sync.foxletters.com/v1/account/keepsakes?page=2&pageSize=20',
      method: 'GET',
      auth: 'Bearer session-token-1',
      body: undefined
    })

    expect(normalizeKeepsakesQuery()).toEqual({ page: 1, pageSize: 10 })
    expect(normalizeKeepsakesQuery({ page: -2, pageSize: 99 })).toEqual({ page: 1, pageSize: 20 })
    expect(normalizeKeepsakesPagination({ page: 1, pageSize: 10, total: 23 }, 10)).toEqual({
      page: 1,
      pageSize: 10,
      total: 23,
      totalPages: 3
    })
    expect(isKeepsakePaymentOrderTicket({ id: 'tk-1', ticketKind: 'redeem_code' })).toBe(false)
    expect(isKeepsakePaymentOrderTicket({ id: 'tk-2', ticketKind: 'payment_order' })).toBe(true)
    expect(isKeepsakePaymentOrderTicket({ id: 'order:ord-123' })).toBe(true)
  })

  it('calls GET /v1/account/titles/equipped and smoothly falls back to GET /v1/account/me on 404', async () => {
    const sampleTitle: BaiShouCloudUserTitleDto = {
      id: 'title-pure',
      label: '纯白的约定',
      stylePreset: 'pure',
      description: '守护初见时那份纯白无瑕的约定',
      grantedAt: '2026-12-01T00:00:00.000Z',
      i18nKey: 'pure_white_promise'
    }
    const seenRequests: Array<{ url: string; auth?: string }> = []
    let equippedEndpointMode: '200' | '404' | '500' = '200'

    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      const headers = (init?.headers ?? {}) as Record<string, string>
      seenRequests.push({ url, auth: headers.Authorization })
      if (url.endsWith('/v1/account/titles/equipped')) {
        if (equippedEndpointMode === '200') {
          return jsonResponse(200, {
            ok: true,
            data: { equippedTitleId: sampleTitle.id, equippedTitle: sampleTitle }
          })
        }
        if (equippedEndpointMode === '404') {
          return jsonResponse(404, {
            ok: false,
            error: { code: 'NOT_FOUND', message: 'Route not found' }
          })
        }
        return jsonResponse(500, {
          ok: false,
          error: { code: 'INTERNAL_ERROR', message: 'Server error' }
        })
      }
      if (url.endsWith('/v1/account/me')) {
        return jsonResponse(200, {
          ok: true,
          data: {
            user: {
              id: 'user-1',
              email: 'alice@example.com',
              nickname: 'Alice',
              avatarUrl: 'https://sync.foxletters.com/avatar.webp',
              hasE2eeMasterKey: true,
              createdAt: '2026-12-01T00:00:00.000Z',
              equippedTitle: sampleTitle
            },
            subscription: null,
            activeDeviceCount: 1
          }
        })
      }
      return jsonResponse(404, { ok: false })
    })

    const client = new BaiShouCloudApiClient({
      apiBaseUrl: 'https://sync.foxletters.com',
      getAccessToken: () => 'tok-default',
      fetchImpl: fetchMock as unknown as typeof fetch
    })

    const directRes = await client.getEquippedTitle()
    expect(directRes).toEqual({ equippedTitleId: 'title-pure', equippedTitle: sampleTitle })
    expect(seenRequests[0]).toEqual({
      url: 'https://sync.foxletters.com/v1/account/titles/equipped',
      auth: 'Bearer tok-default'
    })

    // 404 fallback on legacy server preserves overrideToken as well
    equippedEndpointMode = '404'
    const fallbackRes = await client.getEquippedTitle('tok-override')
    expect(fallbackRes).toEqual({ equippedTitleId: 'title-pure', equippedTitle: sampleTitle })
    expect(seenRequests[1]).toEqual({
      url: 'https://sync.foxletters.com/v1/account/titles/equipped',
      auth: 'Bearer tok-override'
    })
    expect(seenRequests[2]).toEqual({
      url: 'https://sync.foxletters.com/v1/account/me',
      auth: 'Bearer tok-override'
    })

    // Non-404 errors must still propagate
    equippedEndpointMode = '500'
    await expect(client.getEquippedTitle()).rejects.toMatchObject({
      status: 500,
      code: 'INTERNAL_ERROR'
    })
  })

  it('keeps keepsake_tickets_empty_hint accurate and synchronized across all 4 locales', () => {
    expect(zhExtra.official_cloud.keepsake_tickets_empty_hint).toBe(
      '每一张票根都会自动印上日期纪念章，并可随时添加你的私人备注'
    )
    expect(zhTwExtra.official_cloud.keepsake_tickets_empty_hint).toBe(
      '每一張票根都會自動印上日期紀念章，並可隨時新增你的私人備註'
    )
    expect(enExtra.official_cloud.keepsake_tickets_empty_hint).toBe(
      'Each ticket stub carries a dated commemorative postmark and space for your private note'
    )
    expect(jaExtra.official_cloud.keepsake_tickets_empty_hint).toBe(
      'すべての半券に日付入り記念消印が刻まれ、いつでも自分だけのメモを残せます'
    )
  })
})
