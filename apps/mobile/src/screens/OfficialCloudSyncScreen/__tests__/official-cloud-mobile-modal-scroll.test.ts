import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { TFunction } from 'i18next'
import { describe, expect, it, vi } from 'vitest'

vi.mock('react-native', () => ({
  Platform: { OS: 'android' },
  useWindowDimensions: () => ({ width: 360, height: 640 })
}))

vi.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 24, bottom: 24, left: 0, right: 0 })
}))

vi.mock('@baishou/ui/native', () => ({
  launchAvatarImageLibraryAsync: vi.fn(),
  requestAvatarLibraryPermission: vi.fn()
}))

import { BAISHOU_CLOUD_FALLBACK_PLANS } from '@baishou/shared'
import {
  OFFICIAL_CLOUD_MODAL_MAX_HEIGHT_RATIO,
  resolveOfficialCloudModalMaxHeight
} from '../official-cloud-modal-layout.util'
import { resolveMobileTierCapacityHint } from '../official-cloud-mobile.utils'

const here = dirname(fileURLToPath(import.meta.url))
const screenDir = join(here, '..')
const readScreenFile = (name: string) => readFileSync(join(screenDir, name), 'utf8')

describe('Official Cloud mobile modal scrollability & Sakura 200MB parity', () => {
  it('computes safe-area-aware modal maxHeight around 86% of viewport across phone sizes and insets', () => {
    expect(OFFICIAL_CLOUD_MODAL_MAX_HEIGHT_RATIO).toBeGreaterThanOrEqual(0.85)
    expect(OFFICIAL_CLOUD_MODAL_MAX_HEIGHT_RATIO).toBeLessThanOrEqual(0.88)

    // 标准全面屏手机（844dp，顶部状态栏 47 + 底部手势条 34）：86% 仍完整避开安全区
    expect(resolveOfficialCloudModalMaxHeight(844, { top: 47, bottom: 34 })).toBe(
      Math.round(844 * OFFICIAL_CLOUD_MODAL_MAX_HEIGHT_RATIO)
    )

    // 小屏手机 + 三键导航栏（640dp，顶部 28 + 底部 48）：受对称居中安全高度约束，不撞底栏
    const smallWith3BtnNav = resolveOfficialCloudModalMaxHeight(640, { top: 28, bottom: 48 })
    expect(smallWith3BtnNav).toBe(640 - (48 + 8) * 2)
    expect(smallWith3BtnNav).toBeLessThan(Math.round(640 * OFFICIAL_CLOUD_MODAL_MAX_HEIGHT_RATIO))

    // 横屏/分屏矮视口（360dp）：同样安全缩进不越界
    const splitScreen = resolveOfficialCloudModalMaxHeight(360, { top: 24, bottom: 0 })
    expect(splitScreen).toBe(296)

    // 异常屏幕高度安全兜底返回 undefined
    expect(resolveOfficialCloudModalMaxHeight(0, { top: 24, bottom: 24 })).toBeUndefined()
    expect(resolveOfficialCloudModalMaxHeight(Number.NaN, { top: 0, bottom: 0 })).toBeUndefined()
  })

  it('wraps OfficialCloudMobileCheckoutModal scrollable body inside ScrollView and pins footer actions below', () => {
    const checkoutSrc = readScreenFile('OfficialCloudMobileCheckoutModal.tsx')
    const checkoutStylesSrc = readScreenFile('official-cloud-mobile-checkout.styles.ts')

    expect(checkoutSrc).toContain('useOfficialCloudModalMaxHeight()')
    expect(checkoutSrc).toContain('contentMaxHeight={modalMaxHeight}')
    expect(checkoutSrc).toContain('avoidKeyboard={false}')
    expect(checkoutSrc).toContain('showsVerticalScrollIndicator')
    expect(checkoutSrc).toContain('keyboardShouldPersistTaps="handled"')
    expect(checkoutSrc).toContain('indicatorStyle={scrollIndicatorStyle(isDark)}')
    expect(checkoutSrc).toContain('testID="official-cloud-mobile-checkout-scroll"')

    const scrollStart = checkoutSrc.indexOf('<ScrollView')
    const scrollEnd = checkoutSrc.indexOf('</ScrollView>')
    const footerStart = checkoutSrc.indexOf('style={modalActionsStyle}')
    expect(scrollStart).toBeGreaterThan(-1)
    expect(scrollEnd).toBeGreaterThan(scrollStart)
    expect(footerStart).toBeGreaterThan(scrollEnd)

    const insideScroll = checkoutSrc.slice(scrollStart, scrollEnd)
    expect(insideScroll).toContain('<OfficialCloudMobileOrderHeaderCard')
    expect(insideScroll).toContain('<OfficialCloudMobileAddonGraceAlert')
    expect(insideScroll).toContain('<OfficialCloudMobileCheckoutQrSection')
    expect(insideScroll).toContain('checkout_mobile_wechat_desktop_hint')
    expect(insideScroll).toContain('checkout_refund_policy_notice')

    expect(checkoutStylesSrc).toContain('flexShrink: 1')
    expect(checkoutStylesSrc).toContain('minHeight: 0')
    expect(checkoutStylesSrc).toContain('paddingRight: sharedTokens.spacing.mdTight')
    expect(checkoutStylesSrc).toContain('paddingBottom: sharedTokens.spacing.sm')
  })

  it('applies safe maxHeight and ScrollView overflow guards across sibling Official Cloud modals', () => {
    const scrollableModals = [
      'OfficialCloudMobileAccountPasswordModal.tsx',
      'OfficialCloudMobileKeyModal.tsx',
      'OfficialCloudMobileDeletionSection.tsx',
      'OfficialCloudMobileWorkspaceSwitchModal.tsx',
      'OfficialCloudMobileCelebrationModal.tsx',
      'OfficialCloudMobileDevicesModal.tsx',
      'OfficialCloudMobileOrdersModal.tsx',
      'OfficialCloudMobilePlansFaqModal.tsx',
      'OfficialCloudMobileHelpModals.tsx',
      'OfficialCloudVaultPickerModal.tsx',
      'OfficialCloudMobileAvatarChoiceModal.tsx'
    ]

    for (const file of scrollableModals) {
      const src = readScreenFile(file)
      expect(src, `${file} should use useOfficialCloudModalMaxHeight`).toContain(
        'useOfficialCloudModalMaxHeight()'
      )
      expect(src, `${file} should pass contentMaxHeight={modalMaxHeight}`).toContain(
        'contentMaxHeight={modalMaxHeight}'
      )
      expect(src, `${file} should use <ScrollView`).toContain('<ScrollView')
      expect(src, `${file} should enable showsVerticalScrollIndicator`).toContain(
        'showsVerticalScrollIndicator'
      )
      expect(src, `${file} should handle keyboard taps inside ScrollView`).toContain(
        'keyboardShouldPersistTaps="handled"'
      )
    }

    const ordersSrc = readScreenFile('OfficialCloudMobileOrdersModal.tsx')
    expect(ordersSrc).not.toContain('showsVerticalScrollIndicator={false}')
    expect(ordersSrc).toContain('paddingRight: sharedTokens.spacing.mdTight')

    const agreementSrc = readScreenFile('OfficialCloudMobileAgreementModal.tsx')
    expect(agreementSrc).toContain('useOfficialCloudModalMaxHeight()')
    expect(agreementSrc).toContain('contentMaxHeight={modalMaxHeight}')
  })

  it('updates Sakura fallback quotas to 200MB and mobile capacity hint to 20M chars / 200 images', () => {
    const MB = 1024 * 1024
    const sakuraPlans = BAISHOU_CLOUD_FALLBACK_PLANS.filter((p) => p.tier === 'sakura')
    expect(sakuraPlans).toHaveLength(3)
    for (const plan of sakuraPlans) {
      expect(plan.storageQuotaBytes).toBe(200 * MB)
      expect(plan.historyQuotaBytes).toBe(200 * MB)
      expect(plan.description).toContain('200MB')
      expect(plan.description).toContain('200 张高清压缩插图')
    }

    const mockPlainT = ((_k: string, fallback: string) => fallback) as unknown as TFunction
    const hint = resolveMobileTierCapacityHint('sakura', mockPlainT)
    expect(hint).toContain('约两千万字文本')
    expect(hint).toContain('200 张高清压缩图片')
  })
})
