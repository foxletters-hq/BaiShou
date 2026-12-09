export const DIARY_EDITOR_HEADING_COLORS_STORAGE_KEY = 'baishou_diary_editor_heading_colors_v1'
export const DIARY_EDITOR_HEADING_COLORS_UPDATED_EVENT =
  'baishou:diary-editor-heading-colors-updated'

export const STORE_DIARY_HEADING_LEVELS = ['h1', 'h2', 'h3', 'h4', 'h5', 'h6'] as const
export type StoreDiaryHeadingLevel = (typeof STORE_DIARY_HEADING_LEVELS)[number]
export type StoreDiaryHeadingColorsMap = Partial<Record<StoreDiaryHeadingLevel, string>>

const HEX3_RE = /^#([0-9a-f]{3})$/i
const HEX6_RE = /^#([0-9a-f]{6})$/i

export function normalizeStoreDiaryHeadingColor(raw: unknown): string | null {
  if (typeof raw !== 'string') return null
  const trimmed = raw.trim()
  if (!trimmed) return null
  const m6 = HEX6_RE.exec(trimmed)
  if (m6) return `#${m6[1]!.toLowerCase()}`
  const m3 = HEX3_RE.exec(trimmed)
  if (m3) {
    const [r, g, b] = m3[1]!.toLowerCase().split('')
    return `#${r}${r}${g}${g}${b}${b}`
  }
  return null
}

export function normalizeStoreDiaryHeadingColors(raw: unknown): StoreDiaryHeadingColorsMap {
  if (!raw || typeof raw !== 'object') return {}
  const source = raw as Record<string, unknown>
  const result: StoreDiaryHeadingColorsMap = {}
  for (const level of STORE_DIARY_HEADING_LEVELS) {
    const normalized = normalizeStoreDiaryHeadingColor(source[level])
    if (normalized) result[level] = normalized
  }
  return result
}

export function setStoreDiaryHeadingColor(
  current: StoreDiaryHeadingColorsMap | undefined,
  level: StoreDiaryHeadingLevel,
  color: string | null
): StoreDiaryHeadingColorsMap {
  const next = normalizeStoreDiaryHeadingColors(current)
  if (color === null || color.trim() === '') {
    delete next[level]
    return next
  }
  const normalized = normalizeStoreDiaryHeadingColor(color)
  if (!normalized) return next
  next[level] = normalized
  return next
}

export function resetStoreDiaryHeadingColor(
  current: StoreDiaryHeadingColorsMap | undefined,
  level: StoreDiaryHeadingLevel
): StoreDiaryHeadingColorsMap {
  const next = normalizeStoreDiaryHeadingColors(current)
  delete next[level]
  return next
}

export function persistMainFeaturePatch(patch: Record<string, unknown>, label: string): void {
  if (typeof window === 'undefined') return
  const api = (window as any).api
  if (!api?.settings?.getFeatures || !api?.settings?.setFeatures) return
  void api.settings
    .getFeatures()
    .then((features: Record<string, unknown> | null) =>
      api.settings.setFeatures({ ...(features || {}), ...patch })
    )
    .catch((e: unknown) => console.warn(`Failed to persist ${label} to main settings`, e))
}

export function syncDiaryHeadingColorsBridge(
  headingColors: StoreDiaryHeadingColorsMap,
  persistToMain = true
): void {
  if (typeof window === 'undefined') return
  const normalized = normalizeStoreDiaryHeadingColors(headingColors)
  try {
    window.localStorage?.setItem(
      DIARY_EDITOR_HEADING_COLORS_STORAGE_KEY,
      JSON.stringify(normalized)
    )
    window.dispatchEvent?.(
      new CustomEvent(DIARY_EDITOR_HEADING_COLORS_UPDATED_EVENT, { detail: normalized })
    )
  } catch {
    /* ignore storage / event errors in non-DOM test envs */
  }
  if (persistToMain) {
    persistMainFeaturePatch({ headingColors: normalized }, 'diary headingColors')
  }
}
