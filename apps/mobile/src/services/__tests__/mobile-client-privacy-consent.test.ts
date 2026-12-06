import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { BAISHOU_CLIENT_PRIVACY_POLICY_VERSION } from '@baishou/shared'
import { TEST_LOCALE_CODES } from '@baishou/shared/testing'

const { store, mockGetItem, mockSetItem, mockRemoveItem, mockExitApp } = vi.hoisted(() => {
  const map = new Map<string, string>()
  return {
    store: map,
    mockGetItem: vi.fn(async (key: string) => map.get(key) ?? null),
    mockSetItem: vi.fn(async (key: string, val: string) => {
      map.set(key, val)
    }),
    mockRemoveItem: vi.fn(async (key: string) => {
      map.delete(key)
    }),
    mockExitApp: vi.fn()
  }
})

vi.mock('@react-native-async-storage/async-storage', () => ({
  default: {
    getItem: mockGetItem,
    setItem: mockSetItem,
    removeItem: mockRemoveItem
  }
}))

vi.mock('react-native', () => ({
  Platform: { OS: 'android' },
  BackHandler: { exitApp: mockExitApp }
}))

import {
  MOBILE_CLIENT_PRIVACY_CONSENT_KEY,
  acceptMobileClientPrivacyPolicy,
  declineAndExitMobileApp,
  isMobileClientPrivacyAccepted,
  resetMobileClientPrivacyConsent,
  resetMobileClientPrivacyConsentCacheForTests
} from '../mobile-client-privacy-consent'
import { ONBOARDING_STORAGE_KEY } from '../../constants/storage'

const currentDir = dirname(fileURLToPath(import.meta.url))
const rootLayoutSrc = readFileSync(join(currentDir, '../../../app/_layout.tsx'), 'utf8')
const bootstrapCoreSrc = readFileSync(
  join(currentDir, '../../providers/baishou-provider/bootstrap-mobile-baishou-core.ts'),
  'utf8'
)
const finalizeRuntimeSrc = readFileSync(
  join(currentDir, '../../providers/baishou-provider/finalize-vault-runtime-handlers.ts'),
  'utf8'
)
const settingsAboutGroupSrc = readFileSync(
  join(currentDir, '../../screens/SettingsScreen/components/SettingsAboutGroup.tsx'),
  'utf8'
)
const privacyModalSrc = readFileSync(
  join(currentDir, '../../components/MobileClientPrivacyPolicyModal.tsx'),
  'utf8'
)
const agreementBodySrc = readFileSync(
  join(currentDir, '../../components/AgreementMarkdownBody.tsx'),
  'utf8'
)
const aboutCloudLegalSrc = readFileSync(
  join(
    currentDir,
    '../../../../../packages/ui/src/native/AboutSettingsCard/AboutCloudLegalSection.tsx'
  ),
  'utf8'
)
const aboutPrivacyContentSrc = readFileSync(
  join(
    currentDir,
    '../../../../../packages/ui/src/native/AboutSettingsCard/AboutSettingsPrivacyContent.tsx'
  ),
  'utf8'
)
const aboutContentSrc = readFileSync(
  join(
    currentDir,
    '../../../../../packages/ui/src/native/AboutSettingsCard/AboutSettingsAboutContent.tsx'
  ),
  'utf8'
)
const developerSectionSrc = readFileSync(
  join(currentDir, '../../screens/SettingsScreen/components/DeveloperSettingsSection.tsx'),
  'utf8'
)

describe('mobile first-launch privacy consent gate & 4-locale i18n symmetry', () => {
  beforeEach(() => {
    store.clear()
    vi.clearAllMocks()
    resetMobileClientPrivacyConsentCacheForTests()
  })

  it('stays pending before consent, records BAISHOU_CLIENT_PRIVACY_POLICY_VERSION on accept, and preserves existing ONBOARDING_STORAGE_KEY', async () => {
    // Simulate an upgraded device that already completed legacy onboarding
    store.set(ONBOARDING_STORAGE_KEY, '1')

    expect(await isMobileClientPrivacyAccepted()).toBe(false)
    expect(store.get(ONBOARDING_STORAGE_KEY)).toBe('1')

    await acceptMobileClientPrivacyPolicy()

    expect(await isMobileClientPrivacyAccepted()).toBe(true)
    expect(store.get(MOBILE_CLIENT_PRIVACY_CONSENT_KEY)).toBe(BAISHOU_CLIENT_PRIVACY_POLICY_VERSION)
    // Legacy onboarding state must NEVER be reset or destroyed
    expect(store.get(ONBOARDING_STORAGE_KEY)).toBe('1')

    await resetMobileClientPrivacyConsent()

    expect(await isMobileClientPrivacyAccepted()).toBe(false)
    expect(store.has(MOBILE_CLIENT_PRIVACY_CONSENT_KEY)).toBe(false)
    expect(store.get(ONBOARDING_STORAGE_KEY)).toBe('1')
    expect(developerSectionSrc).toContain('resetMobileClientPrivacyConsent')
    expect(developerSectionSrc).toContain("t('developer.reset_privacy_consent'")
  })

  it('calls BackHandler.exitApp cleanly when user declines privacy policy without modifying storage', () => {
    store.set(ONBOARDING_STORAGE_KEY, '1')
    declineAndExitMobileApp()
    expect(mockExitApp).toHaveBeenCalledTimes(1)
    expect(mockSetItem).not.toHaveBeenCalled()
    expect(mockRemoveItem).not.toHaveBeenCalled()
    expect(store.get(ONBOARDING_STORAGE_KEY)).toBe('1')
  })

  it('removes useMobileAnonymousTelemetry from _layout.tsx, overlays consent Modal over Stack while gating competing hosts and boot checks', () => {
    expect(rootLayoutSrc).not.toContain('useMobileAnonymousTelemetry')
    expect(rootLayoutSrc).toContain('MobileClientPrivacyPolicyModal')
    expect(rootLayoutSrc).not.toContain('LegacyMigrationPrompt')
    expect(bootstrapCoreSrc).not.toContain('detectFlutterLegacyMigrationPending')
    expect(rootLayoutSrc).toContain('{privacyAccepted ? <MobileBirthdayCelebrationHost /> : null}')
    expect(rootLayoutSrc).toContain(
      '{privacyAccepted ? <OfficialCloudMobileGlobalCelebrationHost /> : null}'
    )
    expect(rootLayoutSrc).toContain('if (!privacyAccepted) return')
    expect(finalizeRuntimeSrc).toContain('isMobileClientPrivacyAccepted()')
    expect(settingsAboutGroupSrc).not.toContain('MobileClientPrivacyPolicyModal')
    expect(settingsAboutGroupSrc).not.toContain('privacy.client_policy_entry')
    expect(aboutPrivacyContentSrc).toContain('AboutCloudLegalSection')
    expect(aboutContentSrc).toContain('AboutCloudLegalSection')
  })

  it('uses @baishou/ui/native Modal with centered logo+name header, right-aligned buttons, and clean agreement typography', () => {
    // 复用标准 Modal 与右对齐操作行，无小盾牌、无「白守隐私保护提示」标题、无内联折叠展开
    expect(privacyModalSrc).toContain('modalActionsStyle')
    expect(privacyModalSrc).toContain("from '@baishou/ui/native'")
    expect(privacyModalSrc).toContain('<Modal')
    expect(privacyModalSrc).toContain('closeOnBackdropPress={false}')
    expect(privacyModalSrc).toContain('brandRow')
    expect(privacyModalSrc).toContain("t('about.app_name'")
    expect(privacyModalSrc).not.toContain('ShieldCheck')
    expect(privacyModalSrc).not.toContain('consent_modal_title')
    expect(privacyModalSrc).not.toContain('Modal as RNModal')
    expect(privacyModalSrc).not.toContain('expandedInConsent')
    expect(privacyModalSrc).not.toContain('▼')
    expect(privacyModalSrc).not.toContain('▲')

    // 点击协议入口打开独立新弹窗，且底部按钮区分主次并统一 sm 档位
    expect(privacyModalSrc).toContain('setFullPolicyVisible(true)')
    expect(privacyModalSrc).toContain('variant="outline" size="sm"')
    expect(privacyModalSrc).toContain('variant="brand" size="sm"')
    expect(privacyModalSrc).toContain('splitAgreementLinkTitle')
    expect(privacyModalSrc).toContain('<AgreementMarkdownBody')

    // 协议正文渲染不再使用丑陋的荧光蓝背景条与 monospace 撑裂换行，保留滚动条呼吸间距
    for (const src of [agreementBodySrc, aboutCloudLegalSrc]) {
      expect(src).toContain('splitLeadingMetaBlocks')
      expect(src).toContain('paddingRight: sharedTokens.spacing.mdTight')
      expect(src).toContain('keyboardShouldPersistTaps="handled"')
      expect(src).not.toContain('backgroundColor: colors.primaryLight')
      expect(src).not.toContain("fontFamily: 'monospace'")
      expect(src).not.toContain("fontWeight: '700'")
    }
  })

  it('maintains 100% key symmetry across zh / zh-TW / en / ja for onboarding.json, app-shell.json, and settings.json', () => {
    const localesRoot = join(currentDir, '../../../../../packages/shared/src/i18n/locales')
    for (const fileName of ['onboarding.json', 'app-shell.json', 'settings.json']) {
      let baselineKeys: string[] | null = null
      for (const locale of TEST_LOCALE_CODES) {
        const parsed = JSON.parse(
          readFileSync(join(localesRoot, locale, fileName), 'utf8')
        ) as Record<string, unknown>
        const flatKeys: string[] = []
        const collectKeys = (obj: Record<string, unknown>, prefix = '') => {
          for (const [k, v] of Object.entries(obj)) {
            const full = prefix ? `${prefix}.${k}` : k
            if (v && typeof v === 'object' && !Array.isArray(v)) {
              collectKeys(v as Record<string, unknown>, full)
            } else {
              flatKeys.push(full)
            }
          }
        }
        collectKeys(parsed)
        flatKeys.sort()
        if (!baselineKeys) {
          baselineKeys = flatKeys
        } else {
          expect(flatKeys, `${locale}/${fileName} key mismatch`).toEqual(baselineKeys)
        }
      }
    }
  })
})
