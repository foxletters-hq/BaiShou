import type React from 'react'
import { useEffect, useState } from 'react'

export const DIARY_EDITOR_HEADING_COLORS_STORAGE_KEY = 'baishou_diary_editor_heading_colors_v1'
export const DIARY_EDITOR_HEADING_COLORS_UPDATED_EVENT =
  'baishou:diary-editor-heading-colors-updated'

export const DIARY_HEADING_LEVELS = ['h1', 'h2', 'h3', 'h4', 'h5', 'h6'] as const
export type DiaryHeadingLevel = (typeof DIARY_HEADING_LEVELS)[number]
export type DiaryHeadingColorsMap = Partial<Record<DiaryHeadingLevel, string>>

export const DIARY_HEADING_COLOR_PRESETS = [
  '#334155',
  '#2563eb',
  '#0d9488',
  '#16a34a',
  '#d97706',
  '#e11d48',
  '#7c3aed'
] as const

const HEX3_RE = /^#([0-9a-f]{3})$/i
const HEX6_RE = /^#([0-9a-f]{6})$/i

export function normalizeDiaryHeadingColor(raw: unknown): string | null {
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

export function normalizeDiaryHeadingColors(raw: unknown): DiaryHeadingColorsMap {
  if (!raw || typeof raw !== 'object') return {}
  const source = raw as Record<string, unknown>
  const next: DiaryHeadingColorsMap = {}
  for (const level of DIARY_HEADING_LEVELS) {
    const color = normalizeDiaryHeadingColor(source[level])
    if (color) {
      next[level] = color
    }
  }
  return next
}

export function buildDiaryHeadingColorCssVars(
  raw: DiaryHeadingColorsMap | undefined
): React.CSSProperties {
  const normalized = normalizeDiaryHeadingColors(raw)
  const vars: Record<string, string> = {}
  for (const level of DIARY_HEADING_LEVELS) {
    const color = normalized[level]
    if (color) {
      vars[`--diary-${level}-color`] = color
    }
  }
  return vars as React.CSSProperties
}

export function readStoredDiaryHeadingColors(): DiaryHeadingColorsMap {
  if (typeof window === 'undefined') return {}
  try {
    const raw = window.localStorage?.getItem(DIARY_EDITOR_HEADING_COLORS_STORAGE_KEY)
    if (!raw) return {}
    return normalizeDiaryHeadingColors(JSON.parse(raw))
  } catch {
    return {}
  }
}

export function publishDiaryHeadingColors(raw: unknown): DiaryHeadingColorsMap {
  const normalized = normalizeDiaryHeadingColors(raw)
  if (typeof window !== 'undefined') {
    try {
      window.localStorage?.setItem(
        DIARY_EDITOR_HEADING_COLORS_STORAGE_KEY,
        JSON.stringify(normalized)
      )
      window.dispatchEvent?.(
        new CustomEvent<DiaryHeadingColorsMap>(DIARY_EDITOR_HEADING_COLORS_UPDATED_EVENT, {
          detail: normalized
        })
      )
    } catch {
      /* ignore storage errors */
    }
  }
  return normalized
}

export function useDiaryEditorHeadingColors(): DiaryHeadingColorsMap {
  const [headingColors, setHeadingColors] = useState<DiaryHeadingColorsMap>(() =>
    readStoredDiaryHeadingColors()
  )

  useEffect(() => {
    const handleCustom = (event: Event) => {
      const detail = (event as CustomEvent<DiaryHeadingColorsMap>).detail
      setHeadingColors(
        detail ? normalizeDiaryHeadingColors(detail) : readStoredDiaryHeadingColors()
      )
    }
    const handleStorage = (event: StorageEvent) => {
      if (event.key === DIARY_EDITOR_HEADING_COLORS_STORAGE_KEY) {
        setHeadingColors(readStoredDiaryHeadingColors())
      }
    }
    window.addEventListener(DIARY_EDITOR_HEADING_COLORS_UPDATED_EVENT, handleCustom)
    window.addEventListener('storage', handleStorage)
    return () => {
      window.removeEventListener(DIARY_EDITOR_HEADING_COLORS_UPDATED_EVENT, handleCustom)
      window.removeEventListener('storage', handleStorage)
    }
  }, [])

  return headingColors
}
