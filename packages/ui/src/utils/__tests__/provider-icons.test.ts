import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { getProviderIcon, getProviderIconIds, hasProviderIcon } from '../provider-icons'
import { PROVIDER_ICON_IDS } from '../provider-icon-registry.generated'

const KNOWN_PROVIDER_IDS = [
  'openai',
  'gemini',
  'anthropic',
  'grok',
  'deepseek',
  'siliconflow',
  'kimi',
  'xiaomimimo',
  'minimax',
  'zhipu',
  'dashscope',
  'doubao',
  'volcengine',
  'lmstudio',
  'ollama',
  'openrouter',
  'opencodego',
  'mistral',
  'stepfun',
  'hunyuan',
  'vertexai',
  'vercel'
] as const

const MONO_DARK_VARIANT_IDS = [
  'openai',
  'anthropic',
  'grok',
  'kimi',
  'xiaomimimo',
  'lmstudio',
  'ollama',
  'openrouter',
  'opencodego',
  'vercel'
] as const

const COLOR_SHARED_IDS = [
  'gemini',
  'deepseek',
  'siliconflow',
  'minimax',
  'zhipu',
  'dashscope',
  'doubao',
  'volcengine',
  'mistral',
  'stepfun',
  'hunyuan',
  'vertexai'
] as const

const iconDir = join(__dirname, '../../assets/ai_provider_icon')

describe('provider-icons (LobeHub local assets)', () => {
  it('covers all built-in AI providers', () => {
    for (const id of KNOWN_PROVIDER_IDS) {
      expect(hasProviderIcon(id), `missing icon for ${id}`).toBe(true)
    }
    expect(PROVIDER_ICON_IDS.length).toBe(KNOWN_PROVIDER_IDS.length)
  })

  it('returns distinct high-contrast dark assets for monochrome providers and colorful brand assets for chromatic providers', () => {
    for (const id of KNOWN_PROVIDER_IDS) {
      const light = getProviderIcon(id, false)
      const dark = getProviderIcon(id, true)
      expect(light, `${id} light`).toBeTruthy()
      expect(dark, `${id} dark`).toBeTruthy()
    }

    for (const id of MONO_DARK_VARIANT_IDS) {
      expect(getProviderIcon(id, false), `${id} should differ in dark mode`).not.toBe(
        getProviderIcon(id, true)
      )
      const lightSvg = readFileSync(join(iconDir, `${id}.svg`), 'utf8')
      const darkSvg = readFileSync(join(iconDir, `${id}-dark.svg`), 'utf8')
      expect(lightSvg).toContain('#18181B')
      expect(lightSvg).not.toContain('currentColor')
      expect(darkSvg).toContain('#F4F4F5')
      expect(darkSvg).not.toContain('currentColor')
      expect(darkSvg).not.toMatch(
        /\b(?:fill|stroke)=["'](?:#000000|#000|#111111|#111|#18181b|black)["']/i
      )
    }

    for (const id of COLOR_SHARED_IDS) {
      expect(getProviderIcon(id, false), `${id} should share vivid color icon`).toBe(
        getProviderIcon(id, true)
      )
      const colorSvg = readFileSync(join(iconDir, `${id}-color.svg`), 'utf8')
      expect(colorSvg).not.toContain('currentColor')
      expect(colorSvg).not.toMatch(
        /\b(?:fill|stroke)=["'](?:#000000|#000|#111111|#111|#18181b|black)["']/i
      )
    }
  })

  it('supports monochrome option returning the monochrome asset for deepseek', () => {
    const mono = getProviderIcon('deepseek', false, { monochrome: true })
    const light = getProviderIcon('deepseek', false)
    const dark = getProviderIcon('deepseek', true)
    expect(mono).toBeTruthy()
    expect(mono).not.toBe(light)
    expect(mono).not.toBe(dark)
  })

  it('getProviderIconIds matches registry', () => {
    expect(getProviderIconIds().sort()).toEqual([...PROVIDER_ICON_IDS].sort())
  })
})
