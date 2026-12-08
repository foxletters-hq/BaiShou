import { i18n, logger, resolveAppUiLanguageFromSystemLocale } from '@baishou/shared'
import {
  ALL_SETTINGS_CONFIG_KEYS,
  fetchSettingsConfigKey,
  normalizeSettingsConfigKey,
  type SettingsConfigKey,
  type SettingsConfigSnapshot
} from '../settings-config.loader'
import { syncDiaryEditorShortcutsBridge } from './diary-editor-shortcuts.util'
import { syncDiaryHeadingColorsBridge } from './diary-editor-heading-colors.util'
import { extractUiPreferencesPatchFromMain } from './settings-persist.util'
import type { SettingsStore } from './settings.store.types'

const configLoadPromises = new Map<string, Promise<void>>()

let deferredWarmupGeneration = 0
let deferredWarmupTimer: ReturnType<typeof setTimeout> | null = null
let configSnapshotEpoch = 0
let uiPreferencesEpoch = 0

const DEFERRED_WARMUP_DELAY_MS = 2500

export type SettingsStoreSetter = (
  partial: Partial<SettingsStore> | ((state: SettingsStore) => Partial<SettingsStore>)
) => void

export function bumpConfigSnapshotEpoch(): number {
  configSnapshotEpoch += 1
  return configSnapshotEpoch
}

export function bumpUiPreferencesEpoch(): number {
  uiPreferencesEpoch += 1
  return uiPreferencesEpoch
}

export function getSettingsApi(): any | null {
  if (typeof window === 'undefined') return null
  return (window as any).api?.settings ?? null
}

function dedupeConfigLoad(batchKey: string, run: () => Promise<void>): Promise<void> {
  const existing = configLoadPromises.get(batchKey)
  if (existing) return existing
  const promise = run().finally(() => {
    configLoadPromises.delete(batchKey)
  })
  configLoadPromises.set(batchKey, promise)
  return promise
}

export async function loadSingleConfigKey(
  key: SettingsConfigKey,
  get: () => SettingsStore,
  set: SettingsStoreSetter,
  options?: { trackGlobalLoading?: boolean }
): Promise<void> {
  const requestEpoch = configSnapshotEpoch
  return dedupeConfigLoad(`${requestEpoch}:${key}`, async () => {
    const settingsApi = getSettingsApi()
    if (!settingsApi) return
    if (get().loadedConfigKeys.includes(key)) return

    const shouldTrackGlobalLoading = options?.trackGlobalLoading === true && !get().configHydrated

    set((state) => ({
      loadingConfigKeys: state.loadingConfigKeys.includes(key)
        ? state.loadingConfigKeys
        : [...state.loadingConfigKeys, key],
      ...(shouldTrackGlobalLoading ? { isLoading: true } : {})
    }))

    try {
      const patch = await fetchSettingsConfigKey(key, settingsApi)
      if (requestEpoch !== configSnapshotEpoch) return
      set((state) => {
        const mergedLoaded = [...new Set([...state.loadedConfigKeys, key])]
        const allLoaded = ALL_SETTINGS_CONFIG_KEYS.every((configKey) =>
          mergedLoaded.includes(configKey)
        )
        return {
          ...patch,
          loadedConfigKeys: mergedLoaded,
          loadingConfigKeys: state.loadingConfigKeys.filter((loadingKey) => loadingKey !== key),
          failedConfigKeys: state.failedConfigKeys.filter((failedKey) => failedKey !== key),
          configHydrated: allLoaded || state.configHydrated,
          ...(shouldTrackGlobalLoading && allLoaded ? { isLoading: false } : {})
        }
      })
    } catch (e) {
      logger.error('[SettingsStore] Failed to load config from IPC', e as Error)
      if (requestEpoch !== configSnapshotEpoch) return
      set((state) => ({
        loadingConfigKeys: state.loadingConfigKeys.filter((loadingKey) => loadingKey !== key),
        failedConfigKeys: [...new Set([...state.failedConfigKeys, key])],
        ...(shouldTrackGlobalLoading ? { isLoading: false } : {})
      }))
    }
  })
}

export async function hydrateConfigSnapshot(
  keys: SettingsConfigKey[],
  get: () => SettingsStore,
  set: SettingsStoreSetter,
  options?: { force?: boolean }
): Promise<void> {
  const settingsApi = getSettingsApi()
  if (!settingsApi) return

  const uniqueKeys = [...new Set(keys)]
  const missing = options?.force
    ? uniqueKeys
    : uniqueKeys.filter((key) => !get().loadedConfigKeys.includes(key))
  if (missing.length === 0) return

  const requestEpoch = configSnapshotEpoch
  const batchKey = `snapshot:${requestEpoch}:${missing.join(',')}`

  return dedupeConfigLoad(batchKey, async () => {
    set((state) => ({
      loadingConfigKeys: [...new Set([...state.loadingConfigKeys, ...missing])]
    }))

    try {
      if (typeof settingsApi.getConfigSnapshot === 'function') {
        const snapshot: SettingsConfigSnapshot =
          (await settingsApi.getConfigSnapshot(missing)) ?? {}
        if (requestEpoch !== configSnapshotEpoch) return
        const loadedKeys: SettingsConfigKey[] = []
        const failedKeys: SettingsConfigKey[] = []
        let mergedPatch: Partial<SettingsStore> = {}

        for (const key of missing) {
          if (snapshot[key] === undefined) {
            failedKeys.push(key)
            continue
          }
          mergedPatch = { ...mergedPatch, ...normalizeSettingsConfigKey(key, snapshot[key]) }
          loadedKeys.push(key)
        }

        set((state) => {
          const mergedLoaded = [...new Set([...state.loadedConfigKeys, ...loadedKeys])]
          const remainingLoading = state.loadingConfigKeys.filter((key) => !missing.includes(key))
          const allLoaded = ALL_SETTINGS_CONFIG_KEYS.every((configKey) =>
            mergedLoaded.includes(configKey)
          )
          return {
            ...mergedPatch,
            loadedConfigKeys: mergedLoaded,
            loadingConfigKeys: remainingLoading,
            failedConfigKeys: [...new Set([...state.failedConfigKeys, ...failedKeys])],
            configHydrated: allLoaded || state.configHydrated,
            ...(remainingLoading.length === 0 ? { isLoading: false } : {})
          }
        })
        return
      }

      const patches = await Promise.all(
        missing.map((key) => fetchSettingsConfigKey(key, settingsApi))
      )
      if (requestEpoch !== configSnapshotEpoch) return
      set((state) => {
        const mergedLoaded = [...new Set([...state.loadedConfigKeys, ...missing])]
        const remainingLoading = state.loadingConfigKeys.filter((key) => !missing.includes(key))
        const allLoaded = ALL_SETTINGS_CONFIG_KEYS.every((configKey) =>
          mergedLoaded.includes(configKey)
        )
        return {
          ...Object.assign({}, ...patches),
          loadedConfigKeys: mergedLoaded,
          loadingConfigKeys: remainingLoading,
          failedConfigKeys: state.failedConfigKeys.filter((key) => !missing.includes(key)),
          configHydrated: allLoaded || state.configHydrated,
          ...(remainingLoading.length === 0 ? { isLoading: false } : {})
        }
      })
    } catch (e) {
      logger.error('[SettingsStore] Failed to load config snapshot from IPC', e as Error)
      if (requestEpoch !== configSnapshotEpoch) return
      set((state) => {
        const remainingLoading = state.loadingConfigKeys.filter((key) => !missing.includes(key))
        return {
          loadingConfigKeys: remainingLoading,
          failedConfigKeys: [...new Set([...state.failedConfigKeys, ...missing])],
          ...(remainingLoading.length === 0 ? { isLoading: false } : {})
        }
      })
    }
  })
}

/**
 * 仅从主进程拉取 `settings` 与 `feature_settings` 并回灌到前端 UI 偏好状态。
 * 严禁任何反向写盘或主进程写入，确保冷启动与增量同步后零回环；
 * 通过单调递增的 `uiPreferencesEpoch` 防止慢速旧快照覆盖较新的用户修改或后续同步结果。
 */
export async function hydrateUiPreferencesFromMainSnapshot(
  get: () => SettingsStore,
  set: SettingsStoreSetter
): Promise<boolean> {
  const settingsApi = getSettingsApi()
  if (!settingsApi) return false

  const canReadApp = typeof settingsApi.getAppSettings === 'function'
  const canReadFeatures = typeof settingsApi.getFeatures === 'function'
  if (!canReadApp && !canReadFeatures) return false

  const requestEpoch = bumpUiPreferencesEpoch()

  const [appRes, featuresRes] = await Promise.allSettled([
    canReadApp ? settingsApi.getAppSettings() : Promise.resolve(null),
    canReadFeatures ? settingsApi.getFeatures() : Promise.resolve(null)
  ])

  if (requestEpoch !== uiPreferencesEpoch) return false

  const appSettings =
    appRes.status === 'fulfilled' && appRes.value && typeof appRes.value === 'object'
      ? (appRes.value as Record<string, unknown>)
      : null
  const featureSettings =
    featuresRes.status === 'fulfilled' && featuresRes.value && typeof featuresRes.value === 'object'
      ? (featuresRes.value as Record<string, unknown>)
      : null

  const { patch, nextShortcuts, nextHeadingColors, nextLocale } = extractUiPreferencesPatchFromMain(
    appSettings,
    featureSettings,
    get()
  )

  if (Object.keys(patch).length === 0) return false

  set(patch)

  if (nextShortcuts) {
    syncDiaryEditorShortcutsBridge(nextShortcuts, false)
  }
  if (nextHeadingColors) {
    syncDiaryHeadingColorsBridge(nextHeadingColors, false)
  }
  if (nextLocale) {
    const systemLang = typeof navigator !== 'undefined' ? navigator.language : 'zh'
    const resolvedUi =
      nextLocale === 'system' ? resolveAppUiLanguageFromSystemLocale(systemLang) : nextLocale
    if (i18n.language !== resolvedUi) {
      void i18n.changeLanguage(resolvedUi)
    }
  }

  return true
}

export function scheduleDeferredConfigWarmup(
  get: () => SettingsStore,
  set: SettingsStoreSetter
): void {
  deferredWarmupGeneration += 1
  const generation = deferredWarmupGeneration

  if (deferredWarmupTimer) {
    clearTimeout(deferredWarmupTimer)
    deferredWarmupTimer = null
  }

  deferredWarmupTimer = setTimeout(() => {
    deferredWarmupTimer = null
    if (generation !== deferredWarmupGeneration) return

    const missing = ALL_SETTINGS_CONFIG_KEYS.filter((key) => !get().loadedConfigKeys.includes(key))
    if (missing.length === 0) return

    void hydrateConfigSnapshot(missing, get, set)
  }, DEFERRED_WARMUP_DELAY_MS)
}

export function cancelDeferredConfigWarmup(): void {
  deferredWarmupGeneration += 1
  if (deferredWarmupTimer) {
    clearTimeout(deferredWarmupTimer)
    deferredWarmupTimer = null
  }
}
