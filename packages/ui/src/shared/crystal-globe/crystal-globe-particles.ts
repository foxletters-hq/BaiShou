import type { CrystalGlobeParticles } from '@baishou/shared'
import type {
  CrystalGlobeParticleGlyph,
  CrystalGlobeParticleMotion,
  CrystalGlobeParticleSeed,
  CrystalGlobeRawShape
} from './crystal-globe.types'
import { crystalGlobeSparklePath, round } from './crystal-globe-shape-helpers'

/** 粒子可活动的球内半径（相对球心，留出玻璃边缘） */
export const CRYSTAL_GLOBE_PARTICLE_RADIUS = 82
/** 粒子下边界（相对球心的 y，约为积雪 / 台座顶面） */
export const CRYSTAL_GLOBE_PARTICLE_FLOOR_Y = 60

/** 确定性伪随机（mulberry32），保证两端同一配置得到完全一致的粒子布局 */
function createSeededRandom(seed: number): () => number {
  let state = seed >>> 0
  return () => {
    state = (state + 0x6d2b79f5) >>> 0
    let t = state
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

function halfChordAt(y: number): number {
  const radius = CRYSTAL_GLOBE_PARTICLE_RADIUS
  return Math.sqrt(Math.max(0, radius * radius - y * y))
}

interface SeedGroupSpec {
  count: number
  glyph: (rand: () => number, index: number) => CrystalGlobeParticleGlyph
  motion: CrystalGlobeParticleMotion
  size: [number, number]
  opacity: [number, number]
  durationMs: [number, number]
  /** 起点 y 区间（相对球心） */
  startY: [number, number]
  travel: (rand: () => number, startY: number) => number
  sway: [number, number]
}

function lerp(range: [number, number], t: number): number {
  return range[0] + (range[1] - range[0]) * t
}

function buildSeedGroup(
  prefix: string,
  spec: SeedGroupSpec,
  rand: () => number
): CrystalGlobeParticleSeed[] {
  const seeds: CrystalGlobeParticleSeed[] = []
  for (let i = 0; i < spec.count; i += 1) {
    const y = lerp(spec.startY, rand())
    const travel = spec.travel(rand, y)
    const endY = spec.motion === 'fall' ? y + travel : spec.motion === 'twinkle' ? y : y - travel
    const sway = lerp(spec.sway, rand()) * (rand() > 0.5 ? 1 : -1)
    const maxHalf = Math.min(halfChordAt(y), halfChordAt(endY)) - Math.abs(sway) - 4
    const x = (rand() * 2 - 1) * Math.max(0, maxHalf) * 0.92
    seeds.push({
      id: `${prefix}-${i}`,
      glyph: spec.glyph(rand, i),
      motion: spec.motion,
      x: round(x),
      y: round(y),
      size: round(lerp(spec.size, rand())),
      opacity: round(lerp(spec.opacity, rand())),
      phase: round(rand()),
      durationMs: Math.round(lerp(spec.durationMs, rand())),
      travel: round(travel),
      sway: round(sway),
      rotate: Math.round(rand() * 360)
    })
  }
  return seeds
}

const PARTICLE_SPECS: Record<CrystalGlobeParticles, { seed: number; groups: SeedGroupSpec[] }> = {
  snow: {
    seed: 20261004,
    groups: [
      {
        count: 28,
        glyph: (rand) => (rand() > 0.72 ? 'flake' : 'dot'),
        motion: 'fall',
        size: [1.8, 4.6],
        opacity: [0.55, 0.95],
        durationMs: [6000, 10000],
        startY: [-82, 10],
        travel: (rand, y) => (CRYSTAL_GLOBE_PARTICLE_FLOOR_Y - y) * lerp([0.55, 0.95], rand()),
        sway: [3, 9]
      }
    ]
  },
  water_bubbles: {
    seed: 20260526,
    groups: [
      {
        count: 16,
        glyph: () => 'bubble',
        motion: 'rise',
        size: [3, 8.5],
        opacity: [0.55, 0.95],
        durationMs: [4200, 7200],
        startY: [16, 56],
        travel: (rand, y) => (y + 74) * lerp([0.5, 0.92], rand()),
        sway: [2, 6]
      }
    ]
  },
  music_notes: {
    seed: 20260502,
    groups: [
      {
        count: 8,
        glyph: (_rand, index) => (index % 3 === 2 ? 'beamed_notes' : 'eighth_note'),
        motion: 'drift',
        size: [8, 12.5],
        opacity: [0.7, 0.98],
        durationMs: [5200, 8200],
        startY: [-40, 40],
        travel: (rand) => lerp([14, 28], rand()),
        sway: [5, 12]
      },
      {
        count: 10,
        glyph: () => 'dot',
        motion: 'twinkle',
        size: [1.4, 2.6],
        opacity: [0.45, 0.85],
        durationMs: [2200, 3600],
        startY: [-72, 52],
        travel: () => 0,
        sway: [0, 1.5]
      }
    ]
  },
  stardust: {
    seed: 20251231,
    groups: [
      {
        count: 14,
        glyph: () => 'sparkle',
        motion: 'twinkle',
        size: [3.2, 7],
        opacity: [0.6, 1],
        durationMs: [2400, 4200],
        startY: [-76, 50],
        travel: (rand) => lerp([2, 6], rand()),
        sway: [1, 4]
      },
      {
        count: 10,
        glyph: () => 'dot',
        motion: 'drift',
        size: [1.4, 2.8],
        opacity: [0.45, 0.9],
        durationMs: [4800, 7600],
        startY: [-60, 50],
        travel: (rand) => lerp([8, 18], rand()),
        sway: [3, 8]
      }
    ]
  }
}

const seedCache = new Map<CrystalGlobeParticles, CrystalGlobeParticleSeed[]>()

/** 生成某类粒子的确定性布局种子（坐标相对球心；结果已缓存，返回只读副本语义的同一数组） */
export function getCrystalGlobeParticleSeeds(
  particles: CrystalGlobeParticles
): readonly CrystalGlobeParticleSeed[] {
  const hit = seedCache.get(particles)
  if (hit) return hit
  const spec = PARTICLE_SPECS[particles] ?? PARTICLE_SPECS.snow
  const rand = createSeededRandom(spec.seed)
  const seeds = spec.groups.flatMap((group, groupIndex) =>
    buildSeedGroup(`${particles}-${groupIndex}`, group, rand)
  )
  seedCache.set(particles, seeds)
  return seeds
}

/** 粒子字形（以 (0,0) 为中心）的原始图元 */
export function buildCrystalGlobeParticleGlyph(
  seed: Pick<CrystalGlobeParticleSeed, 'glyph' | 'size'>,
  particles: CrystalGlobeParticles
): CrystalGlobeRawShape[] {
  const s = seed.size
  switch (seed.glyph) {
    case 'flake': {
      const half = round(s / 2)
      return [
        {
          kind: 'path',
          d: `M ${-half} 0 L ${half} 0 M ${round(-half / 2)} ${round(-half * 0.87)} L ${round(
            half / 2
          )} ${round(half * 0.87)} M ${round(-half / 2)} ${round(half * 0.87)} L ${round(
            half / 2
          )} ${round(-half * 0.87)}`,
          fill: 'none',
          stroke: '@snowWhite',
          strokeWidth: round(Math.max(0.5, s * 0.14)),
          strokeLinecap: 'round'
        },
        { kind: 'circle', cx: 0, cy: 0, r: round(s * 0.14), fill: '@snowWhite' }
      ]
    }
    case 'bubble': {
      const r = round(s / 2)
      return [
        {
          kind: 'circle',
          cx: 0,
          cy: 0,
          r,
          fill: '$waterBubble',
          stroke: '@white',
          strokeWidth: 0.5,
          strokeOpacity: 0.75
        },
        {
          kind: 'circle',
          cx: round(-r * 0.35),
          cy: round(-r * 0.38),
          r: round(r * 0.26),
          fill: '@white',
          opacity: 0.9
        }
      ]
    }
    case 'eighth_note':
      return [
        { kind: 'circle', cx: 0, cy: 0, r: round(s * 0.62), fill: '@fg', opacity: 0.22 },
        {
          kind: 'ellipse',
          cx: round(-s * 0.16),
          cy: round(s * 0.3),
          rx: round(s * 0.22),
          ry: round(s * 0.16),
          fill: '@fgSoft',
          transform: `rotate(-20 ${round(-s * 0.16)} ${round(s * 0.3)})`
        },
        {
          kind: 'path',
          d: `M ${round(s * 0.05)} ${round(s * 0.28)} L ${round(s * 0.05)} ${round(-s * 0.42)} C ${round(
            s * 0.2
          )} ${round(-s * 0.3)} ${round(s * 0.34)} ${round(-s * 0.22)} ${round(s * 0.26)} ${round(-s * 0.02)}`,
          fill: 'none',
          stroke: '@fgSoft',
          strokeWidth: round(Math.max(0.6, s * 0.09)),
          strokeLinecap: 'round'
        }
      ]
    case 'beamed_notes':
      return [
        { kind: 'circle', cx: 0, cy: 0, r: round(s * 0.66), fill: '@fg', opacity: 0.2 },
        {
          kind: 'ellipse',
          cx: round(-s * 0.3),
          cy: round(s * 0.32),
          rx: round(s * 0.18),
          ry: round(s * 0.13),
          fill: '@fgSoft',
          transform: `rotate(-20 ${round(-s * 0.3)} ${round(s * 0.32)})`
        },
        {
          kind: 'ellipse',
          cx: round(s * 0.24),
          cy: round(s * 0.24),
          rx: round(s * 0.18),
          ry: round(s * 0.13),
          fill: '@fgSoft',
          transform: `rotate(-20 ${round(s * 0.24)} ${round(s * 0.24)})`
        },
        {
          kind: 'path',
          d: `M ${round(-s * 0.14)} ${round(s * 0.3)} L ${round(-s * 0.14)} ${round(-s * 0.36)} L ${round(
            s * 0.4
          )} ${round(-s * 0.44)} L ${round(s * 0.4)} ${round(s * 0.22)}`,
          fill: 'none',
          stroke: '@fgSoft',
          strokeWidth: round(Math.max(0.6, s * 0.08)),
          strokeLinejoin: 'round'
        },
        {
          kind: 'path',
          d: `M ${round(-s * 0.14)} ${round(-s * 0.36)} L ${round(s * 0.4)} ${round(-s * 0.44)}`,
          fill: 'none',
          stroke: '@fgSoft',
          strokeWidth: round(Math.max(1, s * 0.16))
        }
      ]
    case 'sparkle':
      return [
        { kind: 'circle', cx: 0, cy: 0, r: round(s * 0.7), fill: '@fg', opacity: 0.18 },
        { kind: 'path', d: crystalGlobeSparklePath(0, 0, round(s / 2)), fill: '@fgSoft' },
        { kind: 'circle', cx: 0, cy: 0, r: round(s * 0.09), fill: '@white' }
      ]
    case 'dot':
    default:
      return particles === 'snow'
        ? [{ kind: 'circle', cx: 0, cy: 0, r: round(s / 2), fill: '@snowWhite' }]
        : [
            { kind: 'circle', cx: 0, cy: 0, r: round(s * 1.1), fill: '@fg', opacity: 0.2 },
            { kind: 'circle', cx: 0, cy: 0, r: round(s / 2), fill: '@fgSoft' }
          ]
  }
}
