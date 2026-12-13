import type { CrystalGlobeRawShape } from './crystal-globe.types'
import {
  buildCrystalShardShapes,
  buildSnowCapPath,
  crystalGlobeSparklePath,
  crystalGlobeStarPoints,
  round
} from './crystal-globe-shape-helpers'

/*
 * 主景物局部坐标约定：原点 (0, 0) 为底部中心落地点，向上为负 y；
 * 宽度约 -48 ~ 48，高度不超过约 120。所有颜色均为角色 / 渐变引用。
 * 本文件包含：snowman、amethyst_geode、coconut_milk_tea、starlight_tree。
 */

export const SNOWMAN_SHAPES: CrystalGlobeRawShape[] = [
  { kind: 'ellipse', cx: 0, cy: 0, rx: 28, ry: 4, fill: '@shadow', opacity: 0.25 },
  {
    kind: 'path',
    d: 'M -14 -58 L -32 -70 M -27 -67 L -30 -76 M -27 -67 L -36 -66',
    fill: 'none',
    stroke: '@twig',
    strokeWidth: 2.2,
    strokeLinecap: 'round'
  },
  {
    kind: 'path',
    d: 'M 14 -58 L 33 -68 M 28 -65 L 32 -74',
    fill: 'none',
    stroke: '@twig',
    strokeWidth: 2.2,
    strokeLinecap: 'round'
  },
  { kind: 'circle', cx: 0, cy: -24, r: 24, fill: '$snowBall' },
  { kind: 'circle', cx: 0, cy: -57, r: 17, fill: '$snowBall' },
  { kind: 'circle', cx: 0, cy: -85, r: 13, fill: '$snowBall' },
  {
    kind: 'ellipse',
    cx: -9,
    cy: -34,
    rx: 6,
    ry: 3.6,
    fill: '@white',
    opacity: 0.65,
    transform: 'rotate(-30 -9 -34)'
  },
  { kind: 'ellipse', cx: -6, cy: -63, rx: 4, ry: 2.4, fill: '@white', opacity: 0.6 },
  { kind: 'circle', cx: 0, cy: -60, r: 1.7, fill: '@ink' },
  { kind: 'circle', cx: 0, cy: -52, r: 1.7, fill: '@ink' },
  { kind: 'circle', cx: 0, cy: -31, r: 1.9, fill: '@ink' },
  { kind: 'circle', cx: 0, cy: -21, r: 1.9, fill: '@ink' },
  { kind: 'path', d: 'M 6 -67 L 12.5 -47 L 4.5 -45.5 L 0 -65 Z', fill: '@fgDark' },
  {
    kind: 'line',
    x1: 3,
    y1: -56,
    x2: 10,
    y2: -57.2,
    stroke: '@fgLight',
    strokeWidth: 1.2,
    opacity: 0.8
  },
  {
    kind: 'path',
    d: 'M 5.5 -45.6 L 5 -42.4 M 8 -46.1 L 8 -42.9 M 10.6 -46.6 L 11.2 -43.4',
    fill: 'none',
    stroke: '@fgDark',
    strokeWidth: 0.9,
    strokeLinecap: 'round'
  },
  {
    kind: 'path',
    d: 'M -14.5 -73 C -6 -68.5 6 -68.5 14.5 -73 L 14.5 -66.5 C 6 -62 -6 -62 -14.5 -66.5 Z',
    fill: '@fg'
  },
  {
    kind: 'path',
    d: 'M -14.5 -69.8 C -6 -65.3 6 -65.3 14.5 -69.8',
    fill: 'none',
    stroke: '@fgLight',
    strokeWidth: 1,
    opacity: 0.75
  },
  { kind: 'ellipse', cx: -9, cy: -85.6, rx: 2, ry: 1.3, fill: '@white', opacity: 0.7 },
  { kind: 'path', d: 'M -12.5 -90 C -12 -102 12 -102 12.5 -90 Z', fill: '@fgDark' },
  {
    kind: 'path',
    d: 'M -6 -91 L -5 -99 M 0 -91 L 0 -100.5 M 6 -91 L 5 -99',
    fill: 'none',
    stroke: '@fg',
    strokeWidth: 0.9,
    opacity: 0.7
  },
  { kind: 'rect', x: -13.8, y: -92.5, width: 27.6, height: 5, rx: 2.5, fill: '@fg' },
  { kind: 'circle', cx: 0, cy: -102, r: 3.8, fill: '@fgSoft' },
  { kind: 'circle', cx: -1, cy: -103, r: 1.4, fill: '@white', opacity: 0.8 },
  { kind: 'circle', cx: -4.6, cy: -84.5, r: 1.7, fill: '@ink' },
  { kind: 'circle', cx: 4.6, cy: -84.5, r: 1.7, fill: '@ink' },
  { kind: 'circle', cx: -4, cy: -85.2, r: 0.55, fill: '@white' },
  { kind: 'circle', cx: 5.2, cy: -85.2, r: 0.55, fill: '@white' },
  { kind: 'path', d: 'M -0.5 -82 L 10.5 -80.2 L -0.5 -79 Z', fill: '@carrot' },
  { kind: 'line', x1: 3, y1: -80.9, x2: 4, y2: -80, stroke: '@carrotDark', strokeWidth: 0.6 },
  { kind: 'ellipse', cx: -8.4, cy: -80, rx: 2.4, ry: 1.4, fill: '@blush', opacity: 0.75 },
  { kind: 'ellipse', cx: 8.4, cy: -80, rx: 2.4, ry: 1.4, fill: '@blush', opacity: 0.75 },
  {
    kind: 'path',
    d: 'M -3 -77 Q 0 -75 3 -77',
    fill: 'none',
    stroke: '@ink',
    strokeWidth: 1,
    strokeLinecap: 'round'
  }
]

export const AMETHYST_GEODE_SHAPES: CrystalGlobeRawShape[] = [
  { kind: 'ellipse', cx: 0, cy: 0, rx: 44, ry: 4.5, fill: '@shadow', opacity: 0.28 },
  { kind: 'path', d: 'M -46 0 C -50 -26 -34 -58 -4 -62 C 28 -64 50 -34 46 0 Z', fill: '$rock' },
  {
    kind: 'path',
    d: 'M -42 -30 C -36 -48 -22 -58 -4 -60',
    fill: 'none',
    stroke: '@rockLight',
    strokeWidth: 1.4,
    strokeLinecap: 'round',
    opacity: 0.7
  },
  { kind: 'ellipse', cx: -34, cy: -12, rx: 3, ry: 2, fill: '@rockDark', opacity: 0.5 },
  { kind: 'ellipse', cx: 37, cy: -20, rx: 2.4, ry: 1.6, fill: '@rockDark', opacity: 0.5 },
  { kind: 'circle', cx: 30, cy: -44, r: 1.2, fill: '@rockLight', opacity: 0.6 },
  {
    kind: 'path',
    d: 'M -40 -2 C -42 -24 -28 -52 -3 -55 C 24 -57 42 -30 40 -2 Z',
    fill: '@fgSoft',
    opacity: 0.6
  },
  {
    kind: 'path',
    d: 'M -36.5 -2 C -37.5 -22 -25 -47.5 -3 -50.5 C 21 -52.5 37.5 -27 36.5 -2 Z',
    fill: '@crystalDark'
  },
  {
    kind: 'path',
    d: 'M -32 -2 C -33 -20 -22 -42 -3 -45 C 18 -47 33 -24 32 -2 Z',
    fill: '$geodeCavity'
  },
  {
    kind: 'group',
    transform: 'rotate(58 -27 -22)',
    children: buildCrystalShardShapes(-27, -22, 7, 13, 0, 0.85)
  },
  {
    kind: 'group',
    transform: 'rotate(-58 27 -22)',
    children: buildCrystalShardShapes(27, -22, 7, 13, 0, 0.85)
  },
  {
    kind: 'group',
    transform: 'rotate(150 -6 -40)',
    children: buildCrystalShardShapes(-6, -40, 6, 9, 0, 0.7)
  },
  ...buildCrystalShardShapes(-24, -3, 8, 16, -5),
  ...buildCrystalShardShapes(-15, -3, 9, 23, -3),
  ...buildCrystalShardShapes(16, -3, 9, 21, 3),
  ...buildCrystalShardShapes(25, -3, 7, 14, 5),
  { kind: 'polygon', points: '-9.5,-4 -10.5,-62 0,-81 10.5,-62 9.5,-4', fill: '$crystalFacet' },
  { kind: 'polygon', points: '-9.5,-4 -10.5,-62 0,-81 -2,-4', fill: '@white', opacity: 0.24 },
  { kind: 'polygon', points: '2,-4 0,-81 10.5,-62 9.5,-4', fill: '@crystalDark', opacity: 0.35 },
  {
    kind: 'line',
    x1: 0,
    y1: -81,
    x2: -0.6,
    y2: -4,
    stroke: '@crystalLight',
    strokeWidth: 0.7,
    opacity: 0.8
  },
  {
    kind: 'ellipse',
    cx: 0,
    cy: -40,
    rx: 4.4,
    ry: 9.5,
    fill: '@bubbleWater',
    fillOpacity: 0.5,
    stroke: '@white',
    strokeWidth: 0.6,
    strokeOpacity: 0.75
  },
  {
    kind: 'circle',
    cx: 0.6,
    cy: -44.5,
    r: 2.5,
    fill: '$waterBubble',
    stroke: '@white',
    strokeWidth: 0.5
  },
  { kind: 'circle', cx: -0.2, cy: -45.4, r: 0.7, fill: '@white' },
  { kind: 'path', d: crystalGlobeSparklePath(7, -77, 3.6), fill: '@white', opacity: 0.9 },
  { kind: 'path', d: crystalGlobeSparklePath(-20, -14, 2.2), fill: '@white', opacity: 0.75 }
]

const COCONUT_CUBES: ReadonlyArray<readonly [number, number, number]> = [
  [-14, -14, 12],
  [-6, -10, -18],
  [3, -15, 24],
  [11, -11, -8],
  [-10, -21, 30],
  [6, -23, -26],
  [14, -19, 10],
  [-2, -20, 4],
  [-15, -6, -14],
  [9, -5, 18],
  [0, -7, -30]
]

function buildCoconutJelly(): CrystalGlobeRawShape[] {
  return COCONUT_CUBES.map(([x, y, angle]) => ({
    kind: 'group' as const,
    transform: `rotate(${angle} ${x} ${y})`,
    children: [
      {
        kind: 'rect' as const,
        x: x - 2.8,
        y: y - 2.8,
        width: 5.6,
        height: 5.6,
        rx: 1.4,
        fill: '@coconut' as const,
        fillOpacity: 0.85,
        stroke: '@white' as const,
        strokeWidth: 0.4
      },
      {
        kind: 'rect' as const,
        x: x - 1.8,
        y: y - 1.9,
        width: 1.6,
        height: 1.4,
        rx: 0.5,
        fill: '@white' as const,
        opacity: 0.95
      }
    ]
  }))
}

const STRAW_TRANSFORM = 'rotate(14 4 -80)'

export const COCONUT_MILK_TEA_SHAPES: CrystalGlobeRawShape[] = [
  { kind: 'ellipse', cx: 0, cy: 0, rx: 22, ry: 3.2, fill: '@shadow', opacity: 0.26 },
  {
    kind: 'path',
    d: 'M -24 -86 L 24 -86 L 19 -3 Q 18.6 0 15.5 0 L -15.5 0 Q -18.6 0 -19 -3 Z',
    fill: '@white',
    fillOpacity: 0.14,
    stroke: '@white',
    strokeWidth: 0.8,
    strokeOpacity: 0.55
  },
  {
    kind: 'path',
    d: 'M -23.2 -74 L 23.2 -74 L 18.6 -4 Q 18.3 -1.5 15.5 -1.5 L -15.5 -1.5 Q -18.3 -1.5 -18.6 -4 Z',
    fill: '$milkTea'
  },
  { kind: 'path', d: 'M -23.2 -74 L 23.2 -74 L 22.8 -68 L -22.8 -68 Z', fill: '@cream' },
  {
    kind: 'path',
    d: 'M -20 -61 C -8 -67 6 -55 20 -61 M -19 -26 C -8 -31 8 -22 19 -28',
    fill: 'none',
    stroke: '@cream',
    strokeWidth: 1.6,
    strokeLinecap: 'round',
    opacity: 0.5
  },
  { kind: 'circle', cx: -9, cy: -60, r: 1, fill: '@white', opacity: 0.35 },
  { kind: 'circle', cx: 12, cy: -30, r: 0.8, fill: '@white', opacity: 0.35 },
  {
    kind: 'group',
    transform: STRAW_TRANSFORM,
    children: [
      { kind: 'rect', x: 1.5, y: -80, width: 6, height: 72, rx: 3, fill: '@fgDark', opacity: 0.45 }
    ]
  },
  ...buildCoconutJelly(),
  { kind: 'path', d: 'M -21.6 -52 L 21.6 -52 L 20.4 -34 L -20.4 -34 Z', fill: '@fg' },
  {
    kind: 'path',
    d: 'M -21.4 -50.4 L 21.4 -50.4 M -20.6 -35.6 L 20.6 -35.6',
    fill: 'none',
    stroke: '@fgLight',
    strokeWidth: 0.7,
    opacity: 0.85
  },
  {
    kind: 'path',
    d: 'M 0 -39.6 C -5 -43 -4.6 -47.4 -1.8 -47.4 C -0.8 -47.4 0 -46.6 0 -45.8 C 0 -46.6 0.8 -47.4 1.8 -47.4 C 4.6 -47.4 5 -43 0 -39.6 Z',
    fill: '@fgSoft'
  },
  {
    kind: 'path',
    d: 'M -18.5 -80 L -14.6 -8',
    fill: 'none',
    stroke: '@white',
    strokeWidth: 2.4,
    strokeLinecap: 'round',
    opacity: 0.5
  },
  {
    kind: 'path',
    d: 'M -12.5 -80 L -11.8 -66',
    fill: 'none',
    stroke: '@white',
    strokeWidth: 1.2,
    strokeLinecap: 'round',
    opacity: 0.35
  },
  {
    kind: 'path',
    d: 'M -24.5 -87 C -22.5 -99 22.5 -99 24.5 -87 Z',
    fill: '@white',
    fillOpacity: 0.22,
    stroke: '@white',
    strokeWidth: 0.6,
    strokeOpacity: 0.5
  },
  {
    kind: 'ellipse',
    cx: 0,
    cy: -86.5,
    rx: 25,
    ry: 3.4,
    fill: '@white',
    fillOpacity: 0.45,
    stroke: '@white',
    strokeWidth: 0.6
  },
  {
    kind: 'group',
    transform: STRAW_TRANSFORM,
    children: [
      { kind: 'rect', x: 1.5, y: -119, width: 6, height: 33, rx: 3, fill: '@fg' },
      { kind: 'rect', x: 1.5, y: -113, width: 6, height: 2.4, fill: '@fgSoft' },
      { kind: 'rect', x: 1.5, y: -105, width: 6, height: 2.4, fill: '@fgSoft' },
      { kind: 'rect', x: 1.5, y: -97, width: 6, height: 2.4, fill: '@fgSoft' },
      {
        kind: 'rect',
        x: 2.4,
        y: -118,
        width: 1.4,
        height: 30,
        rx: 0.7,
        fill: '@white',
        opacity: 0.4
      }
    ]
  },
  {
    kind: 'path',
    d: 'M -16 -92 C -10 -95.5 -2 -96.5 4 -96',
    fill: 'none',
    stroke: '@white',
    strokeWidth: 1,
    strokeLinecap: 'round',
    opacity: 0.6
  }
]

const TREE_TIERS: ReadonlyArray<readonly [number, number, number]> = [
  [-54, 34, -18],
  [-76, 27, -42],
  [-96, 19, -64]
]

const TREE_LIGHTS: ReadonlyArray<readonly [number, number]> = [
  [-22, -24.5],
  [-10, -21.5],
  [3, -22],
  [16, -25],
  [26, -29],
  [-16, -48.5],
  [-4, -45.5],
  [9, -47.5],
  [19, -52],
  [-10, -69],
  [1, -67.5],
  [11, -71]
]

function buildTreeTiers(): CrystalGlobeRawShape[] {
  const shapes: CrystalGlobeRawShape[] = []
  for (const [tipY, w, baseY] of TREE_TIERS) {
    shapes.push({
      kind: 'path',
      d: `M 0 ${tipY} L ${w} ${baseY} C ${round(w * 0.6)} ${baseY + 4} ${round(-w * 0.6)} ${baseY + 4} ${-w} ${baseY} Z`,
      fill: '$pine'
    })
    shapes.push({
      kind: 'polygon',
      points: `0,${tipY} ${-w},${baseY} ${round(-w * 0.3)},${baseY + 2}`,
      fill: '@white',
      opacity: 0.08
    })
    shapes.push({ kind: 'path', d: buildSnowCapPath(w, baseY), fill: '@floorSnow', opacity: 0.95 })
  }
  return shapes
}

function buildTreeLights(): CrystalGlobeRawShape[] {
  const shapes: CrystalGlobeRawShape[] = []
  for (const [x, y] of TREE_LIGHTS) {
    shapes.push({ kind: 'circle', cx: x, cy: y, r: 3.4, fill: '@fg', opacity: 0.35 })
    shapes.push({ kind: 'circle', cx: x, cy: y, r: 1.4, fill: '@fgSoft' })
  }
  return shapes
}

export const STARLIGHT_TREE_SHAPES: CrystalGlobeRawShape[] = [
  { kind: 'circle', cx: 0, cy: -58, r: 46, fill: '$haloGlow', opacity: 0.9 },
  { kind: 'ellipse', cx: 0, cy: 0, rx: 26, ry: 3.6, fill: '@shadow', opacity: 0.26 },
  { kind: 'rect', x: -4.5, y: -17, width: 9, height: 17, rx: 1.5, fill: '@trunk' },
  { kind: 'rect', x: 1.5, y: -17, width: 3, height: 17, rx: 1, fill: '@shadow', opacity: 0.2 },
  ...buildTreeTiers(),
  {
    kind: 'path',
    d: 'M -26 -26 C -10 -20 10 -24 28 -30 M -20 -50 C -6 -45 8 -48 22 -54 M -13 -70 C -4 -67 6 -69 14 -73',
    fill: 'none',
    stroke: '@fgLight',
    strokeWidth: 1,
    strokeLinecap: 'round',
    opacity: 0.85
  },
  ...buildTreeLights(),
  { kind: 'line', x1: -20, y1: -34, x2: -20, y2: -29, stroke: '@goldLight', strokeWidth: 0.5 },
  {
    kind: 'rect',
    x: -22.2,
    y: -29,
    width: 4.4,
    height: 6,
    rx: 1,
    fill: '@fgSoft',
    transform: 'rotate(-8 -20 -26)'
  },
  { kind: 'line', x1: 16, y1: -58, x2: 16, y2: -53, stroke: '@goldLight', strokeWidth: 0.5 },
  {
    kind: 'rect',
    x: 13.8,
    y: -53,
    width: 4.4,
    height: 6,
    rx: 1,
    fill: '@fgSoft',
    transform: 'rotate(10 16 -50)'
  },
  { kind: 'circle', cx: 0, cy: -100, r: 11, fill: '$haloGlow' },
  {
    kind: 'polygon',
    points: crystalGlobeStarPoints(0, -100, 8, 3.4),
    fill: '$gold',
    stroke: '@goldLight',
    strokeWidth: 0.6
  },
  { kind: 'circle', cx: -1.6, cy: -102, r: 1.1, fill: '@white', opacity: 0.85 }
]
