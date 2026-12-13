import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const here = dirname(fileURLToPath(import.meta.url))
const settingsDir = join(here, '..')
const componentsDir = join(settingsDir, 'components')
const repoRoot = join(settingsDir, '..', '..', '..', '..', '..')

describe('Mobile Settings Center v2.0 Desktop Parity & Clean-Room Compliance', () => {
  it('invalidates agent profile cache on wallpaper pick and normalizes blur/opacity before saving', () => {
    const chatBgHookSrc = readFileSync(join(componentsDir, 'useSettingsChatBackground.ts'), 'utf8')

    expect(chatBgHookSrc).not.toContain('notifyUserProfileRefresh()')
    expect(chatBgHookSrc.match(/notifyAgentProfileRefresh\(/g)?.length).toBe(3)
    expect(chatBgHookSrc).toContain('invalidateChatBackgroundDisplayCache()')
    expect(chatBgHookSrc).toContain(
      'resolveChatBackgroundForMobileUi(bgPath, services.attachmentManager)'
    )
    expect(chatBgHookSrc).toMatch(
      /normalizedPatch\.chatBackgroundBlur\s*=\s*normalizeChatBackgroundBlur/
    )
    expect(chatBgHookSrc).toMatch(
      /normalizedPatch\.chatBackgroundOverlayOpacity\s*=\s*normalizeChatBackgroundOverlayOpacity/
    )
    expect(chatBgHookSrc).toContain('services.settingsManager.setVaultChatBackground(')
  })

  it('aligns AI provider config form with Desktop API key visibility toggle, help tooltip, and model count header', () => {
    const formSrc = readFileSync(join(componentsDir, 'AIProviderConfigForm.tsx'), 'utf8')
    const modelListSrc = readFileSync(join(componentsDir, 'AIProviderModelList.tsx'), 'utf8')

    expect(formSrc).toContain('ai_config.test_connection_help')
    expect(formSrc).toContain('ai_config.deepseek_peak_pricing_help')
    expect(formSrc).toContain('secureTextEntry={!showApiKey}')
    expect(formSrc).toContain('<EyeOff')
    expect(formSrc).toContain('<Eye')

    expect(modelListSrc).toContain('settings.model_list_count')
    expect(modelListSrc).toContain("replace('$enabled', String(props.enabledModels.length))")
    expect(modelListSrc).toContain("replace('$total', String(props.models.length))")
    expect(modelListSrc).toContain('<ModelVisionBadge')
  })

  it('eliminates any types in TTSSettingsSection and keeps About/Privacy clean-room compliant', () => {
    const ttsSectionSrc = readFileSync(join(componentsDir, 'TTSSettingsSection.tsx'), 'utf8')
    const aboutGroupSrc = readFileSync(join(componentsDir, 'SettingsAboutGroup.tsx'), 'utf8')
    const aboutCardSrc = readFileSync(
      join(
        repoRoot,
        'packages',
        'ui',
        'src',
        'native',
        'AboutSettingsCard',
        'AboutSettingsAboutContent.tsx'
      ),
      'utf8'
    )
    const privacyCardSrc = readFileSync(
      join(
        repoRoot,
        'packages',
        'ui',
        'src',
        'native',
        'AboutSettingsCard',
        'AboutSettingsPrivacyContent.tsx'
      ),
      'utf8'
    )

    expect(ttsSectionSrc).not.toMatch(/\bany\b/)
    expect(ttsSectionSrc).toContain('GlobalModelsConfig')
    expect(ttsSectionSrc).toContain('getDefaultGlobalModels')
    expect(ttsSectionSrc).toContain('AIProviderConfig')

    for (const src of [aboutGroupSrc, aboutCardSrc, privacyCardSrc]) {
      expect(src).not.toMatch(
        /baishou@mail|Ratman|ctnilpp|Magnemomet|wurenmooncake|quotes-collection|fan-creations|语录收藏|优质二创/i
      )
    }
    expect(aboutCardSrc).toContain('Anson & Kasumiame Sakura & Tenkou Akatsuki')
    expect(aboutCardSrc).toContain('AGPL v3.0')
  })

  it('eliminates hardcoded hex and rgba colors across SettingsScreen components and ProviderBrandIcon', () => {
    const filesToCheck = [
      join(componentsDir, 'McpClientServerCard.tsx'),
      join(componentsDir, 'McpClientServerDetailModal.tsx'),
      join(componentsDir, 'McpClientServersSection.tsx'),
      join(componentsDir, 'SummaryGenerationCard.tsx'),
      join(componentsDir, 'summary-settings.styles.ts'),
      join(componentsDir, 'useSettingsAccount.ts'),
      join(
        repoRoot,
        'packages',
        'ui',
        'src',
        'native',
        'ProviderBrandIcon',
        'ProviderBrandIcon.tsx'
      )
    ]

    for (const filePath of filesToCheck) {
      const content = readFileSync(filePath, 'utf8')
      expect(content, filePath).not.toMatch(/#[0-9a-fA-F]{3,8}|rgba?\(/i)
      expect(content.split(/\r?\n/).length, filePath).toBeLessThan(500)
    }
  })
})
