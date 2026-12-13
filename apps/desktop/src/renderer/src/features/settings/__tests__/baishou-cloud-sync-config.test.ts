import * as fs from 'node:fs'
import * as path from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  DEFAULT_VISIBLE_NAV_IDS,
  SIDEBAR_NAV_GROUPS
} from '../../../components/Sidebar/sidebar-nav-catalog'
import { SETTINGS_TAB_SEGMENTS, pathnameToSettingsTabId } from '../settings-tabs.util'
import {
  buildOfficialCloudSyncConfigPayload,
  buildSelfHostedSyncConfigPayload
} from '../official-cloud/official-cloud-format.util'

describe('Official Cloud Sync Navigation, Two-Stage Flow & Gate Compliance', () => {
  it('registers official-cloud as the 3rd item under General in both SettingsShell and Sidebar catalog', () => {
    expect(SETTINGS_TAB_SEGMENTS[20]).toBe('official-cloud')
    expect(pathnameToSettingsTabId('/settings/official-cloud')).toBe(20)
    expect(pathnameToSettingsTabId('/hub/official-cloud')).toBe(20)

    const generalGroup = SIDEBAR_NAV_GROUPS.find((g) => g.key === 'settings-general')
    expect(generalGroup).toBeDefined()
    expect(generalGroup?.itemIds[2]).toBe('official-cloud')

    const shellSrc = fs.readFileSync(path.resolve(__dirname, '../SettingsShell.tsx'), 'utf8')
    const generalIdx = shellSrc.indexOf('settings.nav_group_general')
    const modelsIdx = shellSrc.indexOf('settings.nav_group_models')
    const generalSlice = shellSrc.slice(generalIdx, modelsIdx)
    const itemMatches = Array.from(generalSlice.matchAll(/id:\s*(\d+)/g)).map((m) => Number(m[1]))
    expect(itemMatches).toEqual([0, 19, 20])
  })

  it('decouples SyncConfigForm to self-hosted S3/WebDAV only while preserving mutual-exclusion protection', () => {
    const syncFormSrc = fs.readFileSync(
      path.resolve(__dirname, '../components/sync/SyncConfigForm.tsx'),
      'utf8'
    )
    expect(syncFormSrc).not.toContain('BaiShouCloudSyncForm')
    expect(syncFormSrc).not.toContain("key: 'baishou-cloud'")
    expect(syncFormSrc).toContain('isOfficialCloudActive')
    expect(syncFormSrc).toContain("'official-cloud'")

    const cloudPayload = buildOfficialCloudSyncConfigPayload(
      {
        target: 's3',
        enabled: true,
        endpoint: 'https://s3.example.com',
        s3AccessKey: 'keep-s3-ak',
        s3SecretKey: 'keep-s3-sk',
        s3Path: 'memories_sync',
        webdavUsername: 'keep-wd-user'
      },
      true,
      'http://127.0.0.1:3100/'
    )
    expect(cloudPayload.target).toBe('baishou-cloud')
    expect(cloudPayload.enabled).toBe(true)
    expect(cloudPayload.cloudApiBaseUrl).toBe('http://127.0.0.1:3100')
    expect(cloudPayload.path).toBe('')
    expect(cloudPayload.s3AccessKey).toBe('keep-s3-ak')
    expect(cloudPayload.webdavUsername).toBe('keep-wd-user')

    const draftSelfHosted = buildSelfHostedSyncConfigPayload(
      {
        enabled: false,
        target: 's3',
        cloudApiBaseUrl: 'http://127.0.0.1:3100',
        endpoint: 'https://s3.example.com',
        region: 'ap-shanghai',
        bucket: 'vault',
        s3AccessKey: 'ak',
        s3SecretKey: 'sk',
        s3Path: 'memories_sync',
        webdavUrl: '',
        webdavUsername: '',
        webdavPassword: '',
        webdavPath: 'memories_sync',
        fileConcurrency: 5,
        chunkConcurrency: 5,
        maxDivergencePercent: 100
      },
      { preserveOfficialCloudActive: true }
    )
    expect(draftSelfHosted.target).toBe('baishou-cloud')
    expect(draftSelfHosted.enabled).toBe(true)
    expect(draftSelfHosted.s3AccessKey).toBe('ak')

    const normalizedSelfHosted = buildSelfHostedSyncConfigPayload({
      enabled: true,
      target: 'webdav',
      cloudApiBaseUrl: 'http://127.0.0.1:3100',
      endpoint: ' https://s3.example.com/// ',
      region: ' ap-shanghai ',
      bucket: ' vault ',
      s3AccessKey: 'ak',
      s3SecretKey: 'sk',
      s3Path: '///s3\\\\sub///',
      webdavUrl: ' https://dav.example.com//remote.php//dav/// ',
      webdavUsername: ' user ',
      webdavPassword: 'pw',
      webdavPath: '/memories_sync//vaults\\',
      fileConcurrency: 5,
      chunkConcurrency: 5,
      maxDivergencePercent: 100
    })
    expect(normalizedSelfHosted.endpoint).toBe('https://s3.example.com')
    expect(normalizedSelfHosted.webdavUrl).toBe('https://dav.example.com/remote.php/dav')
    expect(normalizedSelfHosted.s3Path).toBe('s3/sub')
    expect(normalizedSelfHosted.webdavPath).toBe('memories_sync/vaults')
    expect(normalizedSelfHosted.path).toBe('memories_sync/vaults')
  })

  it('enforces strict two-stage login-first flow, 3s QR polling, seasonal names, and <= 500 lines per file', () => {
    const dir = path.resolve(__dirname, '../official-cloud')
    const entries = fs.readdirSync(dir)
    expect(entries.length).toBeGreaterThanOrEqual(11)

    const pageSrc = fs.readFileSync(path.join(dir, 'OfficialCloudSyncPage.tsx'), 'utf8')
    expect(pageSrc).toContain('!isLoggedIn ? (')
    expect(pageSrc).toContain('<OfficialCloudLoginView')
    expect(pageSrc).toContain('<OfficialCloudAccountHeader')
    expect(pageSrc).toContain('<OfficialCloudQuotaCard')
    expect(pageSrc).toContain('<OfficialCloudPlansSection')
    expect(pageSrc).toContain('<OfficialCloudSyncControlSection')

    const checkoutSrc = fs.readFileSync(path.join(dir, 'OfficialCloudCheckoutModal.tsx'), 'utf8')
    const pollerSrc = fs.readFileSync(
      path.join(dir, 'desktop-official-cloud-order-poller.ts'),
      'utf8'
    )
    expect(`${checkoutSrc}\n${pollerSrc}`).toContain('3000')

    const forbiddenLegacyNames = ['春' + '晓', '夏' + '茂', '秋' + '实', '冬' + '藏']
    for (const file of entries) {
      const fullPath = path.join(dir, file)
      if (!fs.statSync(fullPath).isFile()) continue
      const content = fs.readFileSync(fullPath, 'utf8')
      const lineCount = content.split(/\r?\n/).length
      expect(lineCount, `${file} exceeded 500 lines (${lineCount})`).toBeLessThanOrEqual(500)
      for (const badName of forbiddenLegacyNames) {
        expect(content, `${file} must not contain wrong plan name ${badName}`).not.toContain(
          badName
        )
      }
    }
  })

  it('enforces 3-tab segmented auth bar (password/code/register), inline agreement-left and submit-right footer, right-aligned modal footers, and rich agreement rendering', () => {
    const dir = path.resolve(__dirname, '../official-cloud')
    const loginSrc = fs.readFileSync(path.join(dir, 'OfficialCloudLoginView.tsx'), 'utf8')
    expect(loginSrc).toContain('<SegmentedControl')
    expect(loginSrc).toContain('stretch')
    expect(loginSrc).toContain('styles.primarySubmitBtn')
    expect(loginSrc).toContain('loginStyles.submitFooterRow')
    expect(loginSrc).toContain('loginStyles.actionsRow')
    expect(loginSrc).toContain('loginStyles.secondaryActionBtn')
    expect(loginSrc).toContain('loginStyles.forgotLinkBtn')
    expect(loginSrc).toContain('splitAgreementLinkTitle')
    expect(loginSrc).toContain('《用户服务协议与隐私保护声明》')
    expect(loginSrc).toContain("'登录'")
    expect(loginSrc).toContain('tab_register')
    expect(loginSrc).toContain('confirmPassword')
    expect(loginSrc).not.toContain('登录官方云同步')
    expect(loginSrc).not.toContain('variant="primary"')

    const footerIdx = loginSrc.indexOf('loginStyles.submitFooterRow')
    const agreeIdx = loginSrc.indexOf('loginStyles.agreeRow')
    const actionsIdx = loginSrc.indexOf('loginStyles.actionsRow')
    const primaryIdx = loginSrc.indexOf('styles.primarySubmitBtn')
    expect(footerIdx).toBeGreaterThan(-1)
    expect(agreeIdx).toBeGreaterThan(footerIdx)
    expect(actionsIdx).toBeGreaterThan(agreeIdx)
    expect(primaryIdx).toBeGreaterThan(actionsIdx)

    const loginCss = fs.readFileSync(path.join(dir, 'OfficialCloudLogin.module.css'), 'utf8')
    expect(loginCss).toContain('.submitFooterRow')
    expect(loginCss).toContain('.actionsRow')
    expect(loginCss).toContain('.secondaryActionBtn')
    expect(loginCss).toContain('.fieldHintRow')
    expect(loginCss).toContain('.forgotLinkBtn')
    expect(loginCss).toContain('justify-content: space-between;')
    expect(loginCss).toContain('justify-content: flex-end;')
    expect(loginCss).toContain('margin-left: auto;')
    expect(loginCss).toContain('.featureList')
    expect(loginCss).not.toContain('.heroBadge')
    expect(loginCss).not.toContain('.featureTag')

    const syncCss = fs.readFileSync(path.join(dir, 'OfficialCloudSync.module.css'), 'utf8')
    expect(syncCss).toContain('width: auto;')
    expect(syncCss).toContain('background-color: var(--color-primary);')

    const modalsCss = fs.readFileSync(path.join(dir, 'OfficialCloudModals.module.css'), 'utf8')
    expect(modalsCss).toContain('justify-content: flex-end;')

    const agreementSrc = fs.readFileSync(path.join(dir, 'OfficialCloudAgreementModal.tsx'), 'utf8')
    expect(agreementSrc).toContain('parseAgreementMarkdownBlocks')
    expect(agreementSrc).toContain('modalStyles.modalFooter')
    expect(agreementSrc).not.toContain('>{markdown}<')

    for (const modalFile of [
      'OfficialCloudAccountPasswordModal.tsx',
      'OfficialCloudAgreementModal.tsx',
      'OfficialCloudKeyModal.tsx',
      'OfficialCloudCheckoutModal.tsx',
      'OfficialCloudDevicesModal.tsx',
      'OfficialCloudVersionsModal.tsx',
      'OfficialCloudWorkspaceSwitchModal.tsx'
    ]) {
      const src = fs.readFileSync(path.join(dir, modalFile), 'utf8')
      expect(src, `${modalFile} must use right-aligned modalFooter`).toContain(
        'modalStyles.modalFooter'
      )
      expect(src, `${modalFile} must not pass invalid variant="primary"`).not.toContain(
        'variant="primary"'
      )
    }
  })

  it('prevents syncResult infinite loop, recovery key race wipe, and enforces atomic store selectors', () => {
    const dir = path.resolve(__dirname, '../official-cloud')
    const controlSrc = fs.readFileSync(
      path.join(dir, 'OfficialCloudSyncControlSection.tsx'),
      'utf8'
    )
    expect(controlSrc).toContain('lastConsumedSyncResultRef')
    expect(controlSrc).toContain('compressImagesOnInsert')

    const keyModalSrc = fs.readFileSync(path.join(dir, 'OfficialCloudKeyModal.tsx'), 'utf8')
    expect(keyModalSrc).toContain('}, [mode, initialChangeTab])')

    const checkoutSrc = fs.readFileSync(path.join(dir, 'OfficialCloudCheckoutModal.tsx'), 'utf8')
    const pollerSrc = fs.readFileSync(
      path.join(dir, 'desktop-official-cloud-order-poller.ts'),
      'utf8'
    )
    expect(`${checkoutSrc}\n${pollerSrc}`).toContain("status.status === 'closed'")
    expect(checkoutSrc).toContain('orderReqSeqRef')

    const versionsSrc = fs.readFileSync(path.join(dir, 'OfficialCloudVersionsModal.tsx'), 'utf8')
    expect(versionsSrc).toContain('collectAvailableHistoryMonths')
    expect(versionsSrc).toContain('HelpTooltip')
    expect(versionsSrc).toContain('useMemo')

    const cloudSyncPageSrc = fs.readFileSync(
      path.resolve(__dirname, '../CloudSyncPage.tsx'),
      'utf8'
    )
    expect(cloudSyncPageSrc).not.toContain('useSettingsStore()')

    const generalPaneSrc = fs.readFileSync(
      path.resolve(__dirname, '../components/GeneralSettingsPane.tsx'),
      'utf8'
    )
    expect(generalPaneSrc).not.toContain('useUserProfileStore()')

    const confirmHostSrc = fs.readFileSync(
      path.resolve(
        __dirname,
        '../../../components/IncrementalSyncConfirmDialog/IncrementalSyncConfirmHost.tsx'
      ),
      'utf8'
    )
    expect(confirmHostSrc).toContain('useIncrementalSyncPlanConfirmActions')
    expect(confirmHostSrc).not.toContain('useOrchestratedSync()')
  })

  it('enforces Round 3 UX contracts: hidden main-sidebar default, centered 880px container, neutral seasonal cards, structured scope panel, and jargon-free E2EE copy', () => {
    expect(DEFAULT_VISIBLE_NAV_IDS).not.toContain('official-cloud')

    const dir = path.resolve(__dirname, '../official-cloud')
    const loginCss = fs.readFileSync(path.join(dir, 'OfficialCloudLogin.module.css'), 'utf8')
    const layersCss = fs.readFileSync(path.join(dir, 'OfficialCloudLayers.module.css'), 'utf8')
    expect(loginCss).toContain('max-width: 880px;')
    expect(layersCss).toContain('max-width: 880px;')

    const plansSrc = fs.readFileSync(path.join(dir, 'OfficialCloudPlansSection.tsx'), 'utf8')
    expect(plansSrc).toContain('formatTierBadgeLabel(item.tier, t)')
    expect(plansSrc).not.toContain("item.tier === 'amber'")
    expect(plansSrc).not.toContain('主推 Pro')

    const controlSrc = fs.readFileSync(
      path.join(dir, 'OfficialCloudSyncControlSection.tsx'),
      'utf8'
    )
    expect(controlSrc).toContain('<OfficialCloudScopePanel')
    expect(controlSrc).not.toContain('IncrementalSyncScopeList')

    const scopeSrc = fs.readFileSync(path.join(dir, 'OfficialCloudScopePanel.tsx'), 'utf8')
    expect(scopeSrc).toContain('<code')
    expect(scopeSrc).toContain('.baishou/settings/')
    expect(scopeSrc).toContain('vault_registry.json')
    expect(scopeSrc).not.toContain('`.baishou/settings/`')

    for (const file of ['OfficialCloudAccountHeader.tsx', 'OfficialCloudKeyModal.tsx']) {
      const src = fs.readFileSync(path.join(dir, file), 'utf8')
      expect(src).not.toContain('DEK')
      expect(src).not.toContain('加密信封')
      expect(src).not.toContain('十六进制')
    }
  })

  it('uses Cloud icon for official-cloud navigation/banners and shows busy spinner overlay while updating E2EE password', () => {
    const shellSrc = fs.readFileSync(path.resolve(__dirname, '../SettingsShell.tsx'), 'utf8')
    const sidebarSrc = fs.readFileSync(
      path.resolve(__dirname, '../../../components/Sidebar/sidebar-nav-catalog.tsx'),
      'utf8'
    )
    const syncFormSrc = fs.readFileSync(
      path.resolve(__dirname, '../components/sync/SyncConfigForm.tsx'),
      'utf8'
    )
    const keyModalSrc = fs.readFileSync(
      path.resolve(__dirname, '../official-cloud/OfficialCloudKeyModal.tsx'),
      'utf8'
    )

    expect(shellSrc).toContain("label: t('settings.official_cloud_sync', '官方云同步'),")
    expect(shellSrc).not.toContain('ShieldCheck')
    expect(sidebarSrc).not.toContain('ShieldCheck')
    expect(syncFormSrc).not.toContain('ShieldCheck')
    expect(keyModalSrc).toContain('official-cloud-key-busy-view')
    expect(keyModalSrc).toContain("'official_cloud.key_updating_title'")
    expect(keyModalSrc).toContain('Loader2')
  })
})
