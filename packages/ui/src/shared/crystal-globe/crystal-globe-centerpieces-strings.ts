import type { CrystalGlobeRawShape } from './crystal-globe.types'
import { crystalGlobeStarPoints, round } from './crystal-globe-shape-helpers'

/*
 * 主景物局部坐标约定：原点 (0, 0) 为底部中心落地点，向上为负 y。
 * 本文件包含：music_box、grand_piano、acoustic_guitar。
 */

export const MUSIC_BOX_SHAPES: CrystalGlobeRawShape[] = [
  { kind: 'ellipse', cx: 0, cy: 0, rx: 40, ry: 4, fill: '@shadow', opacity: 0.26 },
  { kind: 'polygon', points: '-36,-38 36,-38 31,-76 -31,-76', fill: '$wood' },
  { kind: 'polygon', points: '-32,-41 32,-41 28,-72.5 -28,-72.5', fill: '@fg' },
  {
    kind: 'path',
    d: 'M -28 -72 L 30 -42 M -12 -72 L 32 -50 M 28 -72 L -30 -42 M 12 -72 L -32 -50',
    fill: 'none',
    stroke: '@fgLight',
    strokeWidth: 0.6,
    opacity: 0.45
  },
  {
    kind: 'ellipse',
    cx: 0,
    cy: -62,
    rx: 12,
    ry: 7.5,
    fill: '@fgSoft',
    stroke: '$gold',
    strokeWidth: 1.4
  },
  {
    kind: 'path',
    d: 'M -7 -64 C -5 -67 -1 -68.5 2 -68.5',
    fill: 'none',
    stroke: '@white',
    strokeWidth: 1.2,
    strokeLinecap: 'round',
    opacity: 0.85
  },
  {
    kind: 'line',
    x1: -31,
    y1: -76,
    x2: 31,
    y2: -76,
    stroke: '$gold',
    strokeWidth: 1.6,
    strokeLinecap: 'round'
  },
  { kind: 'rect', x: -34, y: -5, width: 6, height: 5, rx: 1.5, fill: '$gold' },
  { kind: 'rect', x: 28, y: -5, width: 6, height: 5, rx: 1.5, fill: '$gold' },
  { kind: 'rect', x: -36, y: -37, width: 72, height: 33, rx: 3, fill: '$wood' },
  { kind: 'rect', x: -36, y: -37, width: 72, height: 6, rx: 3, fill: '@white', opacity: 0.12 },
  {
    kind: 'rect',
    x: -31,
    y: -31,
    width: 62,
    height: 22,
    rx: 2,
    fill: 'none',
    stroke: '$gold',
    strokeWidth: 1.2
  },
  { kind: 'rect', x: -37, y: -40.5, width: 74, height: 4.5, rx: 2, fill: '@woodDark' },
  { kind: 'rect', x: -33, y: -41.5, width: 66, height: 3, rx: 1, fill: '@fgDeep' },
  { kind: 'circle', cx: -31, cy: -31, r: 1.3, fill: '$gold' },
  { kind: 'circle', cx: 31, cy: -31, r: 1.3, fill: '$gold' },
  { kind: 'circle', cx: -31, cy: -9, r: 1.3, fill: '$gold' },
  { kind: 'circle', cx: 31, cy: -9, r: 1.3, fill: '$gold' },
  { kind: 'circle', cx: 0, cy: -20, r: 4, fill: '$gold' },
  { kind: 'path', d: 'M 0 -21.8 L 1.3 -17.6 L -1.3 -17.6 Z', fill: '@ink' },
  { kind: 'circle', cx: 0, cy: -21.4, r: 1.1, fill: '@ink' },
  { kind: 'ellipse', cx: 0, cy: -41.5, rx: 5.5, ry: 1.7, fill: '$gold' },
  { kind: 'line', x1: 0, y1: -41.5, x2: 0, y2: -49, stroke: '$gold', strokeWidth: 1.1 },
  {
    kind: 'polygon',
    points: crystalGlobeStarPoints(0, -52.5, 5, 2.2),
    fill: '@fgLight',
    stroke: '$gold',
    strokeWidth: 0.6
  },
  {
    kind: 'line',
    x1: 36,
    y1: -20,
    x2: 42,
    y2: -20,
    stroke: '$gold',
    strokeWidth: 2,
    strokeLinecap: 'round'
  },
  {
    kind: 'path',
    d: 'M 42 -20 C 41 -28 50 -28 48.5 -20 C 50 -12 41 -12 42 -20 Z',
    fill: '$gold',
    stroke: '@goldDark',
    strokeWidth: 0.6
  }
]

function buildPianoKeys(): CrystalGlobeRawShape[] {
  const shapes: CrystalGlobeRawShape[] = [
    { kind: 'rect', x: -46, y: -29.5, width: 56, height: 7.5, rx: 0.8, fill: '@ivory' }
  ]
  for (let i = 1; i < 14; i += 1) {
    const x = -46 + i * 4
    shapes.push({
      kind: 'line',
      x1: x,
      y1: -29.5,
      x2: x,
      y2: -22,
      stroke: '@ivoryShade',
      strokeWidth: 0.5
    })
  }
  for (let i = 0; i < 13; i += 1) {
    if (![0, 1, 3, 4, 5].includes(i % 7)) continue
    shapes.push({
      kind: 'rect',
      x: round(-46 + (i + 1) * 4 - 1.1),
      y: -29.5,
      width: 2.2,
      height: 4.4,
      rx: 0.4,
      fill: '@pianoBlack'
    })
  }
  return shapes
}

export const GRAND_PIANO_SHAPES: CrystalGlobeRawShape[] = [
  { kind: 'ellipse', cx: 0, cy: 0, rx: 46, ry: 4.5, fill: '@shadow', opacity: 0.28 },
  { kind: 'rect', x: -6, y: -30, width: 4, height: 26, rx: 1.2, fill: '$pianoBody' },
  { kind: 'rect', x: -40, y: -30, width: 5, height: 29, rx: 1.5, fill: '$pianoBody' },
  { kind: 'rect', x: 32, y: -30, width: 5, height: 29, rx: 1.5, fill: '$pianoBody' },
  { kind: 'circle', cx: -37.5, cy: -1.2, r: 1.6, fill: '$gold' },
  { kind: 'circle', cx: 34.5, cy: -1.2, r: 1.6, fill: '$gold' },
  { kind: 'path', d: 'M -17 -30 L -15 -11 L -7 -11 L -5 -30 Z', fill: '$pianoBody' },
  { kind: 'rect', x: -15, y: -10, width: 2.4, height: 2, rx: 0.6, fill: '$gold' },
  { kind: 'rect', x: -12.2, y: -10, width: 2.4, height: 2, rx: 0.6, fill: '$gold' },
  { kind: 'rect', x: -9.4, y: -10, width: 2.4, height: 2, rx: 0.6, fill: '$gold' },
  { kind: 'path', d: 'M -46 -46 L 44 -46 C 30 -60 0 -78 -40 -91 Z', fill: '$pianoBody' },
  {
    kind: 'path',
    d: 'M -37 -85 C -10 -75 16 -62 33 -50',
    fill: 'none',
    stroke: '@white',
    strokeWidth: 1.2,
    strokeLinecap: 'round',
    opacity: 0.32
  },
  {
    kind: 'line',
    x1: 14,
    y1: -46,
    x2: 4,
    y2: -70,
    stroke: '$gold',
    strokeWidth: 1.2,
    strokeLinecap: 'round'
  },
  {
    kind: 'path',
    d: 'M -46 -46 L 20 -46 C 40 -46 48 -42 48 -38 C 48 -34 40 -30 20 -30 L -46 -30 Z',
    fill: '$pianoBody'
  },
  {
    kind: 'path',
    d: 'M -46 -45.5 L 20 -45.5 C 38 -45.5 46 -42 47.5 -38.5',
    fill: 'none',
    stroke: '@pianoBlackLight',
    strokeWidth: 1,
    opacity: 0.9
  },
  {
    kind: 'path',
    d: 'M -46 -32 L 20 -32 C 37 -32 45 -34.5 47 -36.5',
    fill: 'none',
    stroke: '$gold',
    strokeWidth: 0.8
  },
  {
    kind: 'polygon',
    points: '-34,-46 -10,-46 -12,-57 -32,-57',
    fill: '$pianoBody',
    stroke: '@pianoBlackLight',
    strokeWidth: 0.6
  },
  {
    kind: 'rect',
    x: -30,
    y: -55.5,
    width: 16,
    height: 7.5,
    rx: 0.6,
    fill: '@ivory',
    opacity: 0.92
  },
  {
    kind: 'path',
    d: 'M -28 -53 L -16 -53 M -28 -51 L -18 -51',
    fill: 'none',
    stroke: '@ink',
    strokeWidth: 0.4,
    opacity: 0.55
  },
  ...buildPianoKeys(),
  { kind: 'rect', x: -48.5, y: -31, width: 3, height: 10, rx: 1, fill: '$pianoBody' },
  { kind: 'rect', x: 9.5, y: -31, width: 3, height: 10, rx: 1, fill: '$pianoBody' }
]

const GUITAR_BODY_PATH =
  'M 0 0 C -28 0 -32 -26 -21 -37 C -17 -41 -24 -46 -20 -58 C -16 -73 16 -73 20 -58 C 24 -46 17 -41 21 -37 C 32 -26 28 0 0 0 Z'

function buildGuitarStrings(): CrystalGlobeRawShape[] {
  const shapes: CrystalGlobeRawShape[] = []
  for (let i = 0; i < 6; i += 1) {
    const x = round(-2.5 + i)
    shapes.push({
      kind: 'line',
      x1: x,
      y1: -19,
      x2: round(x * 0.7),
      y2: -104,
      stroke: '@ivory',
      strokeWidth: 0.35,
      opacity: 0.9
    })
  }
  return shapes
}

export const ACOUSTIC_GUITAR_SHAPES: CrystalGlobeRawShape[] = [
  { kind: 'ellipse', cx: 0, cy: 0, rx: 26, ry: 3.6, fill: '@shadow', opacity: 0.26 },
  {
    kind: 'group',
    transform: 'rotate(-9)',
    children: [
      { kind: 'rect', x: -4, y: -104, width: 8, height: 40, rx: 1, fill: '@wood' },
      { kind: 'path', d: GUITAR_BODY_PATH, fill: '$spruce', stroke: '@woodDark', strokeWidth: 2.4 },
      {
        kind: 'path',
        d: GUITAR_BODY_PATH,
        fill: 'none',
        stroke: '@ivory',
        strokeWidth: 0.7,
        opacity: 0.8
      },
      {
        kind: 'path',
        d: 'M -20 -60 C -22 -50 -16 -44 -20 -36',
        fill: 'none',
        stroke: '@white',
        strokeWidth: 1.6,
        strokeLinecap: 'round',
        opacity: 0.32
      },
      {
        kind: 'path',
        d: 'M 5 -36 C 13 -36 17 -30 14 -24 C 11 -20 5 -22 4 -28 Z',
        fill: '@woodDark',
        opacity: 0.8
      },
      {
        kind: 'circle',
        cx: 0,
        cy: -44,
        r: 10,
        fill: 'none',
        stroke: '@woodDark',
        strokeWidth: 0.6
      },
      { kind: 'circle', cx: 0, cy: -44, r: 8.6, fill: 'none', stroke: '@fg', strokeWidth: 1.6 },
      { kind: 'circle', cx: 0, cy: -44, r: 7, fill: '@ink' },
      { kind: 'rect', x: -9, y: -21, width: 18, height: 4, rx: 1.5, fill: '@woodDark' },
      { kind: 'line', x1: -6, y1: -20, x2: 6, y2: -20, stroke: '@ivory', strokeWidth: 0.8 },
      { kind: 'rect', x: -3.2, y: -104, width: 6.4, height: 52, rx: 0.8, fill: '@woodDark' },
      {
        kind: 'path',
        d: 'M -3.2 -98 L 3.2 -98 M -3.2 -92 L 3.2 -92 M -3.2 -86.5 L 3.2 -86.5 M -3.2 -81.5 L 3.2 -81.5 M -3.2 -77 L 3.2 -77 M -3.2 -73 L 3.2 -73 M -3.2 -69 L 3.2 -69',
        fill: 'none',
        stroke: '@metal',
        strokeWidth: 0.6
      },
      { kind: 'circle', cx: 0, cy: -89, r: 0.9, fill: '@ivory' },
      { kind: 'circle', cx: 0, cy: -79.2, r: 0.9, fill: '@ivory' },
      {
        kind: 'path',
        d: 'M -5 -104 L -6.5 -116 Q 0 -119.5 6.5 -116 L 5 -104 Z',
        fill: '@woodDark'
      },
      { kind: 'circle', cx: -8, cy: -108, r: 1.6, fill: '$gold' },
      { kind: 'circle', cx: -8.6, cy: -113, r: 1.6, fill: '$gold' },
      { kind: 'circle', cx: 8, cy: -108, r: 1.6, fill: '$gold' },
      { kind: 'circle', cx: 8.6, cy: -113, r: 1.6, fill: '$gold' },
      ...buildGuitarStrings()
    ]
  }
]
