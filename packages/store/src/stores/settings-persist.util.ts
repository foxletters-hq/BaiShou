import { logger, normalizeUiFontSizeLevel } from '@baishou/shared'
import {
  normalizeStoreDiaryEditorShortcuts,
  syncDiaryEditorShortcutsBridge,
  type StoreDiaryEditorShortcutsMap
} from './diary-editor-shortcuts.util'
import {
  normalizeStoreDiaryHeadingColors,
  syncDiaryHeadingColorsBridge,
  type StoreDiaryHeadingColorsMap
} from './diary-editor-heading-colors.util'
import type { AppThemeMode, SettingsState, SettingsStore } from './settings.store.types'

export interface WindowSettingsPreferencesBridge {
  getAppSettings?: () => Promise<Record<string, unknown> | null>
  patchAppSettings?: (patch: Record<string, unknown>) => Promise<unknown>
  getFeatures?: () => Promise<Record<string, unknown> | null>
  setFeatures?: (features: Record<string, unknown>) => Promise<unknown>
}

const VALID_THEME_MODES = new Set<AppThemeMode>(['light', 'dark', 'system'])
const HEX_COLOR_RE = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i

export function normalizeSyncedThemeColor(raw: unknown): string | null {
  if (typeof raw !== 'string') return null
  const trimmed = raw.trim()
  if (!trimmed) return null
  if (HEX_COLOR_RE.test(trimmed)) {
    return trimmed.toUpperCase()
  }
  return trimmed
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value))
}

export function persistMainAppSettingsPatch(patch: Record<string, unknown>, label: string): void {
  if (typeof window === 'undefined') return
  const settingsBridge = (window as { api?: { settings?: WindowSettingsPreferencesBridge } }).api
    ?.settings
  if (typeof settingsBridge?.patchAppSettings !== 'function') return
  void settingsBridge.patchAppSettings(patch).catch((err: unknown) => {
    logger.warn(`[SettingsStore] Failed to persist ${label} to main app settings`, {
      error: err instanceof Error ? err.message : String(err)
    })
  })
}

export interface ExtractedUiPreferencesPatch {
  patch: Partial<SettingsState>
  nextShortcuts?: StoreDiaryEditorShortcutsMap
  nextHeadingColors?: StoreDiaryHeadingColorsMap
  nextLocale?: string
}

/**
 * 从主进程 `settings` 与 `feature_settings` 提取需要回灌到前端 store 的 UI 偏好变更。
 * 规则：
 * - 若磁盘未定义某字段，绝不覆盖用户旧本地 localStorage 偏好；
 * - 若磁盘存在明确且合法的配置值，仅在与当前值存在差异时产出 patch；
 * - 主题色优先读取 `seedColor`（移动端写入键），为空时回退 `themeColor`。
 */
export function extractUiPreferencesPatchFromMain(
  appSettings: Record<string, unknown> | null | undefined,
  featureSettings: Record<string, unknown> | null | undefined,
  current: Pick<
    SettingsState,
    | 'themeMode'
    | 'useGlassmorphism'
    | 'locale'
    | 'themeColor'
    | 'fontSizeLevel'
    | 'showTopBarVaultSwitcher'
    | 'compressImagesOnInsert'
    | 'newDiaryFocusFragment'
    | 'diaryEditorShortcuts'
    | 'headingColors'
  >
): ExtractedUiPreferencesPatch {
  const patch: Partial<SettingsState> = {}
  let nextShortcuts: StoreDiaryEditorShortcutsMap | undefined
  let nextHeadingColors: StoreDiaryHeadingColorsMap | undefined
  let nextLocale: string | undefined

  const app = isPlainRecord(appSettings) ? appSettings : null
  const features = isPlainRecord(featureSettings) ? featureSettings : null

  if (app) {
    const rawThemeMode = app.themeMode
    if (
      typeof rawThemeMode === 'string' &&
      VALID_THEME_MODES.has(rawThemeMode as AppThemeMode) &&
      rawThemeMode !== current.themeMode
    ) {
      patch.themeMode = rawThemeMode as AppThemeMode
    }

    const rawColor =
      normalizeSyncedThemeColor(app.seedColor) ?? normalizeSyncedThemeColor(app.themeColor)
    const currentNormalizedColor = normalizeSyncedThemeColor(current.themeColor)
    if (rawColor && rawColor !== currentNormalizedColor) {
      patch.themeColor = rawColor
    }

    if (typeof app.fontSizeLevel === 'number' && Number.isFinite(app.fontSizeLevel)) {
      const normalizedLevel = normalizeUiFontSizeLevel(app.fontSizeLevel)
      if (normalizedLevel !== current.fontSizeLevel) {
        patch.fontSizeLevel = normalizedLevel
      }
    }

    if (
      typeof app.useGlassmorphism === 'boolean' &&
      app.useGlassmorphism !== current.useGlassmorphism
    ) {
      patch.useGlassmorphism = app.useGlassmorphism
    }

    if (
      typeof app.showTopBarVaultSwitcher === 'boolean' &&
      app.showTopBarVaultSwitcher !== current.showTopBarVaultSwitcher
    ) {
      patch.showTopBarVaultSwitcher = app.showTopBarVaultSwitcher
    }
  }

  const rawLanguage =
    (typeof app?.language === 'string' && app.language.trim()) ||
    (typeof features?.language === 'string' && features.language.trim()) ||
    ''
  if (rawLanguage && rawLanguage !== current.locale) {
    patch.locale = rawLanguage
    nextLocale = rawLanguage
  }

  if (features) {
    if (
      typeof features.compressImagesOnInsert === 'boolean' &&
      features.compressImagesOnInsert !== current.compressImagesOnInsert
    ) {
      patch.compressImagesOnInsert = features.compressImagesOnInsert
    }

    if (
      typeof features.newDiaryFocusFragment === 'boolean' &&
      features.newDiaryFocusFragment !== current.newDiaryFocusFragment
    ) {
      patch.newDiaryFocusFragment = features.newDiaryFocusFragment
    }

    if (isPlainRecord(features.diaryEditorShortcuts)) {
      const normalizedShortcuts = normalizeStoreDiaryEditorShortcuts(features.diaryEditorShortcuts)
      const currentShortcuts = normalizeStoreDiaryEditorShortcuts(current.diaryEditorShortcuts)
      if (JSON.stringify(normalizedShortcuts) !== JSON.stringify(currentShortcuts)) {
        patch.diaryEditorShortcuts = normalizedShortcuts
        nextShortcuts = normalizedShortcuts
      }
    }

    if (isPlainRecord(features.headingColors)) {
      const normalizedHeadingColors = normalizeStoreDiaryHeadingColors(features.headingColors)
      const currentHeadingColors = normalizeStoreDiaryHeadingColors(current.headingColors)
      if (JSON.stringify(normalizedHeadingColors) !== JSON.stringify(currentHeadingColors)) {
        patch.headingColors = normalizedHeadingColors
        nextHeadingColors = normalizedHeadingColors
      }
    }
  }

  return {
    patch,
    ...(nextShortcuts ? { nextShortcuts } : {}),
    ...(nextHeadingColors ? { nextHeadingColors } : {}),
    ...(nextLocale ? { nextLocale } : {})
  }
}

export function partializeSettingsState(state: SettingsStore) {
  return {
    themeMode: state.themeMode,
    useGlassmorphism: state.useGlassmorphism,
    locale: state.locale,
    themeColor: state.themeColor,
    fontSizeLevel: normalizeUiFontSizeLevel(state.fontSizeLevel),
    showTopBarVaultSwitcher: Boolean(state.showTopBarVaultSwitcher),
    compressImagesOnInsert: state.compressImagesOnInsert !== false,
    newDiaryFocusFragment: Boolean(state.newDiaryFocusFragment),
    diaryEditorShortcuts: normalizeStoreDiaryEditorShortcuts(state.diaryEditorShortcuts),
    headingColors: normalizeStoreDiaryHeadingColors(state.headingColors)
  }
}

export function mergePersistedSettingsState(
  persisted: unknown,
  current: SettingsStore
): SettingsStore {
  const p = (persisted ?? {}) as Partial<SettingsState>
  const mergedShortcuts = normalizeStoreDiaryEditorShortcuts(
    p.diaryEditorShortcuts ?? current.diaryEditorShortcuts
  )
  const mergedHeadingColors = normalizeStoreDiaryHeadingColors(
    p.headingColors ?? current.headingColors
  )
  syncDiaryEditorShortcutsBridge(mergedShortcuts, false)
  syncDiaryHeadingColorsBridge(mergedHeadingColors, false)
  return {
    ...current,
    ...p,
    fontSizeLevel: normalizeUiFontSizeLevel(
      p.fontSizeLevel !== undefined ? p.fontSizeLevel : current.fontSizeLevel
    ),
    showTopBarVaultSwitcher:
      typeof p.showTopBarVaultSwitcher === 'boolean'
        ? p.showTopBarVaultSwitcher
        : current.showTopBarVaultSwitcher,
    compressImagesOnInsert:
      typeof p.compressImagesOnInsert === 'boolean'
        ? p.compressImagesOnInsert
        : current.compressImagesOnInsert,
    newDiaryFocusFragment:
      typeof p.newDiaryFocusFragment === 'boolean'
        ? p.newDiaryFocusFragment
        : current.newDiaryFocusFragment,
    diaryEditorShortcuts: mergedShortcuts,
    headingColors: mergedHeadingColors
  }
}

export function rehydrateSettingsStorage(state?: SettingsStore): void {
  if (!state || typeof window === 'undefined') return
  const shortcuts = normalizeStoreDiaryEditorShortcuts(state.diaryEditorShortcuts)
  syncDiaryEditorShortcutsBridge(shortcuts, false)
  syncDiaryHeadingColorsBridge(normalizeStoreDiaryHeadingColors(state.headingColors), false)

  // 若主进程已有同步配置，则只从主进程回灌 UI 偏好，绝不反向用旧 localStorage 覆写磁盘
  if (typeof state.hydrateUiPreferencesFromMain === 'function') {
    void state.hydrateUiPreferencesFromMain().catch(() => {})
  }
}
