/** 图谱画布配色：统一从章节 CSS 变量读取，切换主题后重新读取 */
import type { GraphCategory } from '../../i18n/sections/graph';
import { GRAPH_CATEGORIES } from '../../data/graph-galaxy';

export interface GalaxyPalette {
  cats: Record<GraphCategory, string>;
  edge: string;
  label: string;
  halo: string;
  font: string;
  dark: boolean;
}

const FALLBACK: Record<GraphCategory, string> = {
  person: '#4f8fe8',
  event: '#ef8748',
  place: '#35b386',
  preference: '#dca32f',
  emotion: '#e16a9b',
  entry: '#7a88c6',
};

function parseHex(hex: string): [number, number, number] | null {
  const m = /^#([0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) return null;
  const n = parseInt(m[1], 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

/** #rrggbb → rgba(r,g,b,a)；非 hex 颜色原样返回 */
export function withAlpha(hex: string, alpha: number): string {
  const rgb = parseHex(hex);
  if (!rgb) return hex;
  return `rgba(${rgb[0]},${rgb[1]},${rgb[2]},${Math.max(0, Math.min(1, alpha)).toFixed(3)})`;
}

export function readPalette(el: Element): GalaxyPalette {
  const cs = getComputedStyle(el);
  const v = (name: string, fallback: string): string => cs.getPropertyValue(name).trim() || fallback;
  const cats = {} as Record<GraphCategory, string>;
  for (const cat of GRAPH_CATEGORIES) cats[cat] = v(`--graph-c-${cat}`, FALLBACK[cat]);
  return {
    cats,
    edge: v('--graph-edge', '#7f9bb8'),
    label: v('--graph-label', '#142030'),
    halo: v('--graph-label-halo', '#ffffff'),
    font: v('--font-sans', 'sans-serif'),
    dark: document.documentElement.getAttribute('data-theme') !== 'light',
  };
}
