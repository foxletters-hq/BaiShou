import type { CrystalGlobeRawShape } from './crystal-globe.types'
import { crystalGlobeSparklePath, round } from './crystal-globe-shape-helpers'

/*
 * 主景物局部坐标约定：原点 (0, 0) 为底部中心落地点，向上为负 y。
 * 本文件包含：violin、synthesizer_mic、rhythm_cabinet。
 */

const VIOLIN_BODY_PATH =
  'M 0 -4 C -22 -4 -26 -18 -22 -28 C -20 -33 -14 -34 -14 -40 C -14 -46 -20 -47 -20 -56 C -20 -68 -8 -72 0 -72 C 8 -72 20 -68 20 -56 C 20 -47 14 -46 14 -40 C 14 -34 20 -33 22 -28 C 26 -18 22 -4 0 -4 Z'

function buildViolinStrings(): CrystalGlobeRawShape[] {
  return [-1.2, -0.4, 0.4, 1.2].map((x) => ({
    kind: 'line' as const,
    x1: x,
    y1: -21,
    x2: round(x * 0.7),
    y2: -100,
    stroke: '@ivory' as const,
    strokeWidth: 0.3,
    opacity: 0.9
  }))
}

export const VIOLIN_SHAPES: CrystalGlobeRawShape[] = [
  { kind: 'ellipse', cx: 0, cy: 0, rx: 24, ry: 3.4, fill: '@shadow', opacity: 0.26 },
  {
    kind: 'line',
    x1: -27,
    y1: -3,
    x2: 30,
    y2: -108,
    stroke: '@woodDark',
    strokeWidth: 1.8,
    strokeLinecap: 'round'
  },
  {
    kind: 'line',
    x1: -24,
    y1: -5,
    x2: 32,
    y2: -104,
    stroke: '@ivory',
    strokeWidth: 0.7,
    opacity: 0.9
  },
  {
    kind: 'polygon',
    points: '-28.5,-2 -23,-1 -20.5,-7.5 -26,-9',
    fill: '@pianoBlack',
    stroke: '$gold',
    strokeWidth: 0.5
  },
  {
    kind: 'group',
    transform: 'rotate(6)',
    children: [
      { kind: 'rect', x: -2.6, y: -100, width: 5.2, height: 30, rx: 1, fill: '@wood' },
      { kind: 'path', d: VIOLIN_BODY_PATH, fill: '$wood', stroke: '@woodDark', strokeWidth: 1.4 },
      {
        kind: 'path',
        d: VIOLIN_BODY_PATH,
        fill: 'none',
        stroke: '@goldDark',
        strokeWidth: 0.5,
        opacity: 0.75,
        transform: 'translate(0 -3.8) scale(0.9 0.95)'
      },
      { kind: 'ellipse', cx: -8, cy: -56, rx: 4, ry: 7, fill: '@white', opacity: 0.22 },
      { kind: 'ellipse', cx: -10, cy: -20, rx: 5, ry: 7, fill: '@white', opacity: 0.18 },
      {
        kind: 'path',
        d: 'M -8 -45 C -10.5 -39 -5.5 -34 -8.5 -27 M 8 -45 C 10.5 -39 5.5 -34 8.5 -27',
        fill: 'none',
        stroke: '@ink',
        strokeWidth: 1.1,
        strokeLinecap: 'round'
      },
      { kind: 'circle', cx: -8, cy: -45, r: 0.9, fill: '@ink' },
      { kind: 'circle', cx: -8.5, cy: -27, r: 0.9, fill: '@ink' },
      { kind: 'circle', cx: 8, cy: -45, r: 0.9, fill: '@ink' },
      { kind: 'circle', cx: 8.5, cy: -27, r: 0.9, fill: '@ink' },
      { kind: 'polygon', points: '-4,-8 4,-8 3,-22 -3,-22', fill: '@pianoBlack' },
      { kind: 'polygon', points: '-3.2,-36 3.2,-36 2.4,-98 -2.4,-98', fill: '@pianoBlack' },
      { kind: 'path', d: 'M -6 -30 L 6 -30 L 5 -34 L -5 -34 Z', fill: '@ivory' },
      ...buildViolinStrings(),
      { kind: 'rect', x: -2.4, y: -110, width: 4.8, height: 12, rx: 1, fill: '@woodDark' },
      { kind: 'rect', x: -6.4, y: -106.5, width: 4, height: 1.6, rx: 0.6, fill: '@pianoBlack' },
      { kind: 'rect', x: 2.4, y: -104.5, width: 4, height: 1.6, rx: 0.6, fill: '@pianoBlack' },
      { kind: 'rect', x: -6.4, y: -102.5, width: 4, height: 1.6, rx: 0.6, fill: '@pianoBlack' },
      { kind: 'rect', x: 2.4, y: -100.5, width: 4, height: 1.6, rx: 0.6, fill: '@pianoBlack' },
      {
        kind: 'circle',
        cx: 0,
        cy: -113,
        r: 4,
        fill: '$wood',
        stroke: '@woodDark',
        strokeWidth: 0.8
      },
      {
        kind: 'path',
        d: 'M 0 -113 m -2 0 a 2 2 0 1 1 2 2 a 1 1 0 1 1 -1 -1',
        fill: 'none',
        stroke: '@woodDark',
        strokeWidth: 0.7
      },
      { kind: 'circle', cx: 0, cy: -3.4, r: 1.2, fill: '@pianoBlack' }
    ]
  }
]

function buildSynthKeys(): CrystalGlobeRawShape[] {
  const shapes: CrystalGlobeRawShape[] = [
    { kind: 'rect', x: -46, y: -36.5, width: 42, height: 5.5, rx: 0.6, fill: '@ivory' }
  ]
  for (let i = 1; i < 14; i += 1) {
    const x = -46 + i * 3
    shapes.push({
      kind: 'line',
      x1: x,
      y1: -36.5,
      x2: x,
      y2: -31,
      stroke: '@ivoryShade',
      strokeWidth: 0.4
    })
    if ([1, 2, 4, 5, 6].includes(i % 7)) {
      shapes.push({
        kind: 'rect',
        x: round(x - 0.8),
        y: -36.5,
        width: 1.6,
        height: 3.2,
        rx: 0.3,
        fill: '@pianoBlack'
      })
    }
  }
  return shapes
}

export const SYNTHESIZER_MIC_SHAPES: CrystalGlobeRawShape[] = [
  { kind: 'ellipse', cx: 0, cy: -2, rx: 47, ry: 6, fill: '@synthBody' },
  { kind: 'ellipse', cx: 0, cy: -4, rx: 40, ry: 3.6, fill: '$haloGlow', opacity: 0.8 },
  {
    kind: 'ellipse',
    cx: 0,
    cy: -3,
    rx: 47,
    ry: 6,
    fill: 'none',
    stroke: '@fg',
    strokeWidth: 1.2,
    opacity: 0.9
  },
  {
    kind: 'path',
    d: 'M -40 -4 L -12 -31 M -12 -4 L -40 -31',
    fill: 'none',
    stroke: '@metalDark',
    strokeWidth: 2,
    strokeLinecap: 'round'
  },
  { kind: 'rect', x: -48, y: -42, width: 46, height: 12, rx: 2, fill: '$synth' },
  { kind: 'rect', x: -46, y: -41, width: 42, height: 4, rx: 1, fill: '@synthBodyLight' },
  { kind: 'circle', cx: -42.5, cy: -39, r: 1.4, fill: '@fgLight' },
  { kind: 'circle', cx: -38, cy: -39, r: 1.4, fill: '@fgLight' },
  { kind: 'circle', cx: -33.5, cy: -39, r: 1.4, fill: '@fgLight' },
  { kind: 'rect', x: -28, y: -40.7, width: 11, height: 3.4, rx: 0.8, fill: '$screenGlow' },
  {
    kind: 'path',
    d: 'M -14 -40.4 L -14 -37.6 M -11 -40.4 L -11 -37.6 M -8 -40.4 L -8 -37.6',
    fill: 'none',
    stroke: '@metal',
    strokeWidth: 0.6
  },
  { kind: 'rect', x: -14.8, y: -39.6, width: 1.6, height: 0.9, fill: '@fg' },
  { kind: 'rect', x: -11.8, y: -38.8, width: 1.6, height: 0.9, fill: '@fg' },
  { kind: 'rect', x: -8.8, y: -40, width: 1.6, height: 0.9, fill: '@fg' },
  ...buildSynthKeys(),
  { kind: 'rect', x: -46, y: -30.8, width: 42, height: 1, fill: '@fg', opacity: 0.85 },
  { kind: 'rect', x: -49, y: -42.5, width: 2.6, height: 12.5, rx: 1, fill: '@fg' },
  { kind: 'rect', x: -4.6, y: -42.5, width: 2.6, height: 12.5, rx: 1, fill: '@fg' },
  { kind: 'ellipse', cx: 26, cy: -5, rx: 9, ry: 2.4, fill: '@metalDark' },
  {
    kind: 'line',
    x1: 26,
    y1: -5,
    x2: 26,
    y2: -62,
    stroke: '$metal',
    strokeWidth: 2,
    strokeLinecap: 'round'
  },
  { kind: 'rect', x: 24.4, y: -47, width: 3.2, height: 4, rx: 0.8, fill: '@metalDark' },
  {
    kind: 'line',
    x1: 26,
    y1: -62,
    x2: 18.5,
    y2: -76,
    stroke: '@metal',
    strokeWidth: 1.8,
    strokeLinecap: 'round'
  },
  {
    kind: 'path',
    d: 'M 26 -50 C 34 -40 30 -16 38 -6',
    fill: 'none',
    stroke: '@ink',
    strokeWidth: 1,
    opacity: 0.8
  },
  {
    kind: 'group',
    transform: 'rotate(-28 16 -80)',
    children: [
      { kind: 'rect', x: 13.5, y: -84, width: 5, height: 12, rx: 2, fill: '@synthBody' },
      { kind: 'rect', x: 12.5, y: -97, width: 7, height: 13.5, rx: 3.5, fill: '$metal' },
      {
        kind: 'path',
        d: 'M 12.8 -93.5 L 19.2 -93.5 M 12.6 -90.5 L 19.4 -90.5 M 12.8 -87.5 L 19.2 -87.5',
        fill: 'none',
        stroke: '@metalDark',
        strokeWidth: 0.5
      },
      { kind: 'rect', x: 12.5, y: -84.6, width: 7, height: 1.8, rx: 0.6, fill: '@fg' }
    ]
  },
  { kind: 'path', d: crystalGlobeSparklePath(-30, -54, 3), fill: '@fgSoft', opacity: 0.9 }
]

function buildRoundScreen(cx: number, cy: number): CrystalGlobeRawShape[] {
  const shapes: CrystalGlobeRawShape[] = [
    { kind: 'circle', cx, cy, r: 15.5, fill: '@synthBody', stroke: '@fg', strokeWidth: 1.6 },
    { kind: 'circle', cx, cy, r: 11.6, fill: '$screenGlow' },
    {
      kind: 'circle',
      cx,
      cy,
      r: 7.6,
      fill: 'none',
      stroke: '@fgSoft',
      strokeWidth: 0.7,
      opacity: 0.85
    },
    { kind: 'circle', cx, cy, r: 2, fill: '@white', opacity: 0.85 },
    {
      kind: 'path',
      d: `M ${cx - 7} ${cy - 5} C ${cx - 5} ${cy - 9} ${cx - 1} ${cy - 10.5} ${cx + 2} ${cy - 10.5}`,
      fill: 'none',
      stroke: '@white',
      strokeWidth: 1,
      strokeLinecap: 'round',
      opacity: 0.6
    }
  ]
  for (let k = 0; k < 8; k += 1) {
    const angle = ((22.5 + 45 * k) * Math.PI) / 180
    shapes.push({
      kind: 'circle',
      cx: round(cx + Math.cos(angle) * 13.6),
      cy: round(cy + Math.sin(angle) * 13.6),
      r: 1.5,
      fill: '@fgLight',
      stroke: '@white',
      strokeWidth: 0.3
    })
  }
  return shapes
}

const CABINET_OUTLINE_PATH =
  'M -38 -10 L -38 -82 C -38 -88 -34 -92 -28 -92 L 28 -92 C 34 -92 38 -88 38 -82 L 38 -10 Z'

export const RHYTHM_CABINET_SHAPES: CrystalGlobeRawShape[] = [
  { kind: 'ellipse', cx: 0, cy: 0, rx: 44, ry: 4.2, fill: '@shadow', opacity: 0.28 },
  { kind: 'rect', x: -40, y: -10, width: 80, height: 10, rx: 2, fill: '@synthBody' },
  { kind: 'path', d: CABINET_OUTLINE_PATH, fill: '$synth' },
  { kind: 'rect', x: -37, y: -88, width: 3, height: 77, rx: 1.5, fill: '@white', opacity: 0.08 },
  { kind: 'rect', x: -34, y: -105, width: 68, height: 14, rx: 4, fill: '$screenGlow' },
  {
    kind: 'path',
    d: 'M -28 -102 L 28 -102',
    fill: 'none',
    stroke: '@white',
    strokeWidth: 1,
    strokeLinecap: 'round',
    opacity: 0.55
  },
  { kind: 'path', d: crystalGlobeSparklePath(-22, -97.5, 3), fill: '@white', opacity: 0.9 },
  { kind: 'path', d: crystalGlobeSparklePath(22, -97.5, 3), fill: '@white', opacity: 0.9 },
  { kind: 'rect', x: -12, y: -99, width: 24, height: 3, rx: 1.5, fill: '@fgDeep', opacity: 0.55 },
  ...buildRoundScreen(-17, -62),
  ...buildRoundScreen(17, -62),
  { kind: 'polygon', points: '-38,-41 38,-41 34,-33 -34,-33', fill: '@synthBodyLight' },
  { kind: 'rect', x: -6, y: -39.5, width: 12, height: 4.5, rx: 2.25, fill: '@fg', opacity: 0.9 },
  {
    kind: 'circle',
    cx: -21,
    cy: -21,
    r: 6.2,
    fill: '@synthBody',
    stroke: '@metalDark',
    strokeWidth: 0.6
  },
  {
    kind: 'circle',
    cx: 21,
    cy: -21,
    r: 6.2,
    fill: '@synthBody',
    stroke: '@metalDark',
    strokeWidth: 0.6
  },
  {
    kind: 'path',
    d: 'M -25 -23 L -17 -23 M -26 -21 L -16 -21 M -25 -19 L -17 -19 M 17 -23 L 25 -23 M 16 -21 L 26 -21 M 17 -19 L 25 -19',
    fill: 'none',
    stroke: '@metalDark',
    strokeWidth: 0.5
  },
  { kind: 'rect', x: -5, y: -25, width: 10, height: 6, rx: 3, fill: '@fgLight', opacity: 0.9 },
  { kind: 'rect', x: -38, y: -12.2, width: 76, height: 1.4, fill: '@fg' },
  {
    kind: 'path',
    d: CABINET_OUTLINE_PATH,
    fill: 'none',
    stroke: '@fgLight',
    strokeWidth: 0.8,
    opacity: 0.5
  }
]
