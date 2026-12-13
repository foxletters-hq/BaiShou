import { describe, expect, it } from 'vitest'
import {
  CRYSTAL_GLOBE_CENTERPIECES,
  CRYSTAL_GLOBE_PARTICLES,
  type CrystalGlobeCenterpiece,
  type KeepsakeVisualConfig
} from '@baishou/shared'
import {
  buildCrystalGlobeScene,
  CRYSTAL_GLOBE_PARTICLE_RADIUS,
  CRYSTAL_GLOBE_SPHERE,
  CRYSTAL_GLOBE_VIEWBOX,
  deriveCrystalGlobePalette,
  getCrystalGlobeParticleSeeds,
  type CrystalGlobeShape
} from '../index'

const HEX6 = /^#[0-9A-F]{6}$/
const URL_REF = /^url\(#([a-zA-Z0-9_-]+)\)$/

function collectShapes(shapes: readonly CrystalGlobeShape[]): CrystalGlobeShape[] {
  const flat: CrystalGlobeShape[] = []
  for (const shape of shapes) {
    flat.push(shape)
    if (shape.kind === 'group') {
      flat.push(...collectShapes(shape.children))
    }
  }
  return flat
}

function assertValidPaint(
  paint: string | undefined,
  gradientIds: ReadonlySet<string>,
  prefix: string
): void {
  if (paint === undefined || paint === 'none') return
  const match = URL_REF.exec(paint)
  if (match) {
    const id = match[1]!
    expect(id.startsWith(`${prefix}-`)).toBe(true)
    expect(gradientIds.has(id)).toBe(true)
    return
  }
  expect(paint).toMatch(HEX6)
}

describe('crystal-globe shared geometry & palette', () => {
  it('derives valid uppercase hex palette colors and adapts plaque contrast', () => {
    const darkFg = deriveCrystalGlobePalette('#2E1065', '#0F172A')
    const lightFg = deriveCrystalGlobePalette('#FBBF24', '#1C1917')
    expect(darkFg.fg).toBe('#2E1065')
    expect(darkFg.isForegroundLight).toBe(false)
    expect(lightFg.isForegroundLight).toBe(true)
    expect(lightFg.plaqueText).toMatch(HEX6)
    expect(darkFg.plaqueText).toMatch(HEX6)

    const fallback = deriveCrystalGlobePalette('bad', 'also-bad')
    expect(fallback.fg).toBe('#C084FC')
    expect(fallback.bg).toBe('#2E1065')
  })

  it('builds complete, self-consistent SVG scenes for all 10 centerpieces and 4 particle modes', () => {
    for (const centerpiece of CRYSTAL_GLOBE_CENTERPIECES) {
      const accentCandidates = CRYSTAL_GLOBE_CENTERPIECES.filter((item) => item !== centerpiece)
      const accents: CrystalGlobeCenterpiece[] = [accentCandidates[0]!, accentCandidates[1]!]
      for (const particles of CRYSTAL_GLOBE_PARTICLES) {
        const config: KeepsakeVisualConfig = {
          templateType: 'crystal_globe',
          foregroundColor: '#39C5BB',
          backgroundColor: '#132A2E',
          innerContent: {
            particles,
            centerpiece,
            accents,
            plaqueText: 'Alice 2026'
          }
        }
        const prefix = `t_${centerpiece}_${particles}`
        const scene = buildCrystalGlobeScene(config, { idPrefix: prefix })

        expect(scene.viewBox).toEqual(CRYSTAL_GLOBE_VIEWBOX)
        expect(scene.sphere).toEqual(CRYSTAL_GLOBE_SPHERE)
        expect(scene.floorStyle).toBe(particles === 'snow' ? 'snow' : 'crystal')
        expect(scene.plaqueText).toBe('Alice 2026')
        expect(scene.layers.scenery).toHaveLength(3)

        const gradientIds = new Set(scene.gradients.map((g) => g.id))
        expect(gradientIds.size).toBe(scene.gradients.length)
        for (const grad of scene.gradients) {
          expect(grad.id.startsWith(`${prefix}-`)).toBe(true)
          for (const stop of grad.stops) {
            expect(stop.color).toMatch(HEX6)
          }
        }

        const allLayerShapes = [
          ...collectShapes(scene.layers.backdrop),
          ...collectShapes(scene.layers.floor),
          ...collectShapes(scene.layers.scenery),
          ...collectShapes(scene.layers.glass),
          ...collectShapes(scene.layers.base)
        ]
        expect(allLayerShapes.length).toBeGreaterThan(20)
        for (const shape of allLayerShapes) {
          assertValidPaint(shape.fill, gradientIds, prefix)
          assertValidPaint(shape.stroke, gradientIds, prefix)
        }

        const particleGradientIds = new Set(scene.particleGradients.map((g) => g.id))
        expect(scene.layers.particles.length).toBeGreaterThanOrEqual(16)
        for (const particle of scene.layers.particles) {
          for (const shape of collectShapes(particle.shapes)) {
            assertValidPaint(shape.fill, gradientIds, prefix)
            assertValidPaint(shape.stroke, gradientIds, prefix)
            assertValidPaint(shape.fill, particleGradientIds, prefix)
            assertValidPaint(shape.stroke, particleGradientIds, prefix)
          }
        }
      }
    }
  })

  it('keeps particle seeds deterministic and bounded inside the sphere', () => {
    for (const particles of CRYSTAL_GLOBE_PARTICLES) {
      const seedsA = getCrystalGlobeParticleSeeds(particles)
      const seedsB = getCrystalGlobeParticleSeeds(particles)
      expect(seedsA).toEqual(seedsB)
      for (const seed of seedsA) {
        const dist = Math.hypot(seed.x, seed.y)
        expect(dist).toBeLessThanOrEqual(CRYSTAL_GLOBE_PARTICLE_RADIUS + 2)
        expect(seed.durationMs).toBeGreaterThan(1000)
        expect(seed.size).toBeGreaterThan(0)
      }
    }
  })

  it('renders ornament on empty plaque and sanitizes unsafe idPrefix', () => {
    const emptyScene = buildCrystalGlobeScene(
      { templateType: 'crystal_globe', innerContent: { plaqueText: null } },
      { idPrefix: 'bad prefix!@#' }
    )
    const namedScene = buildCrystalGlobeScene({
      templateType: 'crystal_globe',
      innerContent: { plaqueText: '纪念日' }
    })
    expect(emptyScene.idPrefix).toBe('badprefix')
    expect(emptyScene.plaqueText).toBeNull()
    expect(emptyScene.layers.base.length).toBeGreaterThan(namedScene.layers.base.length)
  })
})
