import { beforeEach, describe, expect, it, vi } from 'vitest'

const storageMap = new Map<string, string>()

vi.mock('@react-native-async-storage/async-storage', () => ({
  default: {
    getItem: vi.fn(async (key: string) => storageMap.get(key) ?? null),
    setItem: vi.fn(async (key: string, value: string) => {
      storageMap.set(key, value)
    })
  }
}))

import {
  MOBILE_COMPRESS_IMAGES_STORAGE_KEY,
  MOBILE_NEW_DIARY_FOCUS_FRAGMENT_STORAGE_KEY,
  getMobileCompressImagesOnInsert,
  getMobileNewDiaryFocusFragment,
  hydrateMobileCompressImagesOnInsert,
  hydrateMobileNewDiaryFocusFragment,
  resetMobileSettingsStoreForTesting,
  setMobileCompressImagesOnInsert,
  setMobileNewDiaryFocusFragment,
  useMobileSettingsStore,
  type MobileSettingsManagerLike
} from '../settings.store'

describe('mobile settings.store compressImagesOnInsert', () => {
  beforeEach(() => {
    storageMap.clear()
    vi.clearAllMocks()
    resetMobileSettingsStoreForTesting()
  })

  it('defaults compressImagesOnInsert to true when neither settingsManager nor AsyncStorage has a value', async () => {
    expect(useMobileSettingsStore.getState().compressImagesOnInsert).toBe(true)
    const val = await getMobileCompressImagesOnInsert(null)
    expect(val).toBe(true)
    expect(useMobileSettingsStore.getState().hydrated).toBe(true)
  })

  it('prioritizes feature_settings (synced with desktop) over legacy settings and AsyncStorage', async () => {
    storageMap.set(MOBILE_COMPRESS_IMAGES_STORAGE_KEY, '0')
    const backing: Record<string, Record<string, unknown>> = {
      feature_settings: { compressImagesOnInsert: true, language: 'zh' },
      settings: { compressImagesOnInsert: false }
    }
    const settingsManager: MobileSettingsManagerLike = {
      get: vi.fn(async (key: string) => backing[key] as never),
      set: vi.fn(async (key: string, value: unknown) => {
        backing[key] = value as Record<string, unknown>
      })
    }

    const val = await hydrateMobileCompressImagesOnInsert(settingsManager)
    expect(val).toBe(true)
    expect(useMobileSettingsStore.getState().compressImagesOnInsert).toBe(true)
    expect(storageMap.get(MOBILE_COMPRESS_IMAGES_STORAGE_KEY)).toBe('1')
  })

  it('falls back to legacy settings key when feature_settings does not specify compressImagesOnInsert', async () => {
    const backing: Record<string, Record<string, unknown>> = {
      feature_settings: { language: 'zh' },
      settings: { compressImagesOnInsert: false }
    }
    const settingsManager: MobileSettingsManagerLike = {
      get: vi.fn(async (key: string) => backing[key] as never),
      set: vi.fn(async () => {})
    }

    const val = await getMobileCompressImagesOnInsert(settingsManager)
    expect(val).toBe(false)
    expect(storageMap.get(MOBILE_COMPRESS_IMAGES_STORAGE_KEY)).toBe('0')
  })

  it('persists toggle updates to AsyncStorage, feature_settings, and legacy settings while preserving sibling keys', async () => {
    const backing: Record<string, Record<string, unknown>> = {
      feature_settings: { headingColors: { h1: '#2563EB' } },
      settings: { language: 'zh' }
    }
    const settingsManager: MobileSettingsManagerLike = {
      get: vi.fn(async (key: string) => backing[key] as never),
      set: vi.fn(async (key: string, value: unknown) => {
        backing[key] = value as Record<string, unknown>
      })
    }

    await setMobileCompressImagesOnInsert(false, settingsManager)

    expect(useMobileSettingsStore.getState().compressImagesOnInsert).toBe(false)
    expect(storageMap.get(MOBILE_COMPRESS_IMAGES_STORAGE_KEY)).toBe('0')
    expect(backing.feature_settings).toEqual({
      headingColors: { h1: '#2563EB' },
      compressImagesOnInsert: false
    })
    expect(backing.settings).toEqual({
      language: 'zh',
      compressImagesOnInsert: false
    })
  })

  it('falls back gracefully to AsyncStorage when settingsManager throws', async () => {
    storageMap.set(MOBILE_COMPRESS_IMAGES_STORAGE_KEY, '0')
    const settingsManager: MobileSettingsManagerLike = {
      get: vi.fn(async () => {
        throw new Error('sqlite unavailable')
      }),
      set: vi.fn(async () => {
        throw new Error('sqlite unavailable')
      })
    }

    expect(await getMobileCompressImagesOnInsert(settingsManager)).toBe(false)
    await setMobileCompressImagesOnInsert(true, settingsManager)
    expect(useMobileSettingsStore.getState().compressImagesOnInsert).toBe(true)
    expect(storageMap.get(MOBILE_COMPRESS_IMAGES_STORAGE_KEY)).toBe('1')
  })

  it('does not let an in-flight hydrate overwrite a newer setMobileCompressImagesOnInsert toggle', async () => {
    let resolveSlowGet!: (value: Record<string, unknown> | null) => void
    const slowSettingsManager: MobileSettingsManagerLike = {
      get: vi.fn(
        () =>
          new Promise<Record<string, unknown> | null>((resolve) => {
            resolveSlowGet = resolve
          }) as Promise<never>
      ),
      set: vi.fn(async () => {})
    }

    const hydratePromise = hydrateMobileCompressImagesOnInsert(slowSettingsManager)
    await setMobileCompressImagesOnInsert(false, null)

    // 旧的异步 hydrate 稍后返回旧值 true，不得覆盖用户刚刚关闭的状态
    resolveSlowGet({ compressImagesOnInsert: true })
    const hydratedVal = await hydratePromise

    expect(hydratedVal).toBe(false)
    expect(useMobileSettingsStore.getState().compressImagesOnInsert).toBe(false)
    expect(storageMap.get(MOBILE_COMPRESS_IMAGES_STORAGE_KEY)).toBe('0')
  })

  it('does not let a slow AsyncStorage hydrate roll back a concurrent toggle', async () => {
    const AsyncStorage = (await import('@react-native-async-storage/async-storage')).default
    let resolveStorage!: (value: string | null) => void
    vi.mocked(AsyncStorage.getItem).mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveStorage = resolve
        })
    )

    const hydratePromise = hydrateMobileCompressImagesOnInsert(null)
    await setMobileCompressImagesOnInsert(false, null)

    resolveStorage('1')
    const hydratedVal = await hydratePromise

    expect(hydratedVal).toBe(false)
    expect(useMobileSettingsStore.getState().compressImagesOnInsert).toBe(false)
    expect(storageMap.get(MOBILE_COMPRESS_IMAGES_STORAGE_KEY)).toBe('0')
  })

  it('defaults newDiaryFocusFragment to true and persists/hydrates across AsyncStorage and feature_settings', async () => {
    expect(useMobileSettingsStore.getState().newDiaryFocusFragment).toBe(true)
    expect(await getMobileNewDiaryFocusFragment(null)).toBe(true)
    expect(useMobileSettingsStore.getState().focusFragmentHydrated).toBe(true)

    const backing: Record<string, Record<string, unknown>> = {
      feature_settings: { compressImagesOnInsert: true },
      settings: { language: 'zh' }
    }
    const settingsManager: MobileSettingsManagerLike = {
      get: vi.fn(async (key: string) => backing[key] as never),
      set: vi.fn(async (key: string, value: unknown) => {
        backing[key] = value as Record<string, unknown>
      })
    }

    await setMobileNewDiaryFocusFragment(false, settingsManager)
    expect(useMobileSettingsStore.getState().newDiaryFocusFragment).toBe(false)
    expect(storageMap.get(MOBILE_NEW_DIARY_FOCUS_FRAGMENT_STORAGE_KEY)).toBe('0')
    expect(backing.feature_settings?.newDiaryFocusFragment).toBe(false)
    expect(backing.settings?.newDiaryFocusFragment).toBe(false)

    backing.feature_settings = { newDiaryFocusFragment: true }
    const hydrated = await hydrateMobileNewDiaryFocusFragment(settingsManager)
    expect(hydrated).toBe(true)
    expect(useMobileSettingsStore.getState().newDiaryFocusFragment).toBe(true)
  })
})
