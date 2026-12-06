import { beforeEach, describe, expect, it, vi } from 'vitest'

const storageMap = new Map<string, string>()

vi.mock('react-native', () => ({
  Platform: { OS: 'android' }
}))

vi.mock('@react-native-async-storage/async-storage', () => ({
  default: {
    getItem: vi.fn(async (k: string) => storageMap.get(k) ?? null),
    setItem: vi.fn(async (k: string, v: string) => {
      storageMap.set(k, v)
    }),
    removeItem: vi.fn(async (k: string) => {
      storageMap.delete(k)
    })
  }
}))

vi.mock('@baishou/ui/native', () => ({
  launchAvatarImageLibraryAsync: vi.fn(),
  requestAvatarLibraryPermission: vi.fn()
}))

import {
  clearCachedKeepsakes,
  getCachedKeepsakes,
  type BaiShouCloudAccountKeepsakesDto,
  type BaiShouCloudUserTitleDto
} from '@baishou/shared'
import {
  equipMobileCloudTitle,
  fetchMobileCloudEquippedTitle,
  fetchMobileCloudKeepsakes,
  updateMobileCloudTicketNote
} from '../../../services/mobile-baishou-cloud-keepsakes.service'
import { mobileBaiShouCloudSessionStore } from '../../../services/mobile-baishou-cloud-session.store'

function jsonResponse(status: number, payload: unknown): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { 'content-type': 'application/json' }
  })
}

describe('Mobile Keepsake Multi-Ticket Notes & Concurrent EquippedTitle Race', () => {
  beforeEach(() => {
    storageMap.clear()
    clearCachedKeepsakes()
    mobileBaiShouCloudSessionStore.resetCacheForTesting()
    vi.restoreAllMocks()
  })

  it('saves 3 mixed tickets (redeem + WeChat + Alipay) with 200-char max, emoji/newlines, empty clear, and blocks slow fetchMobileCloudEquippedTitle from reverting newer equipTitle', async () => {
    const redeemId = '00000000-0000-4000-8000-000000000601'
    const wechatOrderId = 'order:00000000-0000-4000-8000-000000000602'
    const alipayOrderId = 'order:00000000-0000-4000-8000-000000000603'
    const exact200 = '夏'.repeat(200)
    const emojiMultiLine = '支付宝纪念票根 🌸🚀\n第一行\n第二行'

    const titleA: BaiShouCloudUserTitleDto = {
      id: 't-old',
      label: '旧称号',
      stylePreset: 'amber',
      description: '旧',
      grantedAt: '2026-12-01T00:00:00.000Z',
      i18nKey: null
    }
    const titleB: BaiShouCloudUserTitleDto = {
      id: 't-new',
      label: '新称号',
      stylePreset: 'pure',
      description: '新',
      grantedAt: '2026-12-02T00:00:00.000Z',
      i18nKey: 'pure_white_promise'
    }

    const mixedPayload: BaiShouCloudAccountKeepsakesDto = {
      equippedTitleId: 't-old',
      titles: [titleA, titleB],
      redeemedTickets: [
        {
          id: redeemId,
          codeMasked: 'BS-1111-****-2222',
          plainCode: 'BS-1111-FULL-2222',
          planId: 'sakura_yearly',
          durationDays: 365,
          adminMessage: null,
          userNote: null,
          redeemedAt: '2026-12-01T00:00:00.000Z',
          ticketKind: 'redeem_code'
        },
        {
          id: wechatOrderId,
          codeMasked: 'WX-00112233',
          plainCode: 'BSWX00112233',
          planId: 'breeze_monthly',
          durationDays: 31,
          adminMessage: null,
          userNote: '旧微信批注',
          redeemedAt: '2026-12-02T00:00:00.000Z',
          ticketKind: 'payment_order'
        },
        {
          id: alipayOrderId,
          codeMasked: 'ALI-44556677',
          plainCode: 'BSALI44556677',
          planId: 'serene_yearly',
          durationDays: 365,
          adminMessage: null,
          userNote: null,
          redeemedAt: '2026-12-03T00:00:00.000Z',
          ticketKind: 'payment_order'
        }
      ],
      ticketsPagination: { page: 1, pageSize: 10, total: 3, totalPages: 1 }
    }

    await mobileBaiShouCloudSessionStore.saveAuthSession({
      apiBaseUrl: 'https://sync.foxletters.com',
      accessToken: 'mob-tok-mix',
      refreshToken: 'mob-ref-mix',
      expiresInSeconds: 3600,
      user: {
        id: 'usr-mix',
        email: 'mix@example.com',
        nickname: 'MixUser',
        avatarUrl: null,
        hasE2eeMasterKey: false,
        equippedTitle: titleA
      }
    })

    const slowEquippedTitleDeferred: { resolve: ((res: Response) => void) | null } = {
      resolve: null
    }
    const seenPatchUrls: string[] = []
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input)
      if (url.includes('/v1/account/keepsakes') && !url.includes('/tickets/')) {
        return jsonResponse(200, { ok: true, data: mixedPayload })
      }
      if (url.endsWith('/v1/account/titles/equipped')) {
        return await new Promise<Response>((resolve) => {
          slowEquippedTitleDeferred.resolve = resolve
        })
      }
      if (url.endsWith('/v1/account/titles/equip')) {
        return jsonResponse(200, {
          ok: true,
          data: { equippedTitleId: 't-new', equippedTitle: titleB }
        })
      }
      seenPatchUrls.push(url)
      const body = JSON.parse(String(init?.body ?? '{}')) as { userNote: string | null }
      const rawId = decodeURIComponent(
        url.split('/v1/account/keepsakes/tickets/')[1]!.replace(/\/note$/, '')
      )
      return jsonResponse(200, { ok: true, data: { id: rawId, userNote: body.userNote } })
    })

    await fetchMobileCloudKeepsakes('https://sync.foxletters.com', { page: 1, pageSize: 10 })

    // 1) Update all 3 ticket kinds
    await updateMobileCloudTicketNote(redeemId, exact200, 'https://sync.foxletters.com', 1)
    await updateMobileCloudTicketNote(wechatOrderId, '', 'https://sync.foxletters.com', 1)
    await updateMobileCloudTicketNote(
      alipayOrderId,
      emojiMultiLine,
      'https://sync.foxletters.com',
      1
    )

    expect(seenPatchUrls).toEqual([
      `https://sync.foxletters.com/v1/account/keepsakes/tickets/${redeemId}/note`,
      `https://sync.foxletters.com/v1/account/keepsakes/tickets/${encodeURIComponent(wechatOrderId)}/note`,
      `https://sync.foxletters.com/v1/account/keepsakes/tickets/${encodeURIComponent(alipayOrderId)}/note`
    ])
    expect(getCachedKeepsakes('usr-mix', 1)?.redeemedTickets.map((t) => t.userNote)).toEqual([
      exact200,
      null,
      emojiMultiLine
    ])

    // 2) Concurrent slow GET /titles/equipped MUST NOT overwrite newer PUT /titles/equip!
    const slowTitleReq = fetchMobileCloudEquippedTitle('https://sync.foxletters.com')
    await equipMobileCloudTitle('t-new', 'https://sync.foxletters.com')
    expect(getCachedKeepsakes('usr-mix', 1)?.equippedTitleId).toBe('t-new')

    slowEquippedTitleDeferred.resolve?.(
      jsonResponse(200, { ok: true, data: { equippedTitleId: 't-old', equippedTitle: titleA } })
    )
    await slowTitleReq
    expect(getCachedKeepsakes('usr-mix', 1)?.equippedTitleId).toBe('t-new')
    expect((await mobileBaiShouCloudSessionStore.getSessionState()).user?.equippedTitle?.id).toBe(
      't-new'
    )
  })
})
