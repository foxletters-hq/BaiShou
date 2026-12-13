import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { memoryCenterTabFromPath, shouldShowMemoryOnboarding } from '@baishou/shared'

const here = dirname(fileURLToPath(import.meta.url))

describe('mobile memory center tab', () => {
  it('should open vectors by default', () => {
    expect(memoryCenterTabFromPath('/memory')).toBe('vectors')
  })

  it('should keep onboarding visible until dismissed when embedding is missing', () => {
    expect(
      shouldShowMemoryOnboarding({
        dismissed: false,
        embeddingConfigured: false,
        pendingEmbedCount: 0,
        pendingGraphCount: 0
      })
    ).toBe(true)
  })

  it('should omit the top help tooltip and onboarding card while keeping the bottom-right organize fab', () => {
    const screenSrc = readFileSync(join(here, '../MemoryCenterScreen.tsx'), 'utf8')
    const chromeSrc = readFileSync(join(here, '../MemoryOrganizeChrome.tsx'), 'utf8')
    expect(screenSrc).not.toContain('HelpTooltip')
    expect(screenSrc).not.toContain('titleAddon')
    expect(screenSrc).not.toContain('MemoryCenterOnboardingCard')
    expect(screenSrc).not.toContain('MemoryOnboardingHost')
    expect(screenSrc).toContain('<MemoryOrganizeFabHost')
    expect(chromeSrc).not.toContain('MemoryOnboardingHost')
  })
})
