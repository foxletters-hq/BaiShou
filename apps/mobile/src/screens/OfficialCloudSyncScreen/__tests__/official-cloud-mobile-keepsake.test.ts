import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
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
import {
  mobileBaiShouCloudSessionStore,
  subscribeMobileCloudSessionChange
} from '../../../services/mobile-baishou-cloud-session.store'
import { mergeMobileOverviewWithSessionUser } from '../official-cloud-mobile.utils'

const here = dirname(fileURLToPath(import.meta.url))
const screenDir = join(here, '..')

function jsonResponse(status: number, payload: unknown): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { 'content-type': 'application/json' }
  })
}

describe('Mobile Official Cloud Keepsakes v2 (Pure White Promise, SWR Cache, Pagination & Leather Bookplate)', () => {
  beforeEach(() => {
    storageMap.clear()
    clearCachedKeepsakes()
    mobileBaiShouCloudSessionStore.resetCacheForTesting()
    vi.restoreAllMocks()
  })

  it('syncs equippedTitle & SWR page cache on keepsakes fetch/equip/note update, and clears cleanly on logout or account switch', async () => {
    const pureTitle: BaiShouCloudUserTitleDto = {
      id: 't-pure-1',
      label: '纯白的约定',
      stylePreset: 'pure',
      description: '守护初见时那份纯白无瑕的约定',
      grantedAt: '2026-12-01T00:00:00.000Z',
      i18nKey: 'pure_white_promise'
    }
    const keepsakesPayload: BaiShouCloudAccountKeepsakesDto = {
      equippedTitleId: 't-pure-1',
      titles: [pureTitle],
      redeemedTickets: [
        {
          id: 'tk-mob-1',
          codeMasked: 'BS-1111-****-2222',
          plainCode: 'BS-1111-ABCD-2222',
          planId: 'breeze_quarterly',
          durationDays: 93,
          adminMessage: '夏风轻拂',
          userNote: null,
          redeemedAt: '2026-12-02T00:00:00.000Z',
          ticketKind: 'redeem_code'
        }
      ],
      ticketsPagination: {
        page: 1,
        pageSize: 10,
        total: 15,
        totalPages: 2
      }
    }

    await mobileBaiShouCloudSessionStore.saveAuthSession({
      apiBaseUrl: 'https://sync.foxletters.com',
      accessToken: 'mob-tok-alice',
      refreshToken: 'mob-ref-alice',
      expiresInSeconds: 3600,
      user: {
        id: 'usr-alice',
        email: 'alice@example.com',
        nickname: 'Alice',
        avatarUrl: null,
        hasE2eeMasterKey: false
      }
    })

    const requestedUrls: string[] = []
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input)
      requestedUrls.push(url)
      if (url.includes('/v1/account/keepsakes') && !url.includes('/tickets/')) {
        return jsonResponse(200, { ok: true, data: keepsakesPayload })
      }
      if (url.endsWith('/v1/account/titles/equip')) {
        const body = JSON.parse(String(init?.body ?? '{}')) as { titleId: string | null }
        return jsonResponse(200, {
          ok: true,
          data: {
            equippedTitleId: body.titleId,
            equippedTitle: body.titleId ? pureTitle : null
          }
        })
      }
      return jsonResponse(200, {
        ok: true,
        data: {
          id: 'tk-mob-1',
          userNote: (JSON.parse(String(init?.body ?? '{}')) as { userNote: string | null }).userNote
        }
      })
    })

    const fetched = await fetchMobileCloudKeepsakes('https://sync.foxletters.com', {
      page: 1,
      pageSize: 10
    })
    expect(requestedUrls[0]).toBe(
      'https://sync.foxletters.com/v1/account/keepsakes?page=1&pageSize=10'
    )
    expect(fetched.ticketsPagination?.total).toBe(15)
    expect(getCachedKeepsakes('usr-alice', 1)?.equippedTitleId).toBe('t-pure-1')
    expect((await mobileBaiShouCloudSessionStore.getSessionState()).user?.equippedTitle).toEqual(
      pureTitle
    )

    // Same-user re-login preserves cached equippedTitle & SWR cache
    const sameUserRelogin = await mobileBaiShouCloudSessionStore.saveAuthSession({
      apiBaseUrl: 'https://sync.foxletters.com',
      accessToken: 'mob-tok-alice-2',
      refreshToken: 'mob-ref-alice-2',
      expiresInSeconds: 3600,
      user: {
        id: 'usr-alice',
        email: 'alice@example.com',
        nickname: 'Alice',
        avatarUrl: null,
        hasE2eeMasterKey: false
      }
    })
    expect(sameUserRelogin.user?.equippedTitle?.label).toBe('纯白的约定')
    expect(getCachedKeepsakes('usr-alice', 1)).not.toBeNull()

    // Save ticket note updates SWR cache immediately
    const noteRes = await updateMobileCloudTicketNote(
      'tk-mob-1',
      '旅途纪念',
      'https://sync.foxletters.com'
    )
    expect(noteRes).toEqual({ id: 'tk-mob-1', userNote: '旅途纪念' })
    expect(getCachedKeepsakes('usr-alice', 1)?.redeemedTickets[0]?.userNote).toBe('旅途纪念')

    // Unequip title -> clears both session.user.equippedTitle and SWR cache equippedTitleId
    await equipMobileCloudTitle(null, 'https://sync.foxletters.com')
    expect((await mobileBaiShouCloudSessionStore.getSessionState()).user?.equippedTitle).toBeNull()
    expect(getCachedKeepsakes('usr-alice', 1)?.equippedTitleId).toBeNull()

    // Equip again, then switch directly to User B -> User B must NOT inherit Alice's equippedTitle or SWR cache
    await equipMobileCloudTitle('t-pure-1', 'https://sync.foxletters.com')
    expect((await mobileBaiShouCloudSessionStore.getSessionState()).user?.equippedTitle?.id).toBe(
      't-pure-1'
    )

    const switchedUserB = await mobileBaiShouCloudSessionStore.saveAuthSession({
      apiBaseUrl: 'https://sync.foxletters.com',
      accessToken: 'mob-tok-bob',
      refreshToken: 'mob-ref-bob',
      expiresInSeconds: 3600,
      user: {
        id: 'usr-bob',
        email: 'bob@example.com',
        nickname: 'Bob',
        avatarUrl: null,
        hasE2eeMasterKey: false
      }
    })
    expect(switchedUserB.user?.equippedTitle).toBeUndefined()
    expect(getCachedKeepsakes('usr-alice', 1)).toBeNull()

    // Logout -> clears auth & SWR cache
    const loggedOut = await mobileBaiShouCloudSessionStore.clearAuth()
    expect(loggedOut.loggedIn).toBe(false)
    expect(loggedOut.user).toBeNull()
    expect(fetchSpy).toHaveBeenCalled()
  })

  it('silently refreshes equippedTitle via GET /v1/account/titles/equipped (with 404 fallback) even when avatarUrl is already set and session.user.equippedTitle is null', async () => {
    const pureTitle: BaiShouCloudUserTitleDto = {
      id: 't-pure-swr',
      label: '纯白的约定',
      stylePreset: 'pure',
      description: '守护初见时那份纯白无瑕的约定',
      grantedAt: '2026-12-01T00:00:00.000Z',
      i18nKey: 'pure_white_promise'
    }
    const adminGrantedTitle: BaiShouCloudUserTitleDto = {
      id: 't-amber-admin',
      label: '秋晓同行者',
      stylePreset: 'amber',
      description: '后台授予纪念',
      grantedAt: '2026-12-03T00:00:00.000Z',
      i18nKey: null
    }

    await mobileBaiShouCloudSessionStore.saveAuthSession({
      apiBaseUrl: 'https://sync.foxletters.com',
      accessToken: 'mob-tok-avatar',
      refreshToken: 'mob-ref-avatar',
      expiresInSeconds: 3600,
      user: {
        id: 'usr-avatar',
        email: 'alice@example.com',
        nickname: 'Alice',
        avatarUrl: 'data:image/webp;base64,AAAA',
        hasE2eeMasterKey: true,
        equippedTitle: null
      }
    })

    let mode: '200' | '404' = '200'
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input)
      if (url.endsWith('/v1/account/titles/equipped')) {
        if (mode === '200') {
          return jsonResponse(200, {
            ok: true,
            data: { equippedTitleId: pureTitle.id, equippedTitle: pureTitle }
          })
        }
        return jsonResponse(404, {
          ok: false,
          error: { code: 'NOT_FOUND', message: 'Not Found' }
        })
      }
      if (url.endsWith('/v1/account/me')) {
        return jsonResponse(200, {
          ok: true,
          data: {
            user: {
              id: 'usr-avatar',
              email: 'alice@example.com',
              nickname: 'Alice',
              avatarUrl: 'data:image/webp;base64,AAAA',
              hasE2eeMasterKey: true,
              createdAt: '2026-12-01T00:00:00.000Z',
              equippedTitle: adminGrantedTitle
            },
            subscription: null,
            activeDeviceCount: 1
          }
        })
      }
      return jsonResponse(404, { ok: false })
    })

    let changeCount = 0
    const unsub = subscribeMobileCloudSessionChange(() => {
      changeCount += 1
    })
    try {
      const res1 = await fetchMobileCloudEquippedTitle('https://sync.foxletters.com')
      expect(res1.equippedTitle).toEqual(pureTitle)
      expect((await mobileBaiShouCloudSessionStore.getSessionState()).user?.equippedTitle).toEqual(
        pureTitle
      )
      expect(changeCount).toBe(1)

      // Fetching identical equippedTitle again does NOT trigger redundant session persistence/events
      await fetchMobileCloudEquippedTitle('https://sync.foxletters.com')
      expect(changeCount).toBe(1)

      // Legacy server 404 fallback smoothly reads equippedTitle from /v1/account/me
      mode = '404'
      const resFallback = await fetchMobileCloudEquippedTitle('https://sync.foxletters.com')
      expect(resFallback.equippedTitle).toEqual(adminGrantedTitle)
      expect((await mobileBaiShouCloudSessionStore.getSessionState()).user?.equippedTitle).toEqual(
        adminGrantedTitle
      )
      expect(changeCount).toBe(2)

      // Optimistic overview merge updates equippedTitle immediately while preserving createdAt
      const merged = mergeMobileOverviewWithSessionUser(
        {
          user: {
            id: 'usr-avatar',
            email: 'alice@example.com',
            nickname: 'Alice',
            avatarUrl: 'data:image/webp;base64,AAAA',
            hasE2eeMasterKey: true,
            createdAt: '2026-10-04T00:00:00.000Z',
            equippedTitle: null
          },
          subscription: null,
          activeDeviceCount: 1
        },
        (await mobileBaiShouCloudSessionStore.getSessionState()).user
      )
      expect(merged?.user.equippedTitle).toEqual(adminGrantedTitle)
      expect(merged?.user.createdAt).toBe('2026-10-04T00:00:00.000Z')
    } finally {
      unsub()
    }
  })

  it('enforces safe modal scroll rules, warm leather Ex Libris, SVG sheen badge/stub, postmark stamp, and zero Flower2 on mobile', () => {
    const modalSrc = readFileSync(join(screenDir, 'OfficialCloudMobileKeepsakeModal.tsx'), 'utf8')
    const exLibrisSrc = readFileSync(join(screenDir, 'OfficialCloudMobileExLibrisCard.tsx'), 'utf8')
    const ticketCardSrc = readFileSync(
      join(screenDir, 'OfficialCloudMobileKeepsakeTicketCard.tsx'),
      'utf8'
    )
    const titleShowcaseSrc = readFileSync(
      join(screenDir, 'OfficialCloudMobileTitleShowcaseCard.tsx'),
      'utf8'
    )
    const stylesSrc = readFileSync(join(screenDir, 'official-cloud-keepsake.styles.ts'), 'utf8')
    const cardSrc = readFileSync(join(screenDir, 'OfficialCloudMobileAccountCard.tsx'), 'utf8')
    const settingsHeaderSrc = readFileSync(
      join(screenDir, '../SettingsScreen/components/SettingsProfileHeader.tsx'),
      'utf8'
    )
    const settingsCloudAvatarHookSrc = readFileSync(
      join(screenDir, '../SettingsScreen/components/useSettingsCloudAvatar.tsx').replace(
        '.tsx',
        '.ts'
      ),
      'utf8'
    )
    const nativeBadgeSrc = readFileSync(
      join(screenDir, '../../../../../packages/ui/src/native/CloudUserTitleBadge/index.tsx'),
      'utf8'
    )

    expect(modalSrc).toContain('useOfficialCloudModalMaxHeight()')
    expect(modalSrc).toContain('contentMaxHeight={modalMaxHeight}')
    expect(modalSrc).not.toContain('keepsake_modal_title')
    expect(modalSrc).not.toContain('云端纪念册')
    expect(exLibrisSrc).toContain('我的纪念册')
    expect(modalSrc).toContain('<SegmentedControl<KeepsakeTab>')
    expect(modalSrc).toContain('<SegmentedContent')
    expect(modalSrc).toContain('showsVerticalScrollIndicator')
    expect(modalSrc).toContain('keyboardShouldPersistTaps="handled"')
    expect(modalSrc).toContain('mobile-keepsake-pagination')
    expect(stylesSrc).toContain('paddingRight: sharedTokens.spacing.mdTight')

    // Ex Libris uses warm leather brown, never sakura pink
    expect(exLibrisSrc).toContain('mobile-keepsake-ex-libris')
    expect(exLibrisSrc).toContain('EX LIBRIS · KEEPSAKE')
    expect(exLibrisSrc).toContain('resolveKeepsakeLeatherTheme')
    expect(exLibrisSrc).not.toContain('sakuraPalette')

    // Ticket stub & Title showcase & Native Badge: SVG gradients + postmark stamp + pedestal + zero Flower2
    expect(ticketCardSrc).toContain('formatKeepsakeTicketPlanSummary')
    expect(ticketCardSrc).toContain('mobile-keepsake-ticket-stamp-')
    expect(ticketCardSrc).toContain('mobile-keepsake-note-save-')
    expect(ticketCardSrc).toContain('mobile-keepsake-note-error-')
    expect(ticketCardSrc).toContain('isKeepsakePaymentOrderTicket')
    expect(modalSrc).toContain('getKeepsakesCacheMutationEpoch')
    expect(modalSrc).toContain('closeOnBackdropPress={!editingTicketId && !savingNoteId}')
    expect(modalSrc).toContain('Keyboard.dismiss()')
    expect(ticketCardSrc).toContain('colors.textSecondary')
    expect(ticketCardSrc).not.toContain('Flower2')
    expect(titleShowcaseSrc).toContain('mobile-keepsake-title-pedestal-')
    expect(titleShowcaseSrc).toContain('colors.textSecondary')
    const cardsStylesSrc = readFileSync(
      join(screenDir, 'official-cloud-keepsake-cards.styles.ts'),
      'utf8'
    )
    expect(cardsStylesSrc).toMatch(/adminQuoteText:\s*\{[^}]*fontStyle:\s*'italic'/s)
    expect(cardsStylesSrc).toMatch(/titleDesc:\s*\{[^}]*fontStyle:\s*'italic'/s)
    expect(nativeBadgeSrc).toContain('LinearGradient')
    expect(nativeBadgeSrc).toContain('Polygon')
    expect(nativeBadgeSrc).not.toContain('Flower2')

    expect(cardSrc).toContain('official-cloud-mobile-keepsake-btn')
    expect(cardSrc).toContain('official-cloud-mobile-title-badge')
    expect(settingsHeaderSrc).toContain('settings-profile-cloud-title-badge')
    expect(settingsCloudAvatarHookSrc).toContain('fetchMobileCloudEquippedTitle')
    expect(settingsCloudAvatarHookSrc).not.toContain('session.user?.equippedTitle === undefined')
    expect(modalSrc).toContain('每一张票根都会自动印上日期纪念章，并可随时添加你的私人备注')
  })

  it('places keepsake button on the right of profile row and groups logout with account deletion in the card footer', () => {
    const cardSrc = readFileSync(join(screenDir, 'OfficialCloudMobileAccountCard.tsx'), 'utf8')
    const cardStylesSrc = readFileSync(
      join(screenDir, 'official-cloud-account-card.styles.ts'),
      'utf8'
    )
    const deletionSrc = readFileSync(
      join(screenDir, 'OfficialCloudMobileDeletionSection.tsx'),
      'utf8'
    )

    const topActionsMatch = cardSrc.match(/<View style=\{styles\.topActions\}>([\s\S]*?)<\/View>/)
    expect(topActionsMatch?.[1]).toContain('official-cloud-mobile-keepsake-btn')
    expect(topActionsMatch?.[1]).not.toContain('btn_logout')

    const topActionsStyleMatch = cardStylesSrc.match(/topActions:\s*\{([\s\S]*?)\}/)
    expect(topActionsStyleMatch?.[1]).toContain("flexDirection: 'row'")
    expect(topActionsStyleMatch?.[1]).not.toContain("flexDirection: 'column'")

    const deletionUsageIdx = cardSrc.indexOf('<OfficialCloudMobileDeletionSection')
    const logoutBtnIdx = cardSrc.indexOf('official-cloud-mobile-logout-btn')
    expect(deletionUsageIdx).toBeGreaterThan(-1)
    expect(logoutBtnIdx).toBeGreaterThan(deletionUsageIdx)
    expect(cardSrc.slice(deletionUsageIdx)).toContain('footerAction={')

    expect(deletionSrc).toContain('footerAction?: React.ReactNode')
    expect(deletionSrc).toContain('deletion-fallback-footer')
    expect(deletionSrc).toContain('deletion-cooling-footer')
    expect(deletionSrc).toContain("justifyContent: 'space-between'")
  })

  it('saves paid-order ticket notes with URL-encoded order:<uuid> and blocks stale in-flight keepsakes fetch from reverting saved notes', async () => {
    const orderTicketId = 'order:00000000-0000-4000-8000-000000000401'
    const basePayload: BaiShouCloudAccountKeepsakesDto = {
      equippedTitleId: null,
      titles: [],
      redeemedTickets: [
        {
          id: orderTicketId,
          codeMasked: 'ORDER-8899ABCD',
          plainCode: 'BS202612038899ABCD',
          planId: 'serene_monthly',
          durationDays: 31,
          adminMessage: null,
          userNote: null,
          redeemedAt: '2026-12-03T10:00:00.000Z',
          ticketKind: 'payment_order'
        }
      ],
      ticketsPagination: { page: 1, pageSize: 10, total: 1, totalPages: 1 }
    }

    await mobileBaiShouCloudSessionStore.saveAuthSession({
      apiBaseUrl: 'https://sync.foxletters.com',
      accessToken: 'mob-tok-race',
      refreshToken: 'mob-ref-race',
      expiresInSeconds: 3600,
      user: {
        id: 'usr-race',
        email: 'race@example.com',
        nickname: 'RaceUser',
        avatarUrl: null,
        hasE2eeMasterKey: false
      }
    })

    const staleFetchDeferred: { resolve: ((res: Response) => void) | null } = { resolve: null }
    let keepsakesGetCount = 0
    const patchCalls: Array<{ url: string; method?: string; body: unknown }> = []

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input)
      if (url.includes('/v1/account/keepsakes') && !url.includes('/tickets/')) {
        keepsakesGetCount += 1
        if (keepsakesGetCount === 1) {
          return jsonResponse(200, { ok: true, data: basePayload })
        }
        return await new Promise<Response>((resolve) => {
          staleFetchDeferred.resolve = resolve
        })
      }
      const parsedBody = JSON.parse(String(init?.body ?? '{}')) as { userNote: string | null }
      patchCalls.push({ url, method: init?.method, body: parsedBody })
      return jsonResponse(200, {
        ok: true,
        data: { id: orderTicketId, userNote: parsedBody.userNote }
      })
    })

    // Initial load warms SWR cache
    await fetchMobileCloudKeepsakes('https://sync.foxletters.com', { page: 1, pageSize: 10 })
    expect(getCachedKeepsakes('usr-race', 1)?.redeemedTickets[0]?.userNote).toBeNull()

    // Start background revalidation (stays in-flight)
    const staleFetchPromise = fetchMobileCloudKeepsakes('https://sync.foxletters.com', {
      page: 1,
      pageSize: 10
    })

    // User saves paid-order ticket note while background GET is still in-flight
    const saved = await updateMobileCloudTicketNote(
      orderTicketId,
      '移动端实付票根手账',
      'https://sync.foxletters.com',
      1
    )
    expect(saved).toEqual({ id: orderTicketId, userNote: '移动端实付票根手账' })
    expect(patchCalls[0]).toEqual({
      url: 'https://sync.foxletters.com/v1/account/keepsakes/tickets/order%3A00000000-0000-4000-8000-000000000401/note',
      method: 'PATCH',
      body: { userNote: '移动端实付票根手账' }
    })
    expect(getCachedKeepsakes('usr-race', 1)?.redeemedTickets[0]?.userNote).toBe(
      '移动端实付票根手账'
    )

    // Stale background GET finishes with old userNote: null -> MUST NOT overwrite cache!
    staleFetchDeferred.resolve?.(jsonResponse(200, { ok: true, data: basePayload }))
    const staleResult = await staleFetchPromise
    expect(staleResult.redeemedTickets[0]?.userNote).toBe('移动端实付票根手账')
    expect(getCachedKeepsakes('usr-race', 1)?.redeemedTickets[0]?.userNote).toBe(
      '移动端实付票根手账'
    )
  })
})
