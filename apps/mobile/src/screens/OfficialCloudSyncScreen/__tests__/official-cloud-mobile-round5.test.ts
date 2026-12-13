import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const memoryStorage = new Map<string, string>()

vi.mock('react-native', () => ({
  Platform: { OS: 'android' }
}))

vi.mock('@react-native-async-storage/async-storage', () => ({
  default: {
    getItem: vi.fn(async (key: string) => memoryStorage.get(key) ?? null),
    setItem: vi.fn(async (key: string, val: string) => {
      memoryStorage.set(key, val)
    }),
    removeItem: vi.fn(async (key: string) => {
      memoryStorage.delete(key)
    })
  }
}))

import { createMasterKeyEnvelope } from '@baishou/shared'
import { mobileBaiShouCloudSessionStore } from '../../../services/mobile-baishou-cloud-session.store'

const here = dirname(fileURLToPath(import.meta.url))
const screenDir = join(here, '..')
const servicesDir = join(screenDir, '..', '..', 'services')

const readScreenFile = (name: string) => readFileSync(join(screenDir, name), 'utf8')

describe('OfficialCloudSyncScreen Round 5 (#4, #6, #8, #17)', () => {
  beforeEach(() => {
    memoryStorage.clear()
    mobileBaiShouCloudSessionStore.resetCacheForTesting()
    ;(globalThis as unknown as { __DEV__?: boolean }).__DEV__ = true
  })

  it('#8 retains bound-device DEK across subscription/token expiry + renewal re-login, ignores stale vault URL while logged in, and purges on DEVICE_REVOKED', async () => {
    const user1 = {
      id: 'u-mobile-1',
      email: 'demo@example.com',
      nickname: 'DemoUser',
      avatarUrl: null,
      hasE2eeMasterKey: true,
      createdAt: '2026-01-01T00:00:00.000Z'
    }
    const dek1 = 'c'.repeat(64)

    await mobileBaiShouCloudSessionStore.saveAuthSession({
      apiBaseUrl: 'https://sync.foxletters.com',
      accessToken: 'token-initial',
      refreshToken: 'refresh-initial',
      user: user1
    })
    await mobileBaiShouCloudSessionStore.setDekHex(dek1)
    expect((await mobileBaiShouCloudSessionStore.getSessionState()).unlocked).toBe(true)

    // Stale vault sync config save without forceSwitch must NOT clobber active logged-in session
    await mobileBaiShouCloudSessionStore.setApiBaseUrl('http://127.0.0.1:3100')
    expect((await mobileBaiShouCloudSessionStore.getSessionState()).loggedIn).toBe(true)
    expect((await mobileBaiShouCloudSessionStore.getSessionState()).unlocked).toBe(true)

    // Simulate refresh token expiring after 30-day subscription expiry -> clearAuth()
    await mobileBaiShouCloudSessionStore.clearAuth()
    expect((await mobileBaiShouCloudSessionStore.getSessionState()).loggedIn).toBe(false)
    expect((await mobileBaiShouCloudSessionStore.getSessionState()).unlocked).toBe(false)

    // Different account on same device does NOT inherit user1's DEK
    await mobileBaiShouCloudSessionStore.saveAuthSession({
      apiBaseUrl: 'https://sync.foxletters.com',
      accessToken: 'token-other',
      refreshToken: 'refresh-other',
      user: { ...user1, id: 'u-mobile-2', email: 'other@qq.com', hasE2eeMasterKey: true }
    })
    expect((await mobileBaiShouCloudSessionStore.getSessionState()).unlocked).toBe(false)

    // User1 logs back in on this already-bound device to renew -> automatically unlocked!
    mobileBaiShouCloudSessionStore.resetCacheForTesting()
    const renewedState = await mobileBaiShouCloudSessionStore.saveAuthSession({
      apiBaseUrl: 'https://sync.foxletters.com',
      accessToken: 'token-renewed',
      refreshToken: 'refresh-renewed',
      user: user1
    })
    expect(renewedState.loggedIn).toBe(true)
    expect(renewedState.unlocked).toBe(true)
    expect(mobileBaiShouCloudSessionStore.isSyncReady('https://sync.foxletters.com')).toBe(true)

    // Explicit current-device revocation purges bound DEK
    await mobileBaiShouCloudSessionStore.clearAuth({ purgeBoundDek: true })
    const afterRevokeLogin = await mobileBaiShouCloudSessionStore.saveAuthSession({
      apiBaseUrl: 'https://sync.foxletters.com',
      accessToken: 'token-after-revoke',
      refreshToken: 'refresh-after-revoke',
      user: user1
    })
    expect(afterRevokeLogin.unlocked).toBe(false)
  })

  it('#4b locks mobile API base URL to official production endpoint when __DEV__ is false', async () => {
    ;(globalThis as unknown as { __DEV__?: boolean }).__DEV__ = false
    const state = await mobileBaiShouCloudSessionStore.setApiBaseUrl('http://127.0.0.1:3100', {
      forceSwitch: true
    })
    expect(state.apiBaseUrl).toBe('https://sync.foxletters.com')
  })

  it('#4, #6, #17 wires mobile @ email suffix autocomplete, unchecked default Checkbox + prompt modal, renewal auto-sync trigger, and divider spacing', () => {
    const loginSrc = readScreenFile('OfficialCloudMobileLoginView.tsx')
    const emailFieldSrc = readScreenFile('OfficialCloudMobileEmailField.tsx')
    const promptModalSrc = readScreenFile('OfficialCloudMobileAgreementPromptModal.tsx')
    const controlSrc = readScreenFile('OfficialCloudMobileSyncControlCard.tsx')
    const plansSrc = readScreenFile('OfficialCloudPlansScreen.tsx')
    const mainSrc = readScreenFile('OfficialCloudSyncScreen.tsx')
    const storeSrc = readFileSync(
      join(servicesDir, 'mobile-baishou-cloud-session.store.ts'),
      'utf8'
    )
    const cipherSrc = readFileSync(
      join(servicesDir, 'mobile-baishou-cloud-session.cipher.ts'),
      'utf8'
    )

    expect(loginSrc).toContain('useState(false)')
    expect(loginSrc).toContain('<Checkbox')
    expect(loginSrc).toContain('<OfficialCloudMobileEmailField')
    expect(loginSrc).toContain('<OfficialCloudMobileAgreementPromptModal')
    expect(loginSrc).toContain('__DEV__ ? (')

    expect(emailFieldSrc).toContain('getBaiShouCloudEmailSuggestions')
    expect(promptModalSrc).toContain('agree_prompt_confirm_btn')
    expect(controlSrc).toContain('marginVertical: sharedTokens.spacing.xs')
    expect(plansSrc).toContain("emitMobileCloudAutoSyncTrigger('subscription-renewed')")
    expect(mainSrc).toContain('reconcileDekWithEnvelope')
    expect(storeSrc).toContain('resolvePersistedDekForUser')
    expect(cipherSrc).toContain("typeof __DEV__ === 'boolean' && !__DEV__")
  })

  it('Round2 #4/#7/#131 reconciles mobile DEK across logout + localhost/127.0.0.1 re-login, merges sync_files head version, and uses ansontrio1004@gmail.com', async () => {
    const created = await createMasterKeyEnvelope({ masterPassword: 'MobileBoundPassword!2026' })
    const envelopeDto = {
      ...created.request,
      keyVersion: 1,
      updatedAt: '2026-11-14T00:00:00.000Z'
    }
    const user = {
      id: 'u-mobile-round2',
      email: 'demo@example.com',
      nickname: 'DemoUser',
      avatarUrl: null,
      hasE2eeMasterKey: true,
      createdAt: '2026-01-01T00:00:00.000Z'
    }

    await mobileBaiShouCloudSessionStore.saveAuthSession({
      apiBaseUrl: 'http://localhost:3100',
      accessToken: 'tok-1',
      refreshToken: 'ref-1',
      user
    })
    await mobileBaiShouCloudSessionStore.setDekHex(created.dekHex)
    await mobileBaiShouCloudSessionStore.clearAuth()
    expect((await mobileBaiShouCloudSessionStore.getSessionState()).unlocked).toBe(false)

    const relogin = await mobileBaiShouCloudSessionStore.saveAuthSession({
      apiBaseUrl: 'http://127.0.0.1:3100',
      accessToken: 'tok-2',
      refreshToken: 'ref-2',
      user
    })
    expect(relogin.unlocked).toBe(true)
    expect(await mobileBaiShouCloudSessionStore.reconcileDekWithEnvelope(envelopeDto)).toBe(
      created.dekHex
    )

    const versionsSrc = readFileSync(
      join(servicesDir, 'mobile-baishou-cloud-versions.service.ts'),
      'utf8'
    )
    expect(versionsSrc).toContain('mergeCurrentCloudFileIntoVersions')
    expect(versionsSrc).toContain('parseCloudHeadVersionId')

    const supportSrc = readScreenFile('OfficialCloudMobileSupportCard.tsx')
    expect(supportSrc).toContain('ansontrio1004@gmail.com')
    expect(supportSrc).not.toContain('baishou@' + 'mail.foxletters.com')
  })

  it('places Layout-2 login card with Scheme-B brand CTA above Layout-1 divider highlight list and keeps agreement on bottom row', () => {
    const loginSrc = readScreenFile('OfficialCloudMobileLoginView.tsx')
    const heroSrc = readScreenFile('OfficialCloudMobileHeroSection.tsx')
    const devEndpointSrc = readScreenFile('OfficialCloudMobileLoginDevEndpoint.tsx')
    const plansSrc = readScreenFile('OfficialCloudPlansScreen.tsx')
    const versionsScreenSrc = readScreenFile('OfficialCloudVersionsScreen.tsx')
    const versionsDetailSrc = readScreenFile('OfficialCloudVersionDetailScreen.tsx')
    const promptSrc = readScreenFile('OfficialCloudMobileAgreementPromptModal.tsx')
    const modalSrc = readScreenFile('OfficialCloudMobileAgreementModal.tsx')

    // Unified button size tiers: every Button sharing a region with an Input uses size="md" (40, Input height)
    for (const src of [loginSrc, devEndpointSrc, plansSrc]) {
      expect(src).not.toContain('matchInputHeight')
      expect(src).toContain('size="md"')
    }
    expect(versionsScreenSrc).not.toContain('matchInputHeight')
    expect(versionsDetailSrc).not.toContain('matchInputHeight')
    const loginButtons = [
      ...(loginSrc.match(/<Button\b[^>]*>/g) ?? []),
      ...(devEndpointSrc.match(/<Button\b[^>]*>/g) ?? [])
    ]
    expect(loginButtons.length).toBeGreaterThan(0)
    for (const tag of loginButtons) {
      expect(tag, `login button must use size="md": ${tag}`).toContain('size="md"')
    }

    // Standalone Layout-2 loginCard comes first (with lead header), followed by Layout-1 HeroSection divider list
    const cardIdx = loginSrc.indexOf('styles.loginCard')
    const heroIdx = loginSrc.indexOf('<OfficialCloudMobileHeroSection colors={colors} />')
    expect(cardIdx).toBeGreaterThan(-1)
    expect(heroIdx).toBeGreaterThan(cardIdx)
    expect(loginSrc).toContain('mobile_login_card_title')
    expect(loginSrc).toContain('mobile_reset_card_title')

    // HeroSection uses Layout-1 single card with hairline dividers, no nested featCard/badge/tag pills
    expect(heroSrc).toContain('borderTopWidth: StyleSheet.hairlineWidth')
    expect(heroSrc).not.toContain('featCard')
    expect(heroSrc).not.toContain('featTag')
    expect(heroSrc).not.toContain('hero_badge')

    // Three-tab SegmentedControl (password / code / register) uses default (larger) sizing, no size="small"
    const segIdx = loginSrc.indexOf('<SegmentedControl<LoginTabMode>')
    expect(segIdx).toBeGreaterThan(-1)
    const segBlock = loginSrc.slice(segIdx, loginSrc.indexOf('/>', segIdx))
    expect(segBlock).not.toContain('size="small"')

    // Scheme B: Primary submit uses explicit variant="brand", secondary actions use outline 40px buttons
    expect(loginSrc).toContain('variant="brand"')
    expect(loginSrc).toContain('styles.actionsRowSplit')
    expect(loginSrc).toContain('tab_register')
    expect(loginSrc).toContain('confirmPassword')
    expect(loginSrc).toContain('btn_submit_register')
    expect(loginSrc).not.toContain('placeholder_nickname')
    expect(loginSrc).toContain('未注册的邮箱验证后将自动创建账号')
    expect(loginSrc).toContain("'返回登录'")
    expect(loginSrc).toContain("'邮箱地址'")
    expect(loginSrc).toContain("'登录密码'")
    expect(loginSrc).toContain("'6 位邮箱验证码'")
    expect(loginSrc).toContain("'设置新密码（至少 8 位）'")

    const loginHelperSrc = readScreenFile('official-cloud-mobile-login.helper.ts')
    expect(loginHelperSrc).toContain('registerWithPassword')
    expect(loginHelperSrc).toContain('password !== confirmPassword')

    const accountCardSrc = readScreenFile('OfficialCloudMobileAccountCard.tsx')
    const pwdModalSrc = readScreenFile('OfficialCloudMobileAccountPasswordModal.tsx')
    const recoveryVerifySrc = readScreenFile('OfficialCloudMobileRecoveryVerifyView.tsx')
    const deletionSrc = readScreenFile('OfficialCloudMobileDeletionSection.tsx')
    expect(accountCardSrc).toContain('official-cloud-mobile-account-password-btn')
    expect(accountCardSrc).toContain('<OfficialCloudMobileAccountPasswordModal')
    expect(pwdModalSrc).toContain('updateAccountPassword')
    expect(pwdModalSrc).toContain('AUTH_PASSWORD_NOT_SET')
    expect(pwdModalSrc).toContain('paddingRight: sharedTokens.spacing.mdTight')
    expect(pwdModalSrc).not.toContain('bgSurfaceNormal')
    // 双重兜底：含发送验证码的移动端官方云弹窗内部均直接渲染语义化内联错误提示条，防止限流/校验报错不可见
    expect(pwdModalSrc).toContain('official-cloud-mobile-account-password-error')
    expect(pwdModalSrc).toContain('colors.errorContainer')
    expect(recoveryVerifySrc).toContain('official-cloud-mobile-recovery-verify-error')
    expect(recoveryVerifySrc).toContain('colors.errorContainer')
    expect(deletionSrc).toContain('official-cloud-mobile-deletion-modal-error')
    expect(deletionSrc).toContain('colors.errorContainer')

    // Actions row puts secondary button + brand CTA on same row, and agreeRow sits below actionsRow
    const actionsIdx = loginSrc.indexOf('styles.actionsRow')
    const agreeIdx = loginSrc.indexOf('<View style={styles.agreeRow}>')
    expect(actionsIdx).toBeGreaterThan(-1)
    expect(agreeIdx).toBeGreaterThan(actionsIdx)
    expect(loginSrc).toContain("'忘记密码'")
    expect(loginSrc).toContain("'登录'")
    expect(loginSrc).toContain("'重置密码并登录'")
    expect(loginSrc).not.toContain('登录官方云同步')
    expect(devEndpointSrc).toContain("justifyContent: 'flex-end'")
    expect(loginSrc).toContain('《用户服务协议与隐私保护声明》')
    expect(promptSrc).toContain('《用户服务协议与隐私保护声明》')
    expect(promptSrc).toContain("'服务协议'")
    expect(promptSrc).toContain("'请先阅读并同意'")
    expect(promptSrc).not.toContain('请先阅读并同意服务协议')
    expect(promptSrc).not.toContain('继续操作前，请先阅读并同意')
    expect(promptSrc).toContain("flexWrap: 'wrap'")

    // Full agreement modal keeps detailed legal title & markdown body
    expect(modalSrc).toContain('白守云同步用户服务协议与隐私保护声明')
    expect(modalSrc).toContain('BAISHOU_CLOUD_USER_AGREEMENT_MARKDOWN')
  })
})
