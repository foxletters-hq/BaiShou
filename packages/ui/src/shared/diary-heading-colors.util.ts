export const DIARY_EDITOR_HEADING_COLORS_STORAGE_KEY = 'baishou_diary_editor_heading_colors_v1'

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

export function areDiaryHeadingColorsEqual(
  prev?: DiaryHeadingColorsMap,
  next?: DiaryHeadingColorsMap
): boolean {
  if (prev === next) return true
  if (!prev || !next) {
    const defined = prev ?? next
    return !defined || DIARY_HEADING_LEVELS.every((level) => !defined[level])
  }
  return DIARY_HEADING_LEVELS.every((level) => prev[level] === next[level])
}

export function formatDiaryHeadingColorsKey(raw?: DiaryHeadingColorsMap): string {
  if (!raw) return ''
  return DIARY_HEADING_LEVELS.map((level) => `${level}:${raw[level] ?? ''}`).join('|')
}

export function buildDiaryHeadingColorWebViewScript(
  raw: DiaryHeadingColorsMap | undefined
): string {
  const normalized = normalizeDiaryHeadingColors(raw)
  const ops = DIARY_HEADING_LEVELS.map((level) => {
    const varName = JSON.stringify(`--diary-${level}-color`)
    const color = normalized[level]
    return color
      ? `d.style.setProperty(${varName},${JSON.stringify(color)});`
      : `d.style.removeProperty(${varName});`
  }).join('')
  return `;(function(){try{var d=document.documentElement;if(d){${ops}}}catch(e){}})();true;`
}
