import type { CrystalGlobeRawGradient } from './crystal-globe.types'

/**
 * 水晶球渐变定义（纯数据，objectBoundingBox 坐标）。
 * 图元通过 `$<name>` 引用；场景构建时按实例前缀生成唯一 id，避免同屏多个水晶球冲突。
 */
export const CRYSTAL_GLOBE_GRADIENTS = {
  globeSphere: {
    type: 'radial',
    cx: 0.42,
    cy: 0.34,
    r: 0.74,
    fx: 0.38,
    fy: 0.28,
    stops: [
      { offset: 0, color: '@bgGlow' },
      { offset: 0.38, color: '@bgLight' },
      { offset: 0.78, color: '@bg' },
      { offset: 1, color: '@bgDeep' }
    ]
  },
  globeVignette: {
    type: 'radial',
    cx: 0.5,
    cy: 0.46,
    r: 0.54,
    stops: [
      { offset: 0.68, color: '@bgDeep', opacity: 0 },
      { offset: 1, color: '@bgDeep', opacity: 0.6 }
    ]
  },
  innerGlow: {
    type: 'radial',
    cx: 0.5,
    cy: 0.5,
    r: 0.5,
    stops: [
      { offset: 0, color: '@fg', opacity: 0 },
      { offset: 0.8, color: '@fg', opacity: 0 },
      { offset: 0.93, color: '@fg', opacity: 0.3 },
      { offset: 1, color: '@fgLight', opacity: 0.75 }
    ]
  },
  highlightBand: {
    type: 'linear',
    x1: 0.1,
    y1: 0,
    x2: 0.7,
    y2: 1,
    stops: [
      { offset: 0, color: '@white', opacity: 0.82 },
      { offset: 0.55, color: '@white', opacity: 0.28 },
      { offset: 1, color: '@white', opacity: 0 }
    ]
  },
  highlightSoft: {
    type: 'linear',
    x1: 1,
    y1: 1,
    x2: 0,
    y2: 0,
    stops: [
      { offset: 0, color: '@fgSoft', opacity: 0.5 },
      { offset: 1, color: '@white', opacity: 0 }
    ]
  },
  floorSnow: {
    type: 'linear',
    x1: 0,
    y1: 0,
    x2: 0,
    y2: 1,
    stops: [
      { offset: 0, color: '@floorSnow' },
      { offset: 1, color: '@floorSnowShade' }
    ]
  },
  floorCrystal: {
    type: 'linear',
    x1: 0,
    y1: 0,
    x2: 0,
    y2: 1,
    stops: [
      { offset: 0, color: '@crystalDark' },
      { offset: 1, color: '@bgDeep' }
    ]
  },
  crystalFacet: {
    type: 'linear',
    x1: 0,
    y1: 0,
    x2: 1,
    y2: 1,
    stops: [
      { offset: 0, color: '@crystalLight' },
      { offset: 0.5, color: '@crystal' },
      { offset: 1, color: '@crystalDark' }
    ]
  },
  baseBody: {
    type: 'linear',
    x1: 0,
    y1: 0,
    x2: 0,
    y2: 1,
    stops: [
      { offset: 0, color: '@baseLight' },
      { offset: 0.45, color: '@baseMid' },
      { offset: 1, color: '@baseDark' }
    ]
  },
  baseTrim: {
    type: 'linear',
    x1: 0,
    y1: 0,
    x2: 1,
    y2: 0,
    stops: [
      { offset: 0, color: '@fgDark' },
      { offset: 0.35, color: '@fgLight' },
      { offset: 0.62, color: '@fg' },
      { offset: 1, color: '@fgDark' }
    ]
  },
  plaque: {
    type: 'linear',
    x1: 0,
    y1: 0,
    x2: 0,
    y2: 1,
    stops: [
      { offset: 0, color: '@plaqueLight' },
      { offset: 1, color: '@plaqueDark' }
    ]
  },
  snowBall: {
    type: 'radial',
    cx: 0.38,
    cy: 0.32,
    r: 0.78,
    stops: [
      { offset: 0, color: '@snowWhite' },
      { offset: 0.55, color: '@snowWhite' },
      { offset: 1, color: '@snowShade' }
    ]
  },
  wood: {
    type: 'linear',
    x1: 0,
    y1: 0,
    x2: 0,
    y2: 1,
    stops: [
      { offset: 0, color: '@woodLight' },
      { offset: 0.5, color: '@wood' },
      { offset: 1, color: '@woodDark' }
    ]
  },
  pianoBody: {
    type: 'linear',
    x1: 0,
    y1: 0,
    x2: 0.4,
    y2: 1,
    stops: [
      { offset: 0, color: '@pianoBlackLight' },
      { offset: 1, color: '@pianoBlack' }
    ]
  },
  gold: {
    type: 'linear',
    x1: 0,
    y1: 0,
    x2: 1,
    y2: 1,
    stops: [
      { offset: 0, color: '@goldLight' },
      { offset: 0.45, color: '@gold' },
      { offset: 1, color: '@goldDark' }
    ]
  },
  spruce: {
    type: 'radial',
    cx: 0.45,
    cy: 0.42,
    r: 0.7,
    stops: [
      { offset: 0, color: '@spruce' },
      { offset: 1, color: '@spruceDark' }
    ]
  },
  synth: {
    type: 'linear',
    x1: 0,
    y1: 0,
    x2: 0,
    y2: 1,
    stops: [
      { offset: 0, color: '@synthBodyLight' },
      { offset: 1, color: '@synthBody' }
    ]
  },
  metal: {
    type: 'linear',
    x1: 0,
    y1: 0,
    x2: 1,
    y2: 0,
    stops: [
      { offset: 0, color: '@metalDark' },
      { offset: 0.45, color: '@metal' },
      { offset: 0.6, color: '@white' },
      { offset: 1, color: '@metalDark' }
    ]
  },
  milkTea: {
    type: 'linear',
    x1: 0,
    y1: 0,
    x2: 0,
    y2: 1,
    stops: [
      { offset: 0, color: '@milkTea' },
      { offset: 1, color: '@milkTeaDark' }
    ]
  },
  cupGlass: {
    type: 'linear',
    x1: 0,
    y1: 0,
    x2: 1,
    y2: 0,
    stops: [
      { offset: 0, color: '@white', opacity: 0.5 },
      { offset: 0.3, color: '@white', opacity: 0.1 },
      { offset: 0.8, color: '@white', opacity: 0.06 },
      { offset: 1, color: '@white', opacity: 0.32 }
    ]
  },
  pine: {
    type: 'linear',
    x1: 0,
    y1: 0,
    x2: 0,
    y2: 1,
    stops: [
      { offset: 0, color: '@pineLight' },
      { offset: 0.55, color: '@pine' },
      { offset: 1, color: '@pineDark' }
    ]
  },
  haloGlow: {
    type: 'radial',
    cx: 0.5,
    cy: 0.5,
    r: 0.5,
    stops: [
      { offset: 0, color: '@fgLight', opacity: 0.6 },
      { offset: 0.55, color: '@fg', opacity: 0.22 },
      { offset: 1, color: '@fg', opacity: 0 }
    ]
  },
  rock: {
    type: 'linear',
    x1: 0,
    y1: 0,
    x2: 0.8,
    y2: 1,
    stops: [
      { offset: 0, color: '@rockLight' },
      { offset: 0.5, color: '@rock' },
      { offset: 1, color: '@rockDark' }
    ]
  },
  geodeCavity: {
    type: 'radial',
    cx: 0.5,
    cy: 0.62,
    r: 0.6,
    stops: [
      { offset: 0, color: '@fgDark' },
      { offset: 1, color: '@fgDeep' }
    ]
  },
  waterBubble: {
    type: 'radial',
    cx: 0.36,
    cy: 0.3,
    r: 0.7,
    stops: [
      { offset: 0, color: '@white', opacity: 0.95 },
      { offset: 0.45, color: '@bubbleWater', opacity: 0.4 },
      { offset: 1, color: '@fgLight', opacity: 0.12 }
    ]
  },
  screenGlow: {
    type: 'radial',
    cx: 0.5,
    cy: 0.45,
    r: 0.6,
    stops: [
      { offset: 0, color: '@fgSoft' },
      { offset: 0.5, color: '@fg' },
      { offset: 1, color: '@fgDeep' }
    ]
  }
} satisfies Record<string, CrystalGlobeRawGradient>

export type CrystalGlobeGradientName = keyof typeof CRYSTAL_GLOBE_GRADIENTS
