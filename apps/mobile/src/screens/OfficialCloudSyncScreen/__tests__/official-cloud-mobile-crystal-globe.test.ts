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
  type BaiShouCloudUserTitleDto
} from '@baishou/shared'
import {
  equipMobileCloudTitle,
  fetchMobileCloudEquippedTitle,
  fetchMobileCloudKeepsakes
} from '../../../services/mobile-baishou-cloud-keepsakes.service'
import { mobileBaiShouCloudSessionStore } from '../../../services/mobile-baishou-cloud-session.store'

const here = dirname(fileURLToPath(import.meta.url))
const screenDir = join(here, '..')

function jsonResponse(status: number, payload: unknown): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { 'content-type': 'application/json' }
  })
}

describe('Mobile Official Cloud Crystal Globe Keepsake Template', () => {
  beforeEach(() => {
    storageMap.clear()
    clearCachedKeepsakes()
    mobileBaiShouCloudSessionStore.resetCacheForTesting()
    vi.restoreAllMocks()
  })

  it('passes through and leniently normalizes crystal globe visualConfig across SWR cache and AsyncStorage without breaking legacy titles', async () => {
    const legacyTitle: BaiShouCloudUserTitleDto = {
      id: 't-legacy-1',
      label: '初见之约',
      stylePreset: 'pure',
      description: '传统经典信物',
      grantedAt: '2026-12-01T00:00:00.000Z',
      i18nKey: null
    }
    const rawGlobeTitle = {
      id: 't-globe-1',
      label: '冬日水晶球',
      stylePreset: 'serene' as const,
      description: '雪花落在玻璃球里',
      grantedAt: '2026-12-05T00:00:00.000Z',
      i18nKey: null,
      visualConfig: {
        templateType: 'crystal_globe',
        foregroundColor: '#60a5fa',
        backgroundColor: '#0f172a',
        innerContent: {
          particles: 'snow',
          centerpiece: 'snowman',
          accents: ['snowman', 'violin', 'violin', 'starlight_tree', 'music_box'],
          plaqueText: '  Alice 2026  '
        }
      }
    } as unknown as BaiShouCloudUserTitleDto
    const rawFutureUnknownTitle = {
      id: 't-globe-future',
      label: '未来版本信物',
      stylePreset: 'amber' as const,
      description: null,
      grantedAt: '2026-12-06T00:00:00.000Z',
      i18nKey: null,
      visualConfig: {
        templateType: 'crystal_globe',
        foregroundColor: 'not-a-color',
        backgroundColor: '#1c1917',
        innerContent: {
          particles: 'future_petals',
          centerpiece: 'future_castle',
          accents: ['unknown_prop', 'grand_piano'],
          plaqueText: '一二三四五六七八九十十一十二十三十四十五十六'
        }
      }
    } as unknown as BaiShouCloudUserTitleDto

    await mobileBaiShouCloudSessionStore.saveAuthSession({
      apiBaseUrl: 'https://sync.foxletters.com',
      accessToken: 'mob-tok-globe',
      refreshToken: 'mob-ref-globe',
      expiresInSeconds: 3600,
      user: {
        id: 'usr-alice-globe',
        email: 'user@example.com',
        nickname: 'Alice',
        avatarUrl: null,
        hasE2eeMasterKey: false
      }
    })

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input)
      if (url.includes('/v1/account/keepsakes')) {
        return jsonResponse(200, {
          ok: true,
          data: {
            equippedTitleId: 't-globe-1',
            titles: [legacyTitle, rawGlobeTitle, rawFutureUnknownTitle],
            redeemedTickets: [],
            ticketsPagination: { page: 1, pageSize: 10, total: 0, totalPages: 1 }
          }
        })
      }
      if (url.endsWith('/v1/account/titles/equip')) {
        return jsonResponse(200, {
          ok: true,
          data: {
            equippedTitleId: 't-globe-1',
            equippedTitle: rawGlobeTitle
          }
        })
      }
      if (url.endsWith('/v1/account/titles/equipped')) {
        return jsonResponse(200, {
          ok: true,
          data: {
            equippedTitleId: 't-globe-1',
            equippedTitle: rawGlobeTitle
          }
        })
      }
      return jsonResponse(404, { ok: false })
    })

    const fetched = await fetchMobileCloudKeepsakes('https://sync.foxletters.com')
    expect(fetched.titles[0]).toEqual(legacyTitle)
    expect(fetched.titles[0]).not.toHaveProperty('visualConfig')

    expect(fetched.titles[1]?.visualConfig).toEqual({
      templateType: 'crystal_globe',
      foregroundColor: '#60A5FA',
      backgroundColor: '#0F172A',
      innerContent: {
        particles: 'snow',
        centerpiece: 'snowman',
        accents: ['violin', 'starlight_tree'],
        plaqueText: 'Alice 2026'
      }
    })

    expect(fetched.titles[2]?.visualConfig).toEqual({
      templateType: 'crystal_globe',
      foregroundColor: '#C084FC',
      backgroundColor: '#1C1917',
      innerContent: {
        particles: 'snow',
        centerpiece: 'snowman',
        accents: ['grand_piano'],
        plaqueText: '一二三四五六七八九十十一十二十三'
      }
    })

    // Cache isolation: mutating returned accents must not pollute SWR cache
    fetched.titles[1]!.visualConfig!.innerContent.accents.length = 0
    expect(
      getCachedKeepsakes('usr-alice-globe', 1)?.titles[1]?.visualConfig?.innerContent.accents
    ).toEqual(['violin', 'starlight_tree'])

    // Session AsyncStorage persistence preserves normalized visualConfig
    const sessionAfterFetch = await mobileBaiShouCloudSessionStore.getSessionState()
    expect(sessionAfterFetch.user?.equippedTitle?.visualConfig?.innerContent.plaqueText).toBe(
      'Alice 2026'
    )

    const equipRes = await equipMobileCloudTitle('t-globe-1', 'https://sync.foxletters.com')
    expect(equipRes.equippedTitle?.visualConfig?.foregroundColor).toBe('#60A5FA')

    const equippedRes = await fetchMobileCloudEquippedTitle('https://sync.foxletters.com')
    expect(equippedRes.equippedTitle?.visualConfig?.innerContent.centerpiece).toBe('snowman')
  })

  it('wires CrystalGlobeKeepsake into mobile title showcase card with focus/tab pause and preserves classic layout', () => {
    const showcaseSrc = readFileSync(
      join(screenDir, 'OfficialCloudMobileTitleShowcaseCard.tsx'),
      'utf8'
    )
    const titlesTabSrc = readFileSync(
      join(screenDir, 'OfficialCloudMobileKeepsakeTitlesTab.tsx'),
      'utf8'
    )
    const modalSrc = readFileSync(join(screenDir, 'OfficialCloudMobileKeepsakeModal.tsx'), 'utf8')

    expect(showcaseSrc).toContain('resolveUserTitleVisualConfig(item)')
    expect(showcaseSrc).toContain('<CrystalGlobeKeepsake')
    expect(showcaseSrc).toContain('paused={animationsPaused}')
    expect(showcaseSrc).toContain('official_cloud.keepsake_crystal_globe_tag')
    expect(showcaseSrc).toContain('official_cloud.keepsake_crystal_globe_shake_hint')
    expect(showcaseSrc).toContain('official_cloud.keepsake_crystal_globe_plaque_label')
    expect(showcaseSrc).toContain('<CloudUserTitleBadge title={item} size="md" />')

    expect(titlesTabSrc).toContain('NavigationContext')
    expect(titlesTabSrc).toContain('animationsPaused')
    expect(modalSrc).toContain("animationsPaused={!visible || activeTab !== 'titles'}")
  })
})
