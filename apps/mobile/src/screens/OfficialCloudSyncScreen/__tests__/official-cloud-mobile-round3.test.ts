import { readFileSync, readdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const here = dirname(fileURLToPath(import.meta.url))
const screenDir = join(here, '..')
const screensDir = join(screenDir, '..')
const servicesDir = join(screensDir, '..', 'services')

const readScreenFile = (name: string) => readFileSync(join(screenDir, name), 'utf8')
const countLines = (text: string) => text.split(/\r?\n/).length

describe('OfficialCloudSyncScreen Round 3 & Round 4 mobile UX & parity', () => {
  it('#2 keeps official-cloud in general settings group and adds subtle switch in IncrementalSyncConfigSheet', () => {
    const hubSrc = readFileSync(join(screensDir, 'SettingsScreen', 'settingsHubItems.ts'), 'utf8')
    const generalStart = hubSrc.indexOf("titleKey: 'settings.nav_group_general'")
    const aiStart = hubSrc.indexOf("titleKey: 'settings.hub_group_ai'")
    expect(generalStart).toBeGreaterThan(-1)
    expect(aiStart).toBeGreaterThan(generalStart)
    const generalSlice = hubSrc.slice(generalStart, aiStart)
    expect(generalSlice).toContain("id: 'official-cloud'")

    const sheetSrc = readFileSync(join(screensDir, 'IncrementalSyncConfigSheet.tsx'), 'utf8')
    expect(sheetSrc).toContain('!isOfficialCloudActive')
    expect(sheetSrc).toContain("'official_cloud.self_hosted_subtle_switch_hint'")
    expect(sheetSrc).toContain("'official_cloud.self_hosted_subtle_switch_action'")
    expect(sheetSrc).toContain("router.push('/settings/official-cloud')")
    expect(sheetSrc).toContain('<View style={styles.targetRow}>')
    expect(sheetSrc).toContain('borderColor: colors.primaryTrackMuted')

    const appBarStylesSrc = readFileSync(
      join(screensDir, 'DiaryScreen', 'components', 'DiaryAppBar.styles.ts'),
      'utf8'
    )
    expect(appBarStylesSrc).toMatch(/filterBtn:\s*\{[^}]*height:\s*36/)
  })

  it('#6 removes Breeze peace-of-mind highlight and renders uniform primary buttons across all 4 seasonal plans', () => {
    const plansCardSrc = readScreenFile('OfficialCloudMobilePlansCard.tsx')
    const plansScreenSrc = readScreenFile('OfficialCloudPlansScreen.tsx')
    const plansSrc = `${plansScreenSrc}\n${plansCardSrc}`
    const checkoutSrc = readScreenFile('OfficialCloudMobileCheckoutModal.tsx')

    expect(plansSrc).not.toContain('安心之选')
    expect(plansSrc).not.toContain('isPeaceOfMind')
    expect(plansSrc).not.toContain('主推 Pro')
    expect(plansSrc).not.toContain('➕')
    expect(plansCardSrc).toContain(
      '<Button variant="primary" size="sm" onPress={() => onSelectPlan(p)}>'
    )
    expect(plansCardSrc).toContain('当前周期不可降级')
    expect(plansScreenSrc).toContain('<StackScreenLayout')

    expect(checkoutSrc).toContain("st.status === 'paid'")
    expect(checkoutSrc).toContain("st.status === 'closed'")
    expect(checkoutSrc).toContain('pollInFlightRef')
  })

  it('#7 renders collapsible structured sync scope cards with monospace code pills and zero raw backticks or bullets', () => {
    const scopeSrc = readScreenFile('OfficialCloudMobileScopeCard.tsx')
    const incScreenSrc = readFileSync(join(screensDir, 'IncrementalSyncScreen.tsx'), 'utf8')

    expect(scopeSrc).toContain('Animated.timing')
    expect(scopeSrc).toContain('.baishou/settings/')
    expect(scopeSrc).toContain('vault_registry.json')
    expect(scopeSrc).toContain('codePill')
    expect(scopeSrc).not.toContain('•')

    expect(incScreenSrc).toContain('<OfficialCloudMobileScopeCard')
    expect(incScreenSrc).not.toContain('IncrementalSyncScopeList')
    expect(incScreenSrc).toContain(".replace(/`/g, '')")
  })

  it('#8 uses plain-language E2EE encryption copy and removes cryptographic jargon from UI strings', () => {
    const keyCardSrc = readScreenFile('OfficialCloudMobileKeyCard.tsx')
    const keyModalSrc = readScreenFile('OfficialCloudMobileKeyModal.tsx')
    const keyGuideSrc = readScreenFile('OfficialCloudMobileKeyGuideBlocks.tsx')
    const combined = `${keyCardSrc}\n${keyModalSrc}\n${keyGuideSrc}`

    expect(combined).toContain('云同步加密密码')
    expect(combined).toContain('应急恢复码')
    expect(combined).toContain('reencryptEnvelopeWithNewMasterPassword')
    expect(combined).toContain("t('official_cloud.key_guide_1_title'")
    expect(combined).toContain("t('official_cloud.key_guide_2_title'")
    expect(combined).toContain("t('official_cloud.key_guide_3_title'")

    expect(combined).not.toContain('数据加密密钥')
    expect(combined).not.toContain('加密信封')
    expect(combined).not.toMatch(/['"`][^'"`]*DEK[^'"`]*['"`]/)
  })

  it('#9 implements progressive hierarchy, logged-out feature hero, and 30-day diary version restore', () => {
    const mainSrc = readScreenFile('OfficialCloudSyncScreen.tsx')
    const heroSrc = readScreenFile('OfficialCloudMobileHeroSection.tsx')
    const loginSrc = readScreenFile('OfficialCloudMobileLoginView.tsx')
    const controlSrc = readScreenFile('OfficialCloudMobileSyncControlCard.tsx')
    const versionsScreenSrc = readScreenFile('OfficialCloudVersionsScreen.tsx')
    const versionsDetailActionsSrc = readScreenFile('official-cloud-version-detail.actions.ts')
    const versionsSvcSrc = readFileSync(
      join(servicesDir, 'mobile-baishou-cloud-versions.service.ts'),
      'utf8'
    )

    expect(loginSrc).toContain('<OfficialCloudMobileHeroSection')
    expect(heroSrc).toContain("'official_cloud.feat_e2ee_title'")
    expect(heroSrc).toContain("'official_cloud.feat_history_clean_title'")
    expect(heroSrc).toContain("'official_cloud.feat_multi_title'")

    const accountIdx = mainSrc.indexOf('<OfficialCloudMobileAccountCard')
    const keyIdx = mainSrc.indexOf('<OfficialCloudMobileKeyCard')
    const controlIdx = mainSrc.indexOf('<OfficialCloudMobileSyncControlCard')
    const scopeIdx = mainSrc.indexOf('<OfficialCloudMobileScopeCard')
    const supportIdx = mainSrc.lastIndexOf('<OfficialCloudMobileSupportCard')
    expect(accountIdx).toBeGreaterThan(-1)
    expect(keyIdx).toBeGreaterThan(accountIdx)
    expect(controlIdx).toBeGreaterThan(keyIdx)
    expect(scopeIdx).toBeGreaterThan(controlIdx)
    expect(supportIdx).toBeGreaterThan(scopeIdx)
    expect(mainSrc).toContain("router.push('/settings/official-cloud-plans')")

    const helpModalsSrc = readScreenFile('OfficialCloudMobileHelpModals.tsx')
    expect(controlSrc).toContain('历史版本时光机')
    expect(controlSrc).toContain('已绑设备管理')
    expect(controlSrc).toContain('<OfficialCloudMobileCapabilitiesHelpModal')
    expect(helpModalsSrc).toContain('无感自动云同步')
    expect(helpModalsSrc).toContain('上传前端到端加密')
    expect(helpModalsSrc).toContain('历史版本时光机')
    expect(helpModalsSrc).toContain('多端互通与设备管理')
    expect(mainSrc).toContain("router.push('/settings/official-cloud-versions')")
    expect(versionsScreenSrc).toContain('/settings/official-cloud-versions-detail')
    expect(versionsDetailActionsSrc).toContain('restoreMobileCloudFileVersionToLocal')
    expect(versionsDetailActionsSrc).toContain('purgeMobileCloudFileVersions')
    expect(versionsSvcSrc).toContain('decryptPayloadWithDekHex')
    expect(versionsSvcSrc).toContain('cloud-restore-backups')
  })

  it('keeps every OfficialCloudSyncScreen source file and touched sync file strictly <= 500 lines', () => {
    const screenFiles = readdirSync(screenDir).filter(
      (f) => f.endsWith('.ts') || f.endsWith('.tsx')
    )
    for (const file of screenFiles) {
      const lines = countLines(readScreenFile(file))
      expect(lines, `${file} exceeded 500 lines (${lines})`).toBeLessThanOrEqual(500)
    }

    const extraChecked = [
      join(screensDir, 'IncrementalSyncConfigSheet.tsx'),
      join(screensDir, 'IncrementalSyncScreen.tsx'),
      join(servicesDir, 'mobile-baishou-cloud-versions.service.ts')
    ]
    for (const fullPath of extraChecked) {
      const lines = countLines(readFileSync(fullPath, 'utf8'))
      expect(lines, `${fullPath} exceeded 500 lines (${lines})`).toBeLessThanOrEqual(500)
    }
  })
})
