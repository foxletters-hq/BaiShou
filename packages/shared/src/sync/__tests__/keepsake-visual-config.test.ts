import { afterEach, describe, expect, it } from 'vitest'
import fc from 'fast-check'
import {
  clearCachedKeepsakes,
  getCachedKeepsakes,
  setCachedKeepsakes
} from '../baishou-cloud-keepsakes.cache'
import type { BaiShouCloudUserTitleDto } from '../baishou-cloud-keepsakes.types'
import {
  CRYSTAL_GLOBE_CENTERPIECES,
  CRYSTAL_GLOBE_PARTICLES,
  createDefaultKeepsakeVisualConfig,
  normalizeKeepsakeHexColor,
  normalizeKeepsakeVisualConfig,
  resolveUserTitleVisualConfig,
  type KeepsakeVisualConfig
} from '../keepsake-visual-config'

const HEX6 = /^#[0-9A-F]{6}$/

describe('normalizeKeepsakeHexColor', () => {
  it('normalizes #RGB / #RRGGBB in any case to uppercase #RRGGBB', () => {
    expect(normalizeKeepsakeHexColor('#abc')).toBe('#AABBCC')
    expect(normalizeKeepsakeHexColor(' #c084fc ')).toBe('#C084FC')
    expect(normalizeKeepsakeHexColor('#2E1065')).toBe('#2E1065')
  })

  it('rejects invalid colors', () => {
    for (const raw of ['', 'C084FC', '#12', '#12345', '#GGGGGG', 'red', 42, null, undefined, {}]) {
      expect(normalizeKeepsakeHexColor(raw)).toBeNull()
    }
  })
})

describe('normalizeKeepsakeVisualConfig', () => {
  it('returns null for classic / non-object / unknown template payloads', () => {
    for (const raw of [
      null,
      undefined,
      'crystal_globe',
      42,
      [],
      {},
      { templateType: 'classic' },
      { templateType: 'CRYSTAL_GLOBE' },
      { templateType: 'future_template', foregroundColor: '#FFFFFF' }
    ]) {
      expect(normalizeKeepsakeVisualConfig(raw)).toBeNull()
    }
  })

  it('fills defaults for a minimal crystal globe object', () => {
    expect(normalizeKeepsakeVisualConfig({ templateType: 'crystal_globe' })).toEqual(
      createDefaultKeepsakeVisualConfig()
    )
  })

  it('keeps a fully valid config intact', () => {
    const valid: KeepsakeVisualConfig = {
      templateType: 'crystal_globe',
      foregroundColor: '#39C5BB',
      backgroundColor: '#132A2E',
      innerContent: {
        particles: 'music_notes',
        centerpiece: 'synthesizer_mic',
        accents: ['coconut_milk_tea', 'violin'],
        plaqueText: 'Alice · 2026'
      }
    }
    expect(normalizeKeepsakeVisualConfig(valid)).toEqual(valid)
  })

  it('falls back on invalid colors and unknown future enums', () => {
    const result = normalizeKeepsakeVisualConfig({
      templateType: 'crystal_globe',
      foregroundColor: 'not-a-color',
      backgroundColor: '#0f172a',
      innerContent: { particles: 'confetti', centerpiece: 'dragon', accents: 'violin' }
    })
    expect(result).toEqual({
      templateType: 'crystal_globe',
      foregroundColor: '#C084FC',
      backgroundColor: '#0F172A',
      innerContent: { particles: 'snow', centerpiece: 'snowman', accents: [], plaqueText: null }
    })
  })

  it('filters, dedupes, removes centerpiece and truncates accents to 2', () => {
    const result = normalizeKeepsakeVisualConfig({
      templateType: 'crystal_globe',
      innerContent: {
        centerpiece: 'amethyst_geode',
        accents: [
          'amethyst_geode',
          'unknown',
          'coconut_milk_tea',
          'coconut_milk_tea',
          7,
          'snowman',
          'violin'
        ]
      }
    })
    expect(result?.innerContent.accents).toEqual(['coconut_milk_tea', 'snowman'])
  })

  it('trims plaque text, maps blank to null and truncates by code points', () => {
    const base = { templateType: 'crystal_globe' }
    expect(
      normalizeKeepsakeVisualConfig({ ...base, innerContent: { plaqueText: '   ' } })?.innerContent
        .plaqueText
    ).toBeNull()
    expect(
      normalizeKeepsakeVisualConfig({ ...base, innerContent: { plaqueText: 123 } })?.innerContent
        .plaqueText
    ).toBeNull()
    const emojiText = '🌸'.repeat(20)
    const truncated = normalizeKeepsakeVisualConfig({
      ...base,
      innerContent: { plaqueText: ` ${emojiText} ` }
    })?.innerContent.plaqueText
    expect(Array.from(truncated ?? '')).toHaveLength(16)
  })

  it('never throws on hostile getters', () => {
    const hostile = {
      templateType: 'crystal_globe',
      get innerContent(): never {
        throw new Error('boom')
      }
    }
    expect(() => normalizeKeepsakeVisualConfig(hostile)).not.toThrow()
    expect(normalizeKeepsakeVisualConfig(hostile)).toBeNull()
  })

  it('fast-check: arbitrary input never throws and always yields a contract-valid config or null', () => {
    const enumOrJunk = (values: readonly string[]) =>
      fc.oneof(fc.constantFrom(...values), fc.string(), fc.anything())
    const crystalArb = fc.record(
      {
        templateType: fc.oneof(fc.constant('crystal_globe'), fc.anything()),
        foregroundColor: fc.oneof(fc.stringMatching(/^#[0-9a-fA-F]{3,6}$/), fc.anything()),
        backgroundColor: fc.oneof(fc.stringMatching(/^#[0-9a-fA-F]{3,6}$/), fc.anything()),
        innerContent: fc.oneof(
          fc.record(
            {
              particles: enumOrJunk(CRYSTAL_GLOBE_PARTICLES),
              centerpiece: enumOrJunk(CRYSTAL_GLOBE_CENTERPIECES),
              accents: fc.oneof(
                fc.array(enumOrJunk(CRYSTAL_GLOBE_CENTERPIECES), { maxLength: 8 }),
                fc.anything()
              ),
              plaqueText: fc.oneof(
                fc.string({ maxLength: 40 }),
                fc.string({ unit: 'binary', maxLength: 40 }),
                fc.anything()
              )
            },
            { requiredKeys: [] }
          ),
          fc.anything()
        )
      },
      { requiredKeys: [] }
    )

    fc.assert(
      fc.property(fc.oneof(crystalArb, fc.anything()), (raw) => {
        const result = normalizeKeepsakeVisualConfig(raw)
        if (result === null) return
        expect(result.templateType).toBe('crystal_globe')
        expect(result.foregroundColor).toMatch(HEX6)
        expect(result.backgroundColor).toMatch(HEX6)
        expect(CRYSTAL_GLOBE_PARTICLES).toContain(result.innerContent.particles)
        expect(CRYSTAL_GLOBE_CENTERPIECES).toContain(result.innerContent.centerpiece)
        const { accents, centerpiece, plaqueText } = result.innerContent
        expect(accents.length).toBeLessThanOrEqual(2)
        expect(new Set(accents).size).toBe(accents.length)
        expect(accents).not.toContain(centerpiece)
        for (const accent of accents) expect(CRYSTAL_GLOBE_CENTERPIECES).toContain(accent)
        if (plaqueText !== null) {
          expect(plaqueText.trim()).toBe(plaqueText)
          expect(plaqueText.length).toBeGreaterThan(0)
          expect(Array.from(plaqueText).length).toBeLessThanOrEqual(16)
        }
        // 幂等：再次归一化结果不变
        expect(normalizeKeepsakeVisualConfig(result)).toEqual(result)
      }),
      { numRuns: 400, seed: 20261206 }
    )
  })
})

describe('resolveUserTitleVisualConfig & keepsakes cache passthrough', () => {
  afterEach(() => {
    clearCachedKeepsakes()
  })

  const legacyTitle: BaiShouCloudUserTitleDto = {
    id: 'title-legacy',
    label: '春樱之约',
    stylePreset: 'sakura',
    description: null,
    grantedAt: '2026-12-01T00:00:00.000Z',
    i18nKey: null
  }

  it('treats legacy titles without the field as classic', () => {
    expect(resolveUserTitleVisualConfig(legacyTitle)).toBeNull()
    expect(resolveUserTitleVisualConfig({ ...legacyTitle, visualConfig: null })).toBeNull()
    expect(resolveUserTitleVisualConfig(null)).toBeNull()
  })

  it('passes visualConfig through the SWR cache with deep isolation', () => {
    const globe = createDefaultKeepsakeVisualConfig()
    globe.innerContent.accents = ['violin']
    const globeTitle: BaiShouCloudUserTitleDto = {
      ...legacyTitle,
      id: 'title-globe',
      visualConfig: globe
    }
    setCachedKeepsakes(
      'user-alice',
      { equippedTitleId: null, titles: [legacyTitle, globeTitle], redeemedTickets: [] },
      1
    )
    globe.innerContent.accents.push('snowman')

    const cached = getCachedKeepsakes('user-alice', 1)
    expect(cached?.titles[0]).not.toHaveProperty('visualConfig')
    expect(cached?.titles[1]?.visualConfig?.innerContent.accents).toEqual(['violin'])

    cached!.titles[1]!.visualConfig!.innerContent.accents.length = 0
    expect(
      getCachedKeepsakes('user-alice', 1)?.titles[1]?.visualConfig?.innerContent.accents
    ).toEqual(['violin'])
  })
})
