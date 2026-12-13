import { useSyncExternalStore } from 'react'
import AsyncStorage from '@react-native-async-storage/async-storage'
import {
  DEFAULT_COMPRESS_IMAGES_ON_INSERT,
  DEFAULT_NEW_DIARY_FOCUS_FRAGMENT
} from '@baishou/shared'

export const MOBILE_COMPRESS_IMAGES_STORAGE_KEY = 'baishou_mobile_compress_images_on_insert'
export const MOBILE_NEW_DIARY_FOCUS_FRAGMENT_STORAGE_KEY = 'baishou_mobile_new_diary_focus_fragment'

export interface MobileSettingsManagerLike {
  get: <T = unknown>(key: string) => Promise<T | null | undefined>
  set: (key: string, value: unknown) => Promise<void>
}

export interface MobileSettingsStoreState {
  compressImagesOnInsert: boolean
  hydrated: boolean
  newDiaryFocusFragment: boolean
  focusFragmentHydrated: boolean
  setCompressImagesOnInsert: (
    enabled: boolean,
    settingsManager?: MobileSettingsManagerLike | null
  ) => Promise<void>
  hydrateCompressImagesOnInsert: (
    settingsManager?: MobileSettingsManagerLike | null
  ) => Promise<boolean>
  setNewDiaryFocusFragment: (
    enabled: boolean,
    settingsManager?: MobileSettingsManagerLike | null
  ) => Promise<void>
  hydrateNewDiaryFocusFragment: (
    settingsManager?: MobileSettingsManagerLike | null
  ) => Promise<boolean>
}

const listeners = new Set<() => void>()

function emitChange(): void {
  for (const listener of listeners) {
    listener()
  }
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

async function readBoolFromSettingsKey(
  settingsManager: MobileSettingsManagerLike,
  key: 'feature_settings' | 'settings',
  field: string
): Promise<boolean | undefined> {
  try {
    const record = await settingsManager.get<Record<string, unknown>>(key)
    if (typeof record?.[field] === 'boolean') {
      return record[field]
    }
  } catch {
    // ignore single-key failure and allow fallback
  }
  return undefined
}

async function writeBoolToSettingsKey(
  settingsManager: MobileSettingsManagerLike,
  key: 'feature_settings' | 'settings',
  field: string,
  enabled: boolean
): Promise<void> {
  try {
    const existing = (await settingsManager.get<Record<string, unknown>>(key)) ?? {}
    await settingsManager.set(key, {
      ...existing,
      [field]: enabled
    })
  } catch {
    // AsyncStorage already persisted fallback value
  }
}

function createMobileBoolPreference(options: {
  storageKey: string
  settingsField: string
  defaultValue: boolean
}) {
  let currentValue = options.defaultValue
  let currentHydrated = false
  let hydratingPromise: Promise<boolean> | null = null
  let mutationSeq = 0

  const applyHydrated = (val: boolean): boolean => {
    if (currentValue !== val || !currentHydrated) {
      currentValue = val
      currentHydrated = true
      emitChange()
    }
    return val
  }

  const hydrate = async (settingsManager?: MobileSettingsManagerLike | null): Promise<boolean> => {
    const startSeq = mutationSeq
    if (settingsManager) {
      const fromFeatures = await readBoolFromSettingsKey(
        settingsManager,
        'feature_settings',
        options.settingsField
      )
      if (mutationSeq !== startSeq) {
        return currentValue
      }
      const resolved =
        typeof fromFeatures === 'boolean'
          ? fromFeatures
          : await readBoolFromSettingsKey(settingsManager, 'settings', options.settingsField)

      if (mutationSeq !== startSeq) {
        return currentValue
      }

      if (typeof resolved === 'boolean') {
        applyHydrated(resolved)
        await AsyncStorage.setItem(options.storageKey, resolved ? '1' : '0').catch(() => {})
        return resolved
      }
    }

    if (currentHydrated) {
      return currentValue
    }

    if (hydratingPromise) {
      return hydratingPromise
    }

    const asyncStartSeq = mutationSeq
    hydratingPromise = (async () => {
      try {
        const raw = await AsyncStorage.getItem(options.storageKey)
        if (mutationSeq !== asyncStartSeq) {
          return currentValue
        }
        if (raw === '0' || raw === 'false') {
          currentValue = false
        } else if (raw === '1' || raw === 'true') {
          currentValue = true
        } else {
          currentValue = options.defaultValue
        }
        currentHydrated = true
        emitChange()
      } catch {
        if (mutationSeq !== asyncStartSeq) {
          return currentValue
        }
        currentValue = options.defaultValue
        currentHydrated = true
        emitChange()
      } finally {
        hydratingPromise = null
      }
      return currentValue
    })()

    return hydratingPromise
  }

  const set = async (
    enabled: boolean,
    settingsManager?: MobileSettingsManagerLike | null
  ): Promise<void> => {
    const next = Boolean(enabled)
    const mySeq = ++mutationSeq
    currentValue = next
    currentHydrated = true
    emitChange()

    await AsyncStorage.setItem(options.storageKey, next ? '1' : '0').catch(() => {})

    if (settingsManager) {
      if (mutationSeq !== mySeq) return
      await writeBoolToSettingsKey(settingsManager, 'feature_settings', options.settingsField, next)
      if (mutationSeq !== mySeq) return
      await writeBoolToSettingsKey(settingsManager, 'settings', options.settingsField, next)
    }
  }

  const resetForTesting = (): void => {
    currentValue = options.defaultValue
    currentHydrated = false
    hydratingPromise = null
    mutationSeq = 0
  }

  return {
    getValue: () => currentValue,
    isHydrated: () => currentHydrated,
    hydrate,
    set,
    resetForTesting
  }
}

const compressImagesPref = createMobileBoolPreference({
  storageKey: MOBILE_COMPRESS_IMAGES_STORAGE_KEY,
  settingsField: 'compressImagesOnInsert',
  defaultValue: DEFAULT_COMPRESS_IMAGES_ON_INSERT
})

const focusFragmentPref = createMobileBoolPreference({
  storageKey: MOBILE_NEW_DIARY_FOCUS_FRAGMENT_STORAGE_KEY,
  settingsField: 'newDiaryFocusFragment',
  defaultValue: DEFAULT_NEW_DIARY_FOCUS_FRAGMENT
})

export const hydrateMobileCompressImagesOnInsert = compressImagesPref.hydrate
export const setMobileCompressImagesOnInsert = compressImagesPref.set
export const getMobileCompressImagesOnInsert = compressImagesPref.hydrate

export const hydrateMobileNewDiaryFocusFragment = focusFragmentPref.hydrate
export const setMobileNewDiaryFocusFragment = focusFragmentPref.set
export const getMobileNewDiaryFocusFragment = focusFragmentPref.hydrate

export function resetMobileSettingsStoreForTesting(): void {
  compressImagesPref.resetForTesting()
  focusFragmentPref.resetForTesting()
  emitChange()
}

function buildSnapshot(): MobileSettingsStoreState {
  return {
    compressImagesOnInsert: compressImagesPref.getValue(),
    hydrated: compressImagesPref.isHydrated(),
    newDiaryFocusFragment: focusFragmentPref.getValue(),
    focusFragmentHydrated: focusFragmentPref.isHydrated(),
    setCompressImagesOnInsert: setMobileCompressImagesOnInsert,
    hydrateCompressImagesOnInsert: hydrateMobileCompressImagesOnInsert,
    setNewDiaryFocusFragment: setMobileNewDiaryFocusFragment,
    hydrateNewDiaryFocusFragment: hydrateMobileNewDiaryFocusFragment
  }
}

let cachedSnapshot: MobileSettingsStoreState = buildSnapshot()

function getSnapshot(): MobileSettingsStoreState {
  if (
    cachedSnapshot.compressImagesOnInsert !== compressImagesPref.getValue() ||
    cachedSnapshot.hydrated !== compressImagesPref.isHydrated() ||
    cachedSnapshot.newDiaryFocusFragment !== focusFragmentPref.getValue() ||
    cachedSnapshot.focusFragmentHydrated !== focusFragmentPref.isHydrated()
  ) {
    cachedSnapshot = buildSnapshot()
  }
  return cachedSnapshot
}

type MobileSettingsSelector<T> = (state: MobileSettingsStoreState) => T

export function useMobileSettingsStore(): MobileSettingsStoreState
export function useMobileSettingsStore<T>(selector: MobileSettingsSelector<T>): T
export function useMobileSettingsStore<T>(
  selector?: MobileSettingsSelector<T>
): T | MobileSettingsStoreState {
  const getSelected = (): T | MobileSettingsStoreState =>
    selector ? selector(getSnapshot()) : getSnapshot()
  return useSyncExternalStore(subscribe, getSelected, getSelected)
}

useMobileSettingsStore.getState = getSnapshot
