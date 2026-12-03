import { act, cleanup, renderHook, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type {
  BaiShouCloudAccountOverviewDto,
  BaiShouCloudEquipTitleResultDto,
  BaiShouCloudSessionStateDto,
  BaiShouCloudUserTitleDto
} from '@baishou/shared'

vi.mock('react-i18next', async (importOriginal) => {
  const actual = await importOriginal<typeof import('react-i18next')>()
  return {
    ...actual,
    useTranslation: () => ({
      t: (_key: string, fallback?: string) => fallback ?? _key
    })
  }
})

vi.mock('@baishou/ui', () => ({
  useToast: () => ({
    showSuccess: vi.fn(),
    showError: vi.fn()
  })
}))

import { useDesktopCloudAccountAvatar } from '../useDesktopCloudAccountAvatar'

const PURE_TITLE: BaiShouCloudUserTitleDto = {
  id: 'title-pure-1',
  label: '纯白的约定',
  stylePreset: 'pure',
  description: '守护初见时那份纯白无瑕的约定',
  grantedAt: '2026-12-01T00:00:00.000Z',
  i18nKey: 'pure_white_promise'
}

describe('useDesktopCloudAccountAvatar SWR equippedTitle refresh', () => {
  afterEach(() => {
    cleanup()
    vi.restoreAllMocks()
  })

  it('renders cached avatar on frame 0 and silently fetches latest equippedTitle even when avatarUrl is already set and session.user.equippedTitle is null', async () => {
    let resolveEquipped!: (val: BaiShouCloudEquipTitleResultDto) => void
    const getSessionState = vi.fn<() => Promise<BaiShouCloudSessionStateDto>>().mockResolvedValue({
      apiBaseUrl: 'https://sync.foxletters.com',
      loggedIn: true,
      unlocked: true,
      deviceId: 'desktop-dev-1',
      user: {
        id: 'user-alice',
        email: 'alice@example.com',
        nickname: 'Alice',
        avatarUrl: 'data:image/webp;base64,UklGRh4AAABXRUJQVlA4TBEAAAAvAAAAAAfQ//73v/+BiOh/AAA=',
        hasE2eeMasterKey: true,
        equippedTitle: null
      }
    })
    const getEquippedTitle = vi.fn(
      () =>
        new Promise<BaiShouCloudEquipTitleResultDto>((resolve) => {
          resolveEquipped = resolve
        })
    )
    const getAccountOverview = vi.fn()

    ;(window as unknown as { api: unknown }).api = {
      baishouCloud: {
        getSessionState,
        getEquippedTitle,
        getAccountOverview
      }
    }

    const { result } = renderHook(() => useDesktopCloudAccountAvatar())

    // Step 1: Immediate cached render (0ms after session read, while getEquippedTitle is pending)
    await waitFor(() => {
      expect(result.current?.isLoggedIn).toBe(true)
      expect(result.current?.accountName).toBe('Alice')
      expect(result.current?.equippedTitle).toBeNull()
    })
    expect(getEquippedTitle).toHaveBeenCalledTimes(1)
    expect(getAccountOverview).not.toHaveBeenCalled()

    // Step 2: Background getEquippedTitle resolves -> updates personal profile card badge
    await act(async () => {
      resolveEquipped({ equippedTitleId: PURE_TITLE.id, equippedTitle: PURE_TITLE })
    })

    await waitFor(() => {
      expect(result.current?.equippedTitle).toEqual(PURE_TITLE)
    })
  })

  it('smoothly falls back to getAccountOverview when main process bridge lacks baishouCloud:getEquippedTitle', async () => {
    const getSessionState = vi.fn<() => Promise<BaiShouCloudSessionStateDto>>().mockResolvedValue({
      apiBaseUrl: 'https://sync.foxletters.com',
      loggedIn: true,
      unlocked: true,
      deviceId: 'desktop-dev-2',
      user: {
        id: 'user-bob',
        email: 'bob@example.com',
        nickname: 'Bob',
        avatarUrl: 'https://sync.foxletters.com/bob.webp',
        hasE2eeMasterKey: true,
        equippedTitle: null
      }
    })
    const getEquippedTitle = vi
      .fn()
      .mockRejectedValue(
        new Error(
          "Error invoking remote method 'baishouCloud:getEquippedTitle': No handler registered for 'baishouCloud:getEquippedTitle'"
        )
      )
    const getAccountOverview = vi
      .fn<() => Promise<BaiShouCloudAccountOverviewDto>>()
      .mockResolvedValue({
        user: {
          id: 'user-bob',
          email: 'bob@example.com',
          nickname: 'Bob',
          avatarUrl: 'https://sync.foxletters.com/bob.webp',
          hasE2eeMasterKey: true,
          createdAt: '2026-12-01T00:00:00.000Z',
          equippedTitle: PURE_TITLE
        },
        subscription: null,
        activeDeviceCount: 1
      })

    ;(window as unknown as { api: unknown }).api = {
      baishouCloud: {
        getSessionState,
        getEquippedTitle,
        getAccountOverview
      }
    }

    const { result } = renderHook(() => useDesktopCloudAccountAvatar())

    await waitFor(() => {
      expect(result.current?.equippedTitle).toEqual(PURE_TITLE)
    })
    expect(getEquippedTitle).toHaveBeenCalledTimes(1)
    expect(getAccountOverview).toHaveBeenCalledTimes(1)
  })
})
