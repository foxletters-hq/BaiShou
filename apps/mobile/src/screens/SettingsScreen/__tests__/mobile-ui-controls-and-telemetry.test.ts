import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const here = dirname(fileURLToPath(import.meta.url))
const settingsDir = join(here, '..')
const screensDir = join(settingsDir, '..')

describe('Mobile settings telemetry removal and unified Select heights', () => {
  it('completely removes AnonymousTelemetrySection from both PrivacySettingsScreen and SettingsScreen', () => {
    const privacySrc = readFileSync(join(settingsDir, 'PrivacySettingsScreen.tsx'), 'utf8')
    const settingsSrc = readFileSync(join(settingsDir, 'SettingsScreen.tsx'), 'utf8')

    expect(privacySrc).not.toContain('AnonymousTelemetrySection')
    expect(privacySrc).not.toContain('AnonymousTelemetrySettingsCard')
    expect(settingsSrc).not.toContain('AnonymousTelemetrySection')
    expect(settingsSrc).not.toContain('AnonymousTelemetrySettingsCard')
    expect(settingsSrc).toContain('<SettingsAboutGroup')
  })

  it('aligns IncrementalSyncConfigSheet and GraphScreenSettingsOrganize selects to mobileControlTokens.height', () => {
    const syncSheetSrc = readFileSync(join(screensDir, 'IncrementalSyncConfigSheet.tsx'), 'utf8')
    const graphOrganizeSrc = readFileSync(
      join(screensDir, 'GraphScreen', 'GraphScreenSettingsOrganize.tsx'),
      'utf8'
    )

    expect(syncSheetSrc).not.toMatch(/minHeight:\s*32\b/)
    expect(syncSheetSrc).toContain('minHeight: mobileControlTokens.height')
    expect(syncSheetSrc).not.toContain('ShieldCheck')
    expect(graphOrganizeSrc).not.toMatch(/minHeight:\s*30\b/)
    expect(graphOrganizeSrc).toContain('minHeight: mobileControlTokens.height')
  })

  it('removes v{{version}} from e2ee_ready_badge across all locales and displays spinner overlay while updating encryption password', () => {
    const repoRoot = join(screensDir, '..', '..', '..', '..')
    for (const locale of ['zh', 'zh-TW', 'en', 'ja']) {
      const json = JSON.parse(
        readFileSync(
          join(
            repoRoot,
            'packages',
            'shared',
            'src',
            'i18n',
            'locales',
            locale,
            'official-cloud.json'
          ),
          'utf8'
        )
      ) as { official_cloud: Record<string, string> }
      expect(json.official_cloud.e2ee_ready_badge).toBeTruthy()
      expect(json.official_cloud.e2ee_ready_badge).not.toMatch(/v\{\{version\}\}|v2/i)
      expect(json.official_cloud.key_updating_title).toBeTruthy()
      expect(json.official_cloud.key_updating_desc).toBeTruthy()
    }

    const keyCardSrc = readFileSync(
      join(screensDir, 'OfficialCloudSyncScreen', 'OfficialCloudMobileKeyCard.tsx'),
      'utf8'
    )
    const keyModalSrc = readFileSync(
      join(screensDir, 'OfficialCloudSyncScreen', 'OfficialCloudMobileKeyModal.tsx'),
      'utf8'
    )

    expect(keyCardSrc).not.toContain('v{{version}}')
    expect(keyCardSrc).toContain('Keyboard.dismiss()')
    expect(keyModalSrc).toContain('ActivityIndicator')
    expect(keyModalSrc).toContain('official-cloud-key-busy-view')
    expect(keyModalSrc).toContain("'official_cloud.key_updating_title'")
    expect(keyModalSrc).toContain("'official_cloud.key_updating_desc'")
  })
})
