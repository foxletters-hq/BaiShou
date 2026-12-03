import {
  GRAPH_CANVAS_THEME,
  GRAPH_NODE_TYPE_COLOR_FALLBACK,
  type GraphCanvasThemeScheme
} from '@baishou/shared'

/**
 * Harmonious, slightly desaturated palette tailored for dense desktop Canvas graphs
 * (Linear / Obsidian knowledge-graph aesthetic).
 */
export const DESKTOP_GRAPH_NODE_COLORS: Record<GraphCanvasThemeScheme, Record<string, string>> = {
  light: {
    person: '#4c82f7',
    place: '#34a47c',
    organization: '#8b6ce8',
    event: '#e0943a',
    emotion: '#dc6b94',
    topic: '#73859e',
    work: '#3898d4',
    activity: '#2fa39c',
    product: '#7870e2',
    food: '#df7a52',
    entry: '#94a3b8',
    source: '#7d8ea3'
  },
  dark: {
    person: '#689bf9',
    place: '#4cc396',
    organization: '#a489f3',
    event: '#edaa56',
    emotion: '#e882a7',
    topic: '#8fa1b8',
    work: '#56b0e6',
    activity: '#49bdb5',
    product: '#948df0',
    food: '#eb916c',
    entry: '#94a3b8',
    source: '#8fa1b8'
  }
}

const DESKTOP_NODE_FALLBACK: Record<GraphCanvasThemeScheme, string> = {
  light: '#7889a0',
  dark: '#8fa1b8'
}

export interface GraphCanvasSurfacePalette {
  scheme: GraphCanvasThemeScheme
  canvasBg: string
  nodeRing: string
  textHalo: string
  labelPrimary: string
  labelSecondary: string
  pillBg: string
  pillBorder: string
  edgeRest: string
  edgeDim: string
  edgePending: string
  edgePendingDim: string
  edgeActive: string
  edgeHighlight: string
  selectedRing: string
  hoverRing: string
  multiSelectRing: string
  pendingStroke: string
}

function parseRgbLuminance(cssColor: string): number | null {
  const m = cssColor.match(/rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)(?:\s*,\s*([\d.]+))?\s*\)/i)
  if (!m) return null
  const alpha = m[4] != null ? Number(m[4]) : 1
  if (alpha < 0.08) return null
  const r = Number(m[1])
  const g = Number(m[2])
  const b = Number(m[3])
  return 0.299 * r + 0.587 * g + 0.114 * b
}

export function detectGraphCanvasScheme(canvas?: HTMLCanvasElement | null): {
  scheme: GraphCanvasThemeScheme
  resolvedBg?: string
} {
  if (typeof document !== 'undefined') {
    const rootTheme = document.documentElement?.dataset?.theme
    if (rootTheme === 'dark' || document.documentElement?.classList?.contains('dark')) {
      let resolvedBg: string | undefined
      if (typeof window !== 'undefined' && canvas?.parentElement) {
        const bg = window.getComputedStyle(canvas.parentElement).backgroundColor
        if (bg && parseRgbLuminance(bg) != null) resolvedBg = bg
      }
      return { scheme: 'dark', resolvedBg }
    }
    if (typeof window !== 'undefined' && canvas?.parentElement) {
      const bg = window.getComputedStyle(canvas.parentElement).backgroundColor
      const lum = bg ? parseRgbLuminance(bg) : null
      if (lum != null) {
        return { scheme: lum < 128 ? 'dark' : 'light', resolvedBg: bg }
      }
    }
  }
  return { scheme: 'light' }
}

export function resolveGraphCanvasSurfacePalette(
  canvas?: HTMLCanvasElement | null
): GraphCanvasSurfacePalette {
  const { scheme, resolvedBg } = detectGraphCanvasScheme(canvas)
  if (scheme === 'dark') {
    const bg = resolvedBg || GRAPH_CANVAS_THEME.dark.background
    return {
      scheme: 'dark',
      canvasBg: bg,
      nodeRing: bg,
      textHalo: bg,
      labelPrimary: '#f1f5f9',
      labelSecondary: '#cbd5e1',
      pillBg: 'rgba(15, 23, 42, 0.90)',
      pillBorder: 'rgba(148, 163, 184, 0.30)',
      edgeRest: 'rgba(148, 163, 184, 0.20)',
      edgeDim: 'rgba(148, 163, 184, 0.06)',
      edgePending: 'rgba(148, 163, 184, 0.14)',
      edgePendingDim: 'rgba(148, 163, 184, 0.04)',
      edgeActive: 'rgba(125, 179, 255, 0.76)',
      edgeHighlight: GRAPH_CANVAS_THEME.dark.edgeHighlight,
      selectedRing: '#f8fafc',
      hoverRing: '#e2e8f0',
      multiSelectRing: '#3b82f6',
      pendingStroke: 'rgba(226, 232, 240, 0.55)'
    }
  }
  const bg = resolvedBg || GRAPH_CANVAS_THEME.light.background
  return {
    scheme: 'light',
    canvasBg: bg,
    nodeRing: '#ffffff',
    textHalo: bg,
    labelPrimary: '#0f172a',
    labelSecondary: '#334155',
    pillBg: 'rgba(255, 255, 255, 0.92)',
    pillBorder: 'rgba(100, 116, 139, 0.26)',
    edgeRest: 'rgba(100, 116, 139, 0.22)',
    edgeDim: 'rgba(100, 116, 139, 0.07)',
    edgePending: 'rgba(100, 116, 139, 0.14)',
    edgePendingDim: 'rgba(100, 116, 139, 0.05)',
    edgeActive: 'rgba(59, 130, 246, 0.68)',
    edgeHighlight: GRAPH_CANVAS_THEME.light.edgeHighlight,
    selectedRing: '#0f172a',
    hoverRing: '#334155',
    multiSelectRing: '#2563eb',
    pendingStroke: 'rgba(15, 23, 42, 0.50)'
  }
}

export function resolveDesktopGraphNodeColor(
  nodeType: string,
  scheme: GraphCanvasThemeScheme = 'light'
): string {
  return (
    DESKTOP_GRAPH_NODE_COLORS[scheme][nodeType] ||
    DESKTOP_NODE_FALLBACK[scheme] ||
    GRAPH_NODE_TYPE_COLOR_FALLBACK
  )
}

export function withGraphHexAlpha(hexColor: string, alpha: number): string {
  const clean = hexColor.trim()
  if (clean.startsWith('#') && (clean.length === 7 || clean.length === 4)) {
    const full =
      clean.length === 4
        ? `#${clean[1]}${clean[1]}${clean[2]}${clean[2]}${clean[3]}${clean[3]}`
        : clean
    const r = parseInt(full.slice(1, 3), 16)
    const g = parseInt(full.slice(3, 5), 16)
    const b = parseInt(full.slice(5, 7), 16)
    if (!Number.isNaN(r) && !Number.isNaN(g) && !Number.isNaN(b)) {
      return `rgba(${r}, ${g}, ${b}, ${Math.max(0, Math.min(1, alpha))})`
    }
  }
  return hexColor
}
