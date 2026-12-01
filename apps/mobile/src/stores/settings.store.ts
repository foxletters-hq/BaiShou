import { useSyncExternalStore } from 'react'
import AsyncStorage from '@react-native-async-storage/async-storage'
import { DEFAULT_COMPRESS_IMAGES_ON_INSERT } from '@baishou/shared'

export const MOBILE_COMPRESS_IMAGES_STORAGE_KEY = 'baishou_mobile_compress_images_on_insert'
const DEFAULT_MOBILE_COMPRESS_IMAGES_ON_INSERT = DEFAULT_COMPRESS_IMAGES_ON_INSERT

export interface MobileSettingsManagerLike {
  get: <T = unknown>(key: string) => Promise<T | null | undefined>
  set: (key: string, value: unknown) => Promise<void>
}

export interface MobileSettingsStoreState {
  compressImagesOnInsert: boolean
  hydrated: boolean
  setCompressImagesOnInsert: (
    enabled: boolean,
    settingsManager?: MobileSettingsManagerLike | null
  ) => Promise<void>
  hydrateCompressImagesOnInsert: (
    settingsManager?: MobileSettingsManagerLike | null
  ) => Promise<boolean>
}

let currentCompressImagesOnInsert: boolean = DEFAULT_MOBILE_COMPRESS_IMAGES_ON_INSERT
let currentHydrated = false
let hydratingPromise: Promise<boolean> | null = null
let mutationSeq = 0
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

function applyHydratedCompressImagesValue(val: boolean): boolean {
  if (currentCompressImagesOnInsert !== val || !currentHydrated) {
    currentCompressImagesOnInsert = val
    currentHydrated = true
    emitChange()
  }
  return val
}

async function readCompressImagesFromSettingsKey(
  settingsManager: MobileSettingsManagerLike,
  key: 'feature_settings' | 'settings'
): Promise<boolean | undefined> {
  try {
    const record = await settingsManager.get<Record<string, unknown>>(key)
    if (typeof record?.compressImagesOnInsert === 'boolean') {
      return record.compressImagesOnInsert
    }
  } catch {
    // ignore single-key failure and allow fallback
  }
  return undefined
}

async function writeCompressImagesToSettingsKey(
  settingsManager: MobileSettingsManagerLike,
  key: 'feature_settings' | 'settings',
  enabled: boolean
): Promise<void> {
  try {
    const existing = (await settingsManager.get<Record<string, unknown>>(key)) ?? {}
    await settingsManager.set(key, {
      ...existing,
      compressImagesOnInsert: enabled
    })
  } catch {
    // AsyncStorage already persisted fallback value
  }
}

export async function hydrateMobileCompressImagesOnInsert(
  settingsManager?: MobileSettingsManagerLike | null
): Promise<boolean> {
  const startSeq = mutationSeq
  if (settingsManager) {
    // 优先读取与桌面端同步的 feature_settings，其次兼容旧版移动端写入的 settings
    const fromFeatures = await readCompressImagesFromSettingsKey(
      settingsManager,
      'feature_settings'
    )
    if (mutationSeq !== startSeq) {
      return currentCompressImagesOnInsert
    }
    const resolved =
      typeof fromFeatures === 'boolean'
        ? fromFeatures
        : await readCompressImagesFromSettingsKey(settingsManager, 'settings')

    if (mutationSeq !== startSeq) {
      return currentCompressImagesOnInsert
    }

    if (typeof resolved === 'boolean') {
      applyHydratedCompressImagesValue(resolved)
      await AsyncStorage.setItem(MOBILE_COMPRESS_IMAGES_STORAGE_KEY, resolved ? '1' : '0').catch(
        () => {}
      )
      return resolved
    }
  }

  if (currentHydrated) {
    return currentCompressImagesOnInsert
  }

  if (hydratingPromise) {
    return hydratingPromise
  }

  const asyncStartSeq = mutationSeq
  hydratingPromise = (async () => {
    try {
      const raw = await AsyncStorage.getItem(MOBILE_COMPRESS_IMAGES_STORAGE_KEY)
      if (mutationSeq !== asyncStartSeq) {
        return currentCompressImagesOnInsert
      }
      if (raw === '0' || raw === 'false') {
        currentCompressImagesOnInsert = false
      } else if (raw === '1' || raw === 'true') {
        currentCompressImagesOnInsert = true
      } else {
        currentCompressImagesOnInsert = DEFAULT_MOBILE_COMPRESS_IMAGES_ON_INSERT
      }
      currentHydrated = true
      emitChange()
    } catch {
      if (mutationSeq !== asyncStartSeq) {
        return currentCompressImagesOnInsert
      }
      currentCompressImagesOnInsert = DEFAULT_MOBILE_COMPRESS_IMAGES_ON_INSERT
      currentHydrated = true
      emitChange()
    } finally {
      hydratingPromise = null
    }
    return currentCompressImagesOnInsert
  })()

  return hydratingPromise
}

export async function setMobileCompressImagesOnInsert(
  enabled: boolean,
  settingsManager?: MobileSettingsManagerLike | null
): Promise<void> {
  const next = Boolean(enabled)
  const mySeq = ++mutationSeq
  currentCompressImagesOnInsert = next
  currentHydrated = true
  emitChange()

  await AsyncStorage.setItem(MOBILE_COMPRESS_IMAGES_STORAGE_KEY, next ? '1' : '0').catch(() => {})

  if (settingsManager) {
    // 若异步写入期间已有更新的用户操作，放弃过时写盘避免回滚
    if (mutationSeq !== mySeq) return
    // 同时写入 feature_settings（跨端同步 SSOT）与 settings（旧版移动端兼容）
    await writeCompressImagesToSettingsKey(settingsManager, 'feature_settings', next)
    if (mutationSeq !== mySeq) return
    await writeCompressImagesToSettingsKey(settingsManager, 'settings', next)
  }
}

export async function getMobileCompressImagesOnInsert(
  settingsManager?: MobileSettingsManagerLike | null
): Promise<boolean> {
  return hydrateMobileCompressImagesOnInsert(settingsManager)
}

export function resetMobileSettingsStoreForTesting(): void {
  currentCompressImagesOnInsert = DEFAULT_MOBILE_COMPRESS_IMAGES_ON_INSERT
  currentHydrated = false
  hydratingPromise = null
  mutationSeq = 0
  emitChange()
}

function buildSnapshot(): MobileSettingsStoreState {
  return {
    compressImagesOnInsert: currentCompressImagesOnInsert,
    hydrated: currentHydrated,
    setCompressImagesOnInsert: setMobileCompressImagesOnInsert,
    hydrateCompressImagesOnInsert: hydrateMobileCompressImagesOnInsert
  }
}

let cachedSnapshot: MobileSettingsStoreState = buildSnapshot()

function getSnapshot(): MobileSettingsStoreState {
  if (
    cachedSnapshot.compressImagesOnInsert !== currentCompressImagesOnInsert ||
    cachedSnapshot.hydrated !== currentHydrated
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
