import { useSyncExternalStore } from 'react'
import AsyncStorage from '@react-native-async-storage/async-storage'
import {
  DIARY_EDITOR_HEADING_COLORS_STORAGE_KEY,
  normalizeDiaryHeadingColor,
  normalizeDiaryHeadingColors,
  type DiaryHeadingColorsMap,
  type DiaryHeadingLevel
} from '@baishou/ui/native'
import type { MobileSettingsManagerLike } from './settings.store'

export interface MobileDiaryHeadingColorsStoreState {
  headingColors: DiaryHeadingColorsMap
  hydrated: boolean
  hydrateHeadingColors: (
    settingsManager?: MobileSettingsManagerLike | null
  ) => Promise<DiaryHeadingColorsMap>
  setHeadingColor: (
    level: DiaryHeadingLevel,
    color: string | null,
    settingsManager?: MobileSettingsManagerLike | null
  ) => Promise<DiaryHeadingColorsMap>
  resetAllHeadingColors: (
    settingsManager?: MobileSettingsManagerLike | null
  ) => Promise<DiaryHeadingColorsMap>
}

let currentHeadingColors: DiaryHeadingColorsMap = {}
let currentHydrated = false
let hydratingPromise: Promise<DiaryHeadingColorsMap> | null = null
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

function sameColorsMap(a: DiaryHeadingColorsMap, b: DiaryHeadingColorsMap): boolean {
  const keysA = Object.keys(a) as DiaryHeadingLevel[]
  const keysB = Object.keys(b) as DiaryHeadingLevel[]
  if (keysA.length !== keysB.length) return false
  return keysA.every((k) => a[k] === b[k])
}

async function persistMobileDiaryHeadingColors(
  next: DiaryHeadingColorsMap,
  settingsManager?: MobileSettingsManagerLike | null
): Promise<void> {
  await AsyncStorage.setItem(DIARY_EDITOR_HEADING_COLORS_STORAGE_KEY, JSON.stringify(next)).catch(
    () => {}
  )

  if (settingsManager) {
    try {
      const existing =
        (await settingsManager.get<Record<string, unknown>>('feature_settings')) ?? {}
      await settingsManager.set('feature_settings', {
        ...existing,
        headingColors: next
      })
    } catch {
      // AsyncStorage already persisted fallback value
    }
  }
}

export async function hydrateMobileDiaryHeadingColors(
  settingsManager?: MobileSettingsManagerLike | null
): Promise<DiaryHeadingColorsMap> {
  if (settingsManager) {
    try {
      const featureSettings = await settingsManager.get<Record<string, unknown>>('feature_settings')
      if (featureSettings && typeof featureSettings.headingColors === 'object') {
        const normalized = normalizeDiaryHeadingColors(featureSettings.headingColors)
        if (!sameColorsMap(currentHeadingColors, normalized) || !currentHydrated) {
          currentHeadingColors = normalized
          currentHydrated = true
          emitChange()
        }
        await AsyncStorage.setItem(
          DIARY_EDITOR_HEADING_COLORS_STORAGE_KEY,
          JSON.stringify(normalized)
        ).catch(() => {})
        return normalized
      }
    } catch {
      // fallback to AsyncStorage
    }
  }

  if (currentHydrated) return currentHeadingColors
  if (hydratingPromise) return hydratingPromise

  hydratingPromise = (async () => {
    try {
      const raw = await AsyncStorage.getItem(DIARY_EDITOR_HEADING_COLORS_STORAGE_KEY)
      currentHeadingColors = raw ? normalizeDiaryHeadingColors(JSON.parse(raw)) : {}
    } catch {
      currentHeadingColors = {}
    } finally {
      currentHydrated = true
      hydratingPromise = null
      emitChange()
    }
    return currentHeadingColors
  })()

  return hydratingPromise
}

export async function setMobileDiaryHeadingColor(
  level: DiaryHeadingLevel,
  color: string | null,
  settingsManager?: MobileSettingsManagerLike | null
): Promise<DiaryHeadingColorsMap> {
  const next = normalizeDiaryHeadingColors(currentHeadingColors)
  if (color === null || color.trim() === '') {
    delete next[level]
  } else {
    const normalized = normalizeDiaryHeadingColor(color)
    if (!normalized) return currentHeadingColors
    next[level] = normalized
  }
  currentHeadingColors = next
  currentHydrated = true
  emitChange()
  await persistMobileDiaryHeadingColors(next, settingsManager)
  return next
}

export async function resetAllMobileDiaryHeadingColors(
  settingsManager?: MobileSettingsManagerLike | null
): Promise<DiaryHeadingColorsMap> {
  const next: DiaryHeadingColorsMap = {}
  currentHeadingColors = next
  currentHydrated = true
  emitChange()
  await persistMobileDiaryHeadingColors(next, settingsManager)
  return next
}

export function resetMobileDiaryHeadingColorsStoreForTesting(): void {
  currentHeadingColors = {}
  currentHydrated = false
  hydratingPromise = null
  emitChange()
}

function buildSnapshot(): MobileDiaryHeadingColorsStoreState {
  return {
    headingColors: currentHeadingColors,
    hydrated: currentHydrated,
    hydrateHeadingColors: hydrateMobileDiaryHeadingColors,
    setHeadingColor: setMobileDiaryHeadingColor,
    resetAllHeadingColors: resetAllMobileDiaryHeadingColors
  }
}

let cachedSnapshot: MobileDiaryHeadingColorsStoreState = buildSnapshot()

function getSnapshot(): MobileDiaryHeadingColorsStoreState {
  if (
    cachedSnapshot.headingColors !== currentHeadingColors ||
    cachedSnapshot.hydrated !== currentHydrated
  ) {
    cachedSnapshot = buildSnapshot()
  }
  return cachedSnapshot
}

type HeadingColorsSelector<T> = (state: MobileDiaryHeadingColorsStoreState) => T

export function useMobileDiaryHeadingColorsStore(): MobileDiaryHeadingColorsStoreState
export function useMobileDiaryHeadingColorsStore<T>(selector: HeadingColorsSelector<T>): T
export function useMobileDiaryHeadingColorsStore<T>(
  selector?: HeadingColorsSelector<T>
): T | MobileDiaryHeadingColorsStoreState {
  const getSelected = (): T | MobileDiaryHeadingColorsStoreState =>
    selector ? selector(getSnapshot()) : getSnapshot()
  return useSyncExternalStore(subscribe, getSelected, getSelected)
}

useMobileDiaryHeadingColorsStore.getState = getSnapshot
