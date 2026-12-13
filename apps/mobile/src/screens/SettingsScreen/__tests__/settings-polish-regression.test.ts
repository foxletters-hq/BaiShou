import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const here = dirname(fileURLToPath(import.meta.url))
const settingsScreenDir = join(here, '..')
const repoRoot = join(settingsScreenDir, '..', '..', '..', '..', '..')

describe('Settings polish regressions (compression modal, PawPrint, keep-alive palette, account focus guard)', () => {
  it('replaces verbose compression prose with concise subtitle + icon-based help modal on both desktop and mobile', () => {
    const mobileSrc = readFileSync(
      join(settingsScreenDir, 'components', 'DiaryEditorSettingsSection.tsx'),
      'utf8'
    )
    const desktopSrc = readFileSync(
      join(
        repoRoot,
        'apps/desktop/src/renderer/src/features/settings/components/DiaryEditorSettingsPane.tsx'
      ),
      'utf8'
    )
    const desktopCss = readFileSync(
      join(
        repoRoot,
        'apps/desktop/src/renderer/src/features/settings/components/DiaryEditorSettingsPane.module.css'
      ),
      'utf8'
    )

    for (const src of [mobileSrc, desktopSrc]) {
      expect(src).toContain('SettingsHelpIconButton')
      expect(src).toContain('Modal')
      expect(src).toContain('Maximize2')
      expect(src).toContain('ScanText')
      expect(src).toContain('ShieldCheck')
      expect(src).toContain('MessageSquare')
      expect(src).toContain('diary_editor_compress_help_title')
      expect(src).toContain('diary_editor_compress_help_rule_photo_title')
      expect(src).toContain('diary_editor_compress_help_rule_long_title')
      expect(src).toContain('diary_editor_compress_help_rule_lossless_title')
      expect(src).toContain('diary_editor_compress_help_rule_scope_title')
    }

    // Mobile modal ScrollView must reserve right inset & themed indicator per 2-UI-Theme-Rule §3.1a.3/§3.12
    expect(mobileSrc).toContain('paddingRight: sharedTokens.spacing.mdTight')
    expect(mobileSrc).toContain('keyboardShouldPersistTaps="handled"')
    expect(mobileSrc).toContain('indicatorStyle={scrollIndicatorStyle(isDark)}')
    expect(mobileSrc).toContain('backgroundColor: colors.bgApp')
    expect(mobileSrc).toContain('borderColor: colors.borderCard')
    expect(mobileSrc).toContain('borderRadius: sharedTokens.radius.control')
    expect(mobileSrc).toContain('variant="outline"')
    expect(mobileSrc).toContain('marginTop: sharedTokens.spacing.xxs')
    // Desktop modal CSS uses three-tier recessed surface (--bg-app) & outlined close button
    expect(desktopSrc).toContain('variant="outlined"')
    expect(desktopCss).toContain('.compressHelpModal')
    expect(desktopCss).toMatch(/\.compressRuleCard\s*\{[^}]*background:\s*var\(--bg-app\);/s)
    expect(desktopCss).toMatch(
      /\.compressRuleCard\s*\{[^}]*border:\s*1px solid var\(--border-card\);/s
    )
    expect(desktopCss).toMatch(
      /\.compressRuleCard\s*\{[^}]*border-radius:\s*var\(--radius-control\);/s
    )
    expect(desktopCss).not.toMatch(/#[0-9a-fA-F]{3,8}|rgba?\(/i)
  })

  it('uses distinct icons for companion (PawPrint), memory (Waypoints), official-cloud (Cloud), ai-services (Server), and summary settings (Sparkles)', () => {
    const sidebarCatalog = readFileSync(
      join(repoRoot, 'apps/desktop/src/renderer/src/components/Sidebar/sidebar-nav-catalog.tsx'),
      'utf8'
    )
    expect(sidebarCatalog).toMatch(/companion:\s*\{[\s\S]*?<PawPrint\s*\/>[\s\S]*?path:\s*'\/chat'/)
    expect(sidebarCatalog).toMatch(/memory:\s*\{[\s\S]*?<Waypoints\s*\/>[\s\S]*?path:\s*'\/memory'/)
    expect(sidebarCatalog).toMatch(
      /'official-cloud':\s*\{[\s\S]*?<Cloud\s*\/>[\s\S]*?official-cloud/
    )
    expect(sidebarCatalog).toMatch(/'ai-services':\s*\{[\s\S]*?<Server\s*\/>[\s\S]*?ai-services/)
    expect(sidebarCatalog).toMatch(/'summary-settings':\s*\{[\s\S]*?<Sparkles\s*\/>[\s\S]*?summary/)
  })

  it('uses soft semantic theme tokens for BackgroundKeepAliveSection granted status pill', () => {
    const keepAliveSrc = readFileSync(
      join(settingsScreenDir, 'components', 'BackgroundKeepAliveSection.tsx'),
      'utf8'
    )
    expect(keepAliveSrc).toContain('colors.primaryContainer')
    expect(keepAliveSrc).toContain('colors.primaryTrackMuted')
    expect(keepAliveSrc).toContain('colors.onPrimaryContainer')
    expect(keepAliveSrc).toContain('colors.warningContainer')
    expect(keepAliveSrc).not.toContain('colors.success')
    expect(keepAliveSrc).not.toMatch(/#[0-9a-fA-F]{3,8}|rgba?\(/i)
  })

  it('guards setIdentityProfile in useSettingsAccount focus reload to avoid redundant re-renders', () => {
    const accountHookSrc = readFileSync(
      join(settingsScreenDir, 'components', 'useSettingsAccount.ts'),
      'utf8'
    )
    expect(accountHookSrc).toContain('setIdentityProfile((prev) =>')
    expect(accountHookSrc).toContain('? prev')
  })
})
