import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const here = dirname(fileURLToPath(import.meta.url))
const screenDir = join(here, '..')
const readScreenFile = (name: string) => readFileSync(join(screenDir, name), 'utf8')

describe('Official Cloud Mobile UX Redesign (Plans, Main Settings & Traffic Controls)', () => {
  it('Task A: removes top intro/cheap copy, embeds benefits in plan cards, and moves Pricing & Billing FAQ modal entry to bottom', () => {
    const plansScreenSrc = readScreenFile('OfficialCloudPlansScreen.tsx')
    const plansCardSrc = readScreenFile('OfficialCloudMobilePlansCard.tsx')
    const plansFaqSrc = readScreenFile('OfficialCloudMobilePlansFaqModal.tsx')

    // 顶部移除导语与廉价措辞
    expect(plansScreenSrc).not.toContain('plans_section_clean_desc')
    expect(plansScreenSrc).not.toContain('plans_why_price')
    expect(plansScreenSrc).not.toContain('plans_e2ee_storage_note')
    expect(plansScreenSrc).not.toContain('廉价')
    expect(plansFaqSrc).not.toContain('廉价')

    // 问答入口放在兑换码区块下方（页面最底部），并打开独立居中弹窗
    const redeemIdx = plansScreenSrc.indexOf('redeem_card_title')
    const faqFooterIdx = plansScreenSrc.indexOf('plans_faq_trigger')
    expect(redeemIdx).toBeGreaterThan(-1)
    expect(faqFooterIdx).toBeGreaterThan(redeemIdx)
    expect(plansScreenSrc).toContain('<OfficialCloudMobilePlansFaqModal')

    // 独立问答弹窗遵守滚动条右侧呼吸间距与 4 条问答
    expect(plansFaqSrc).toContain('paddingRight: sharedTokens.spacing.mdTight')
    expect(plansFaqSrc).toContain('keyboardShouldPersistTaps="handled"')
    expect(plansFaqSrc).toContain('plans_faq_q1_title')
    expect(plansFaqSrc).toContain('plans_faq_q2_title')
    expect(plansFaqSrc).toContain('plans_faq_q3_title')
    expect(plansFaqSrc).toContain('plans_faq_q4_title')

    // 套餐卡片内置核心权益
    expect(plansCardSrc).toContain('plan_card_benefit_e2ee_sync')
    expect(plansCardSrc).toContain('plan_card_benefit_history_30d')
  })

  it('Task B: aligns Test Connection left / Sync Now right, moves 4 capabilities & E2EE copy into ? modals, and puts E2EE buttons equal-width on one row', () => {
    const controlSrc = readScreenFile('OfficialCloudMobileSyncControlCard.tsx')
    const keyCardSrc = readScreenFile('OfficialCloudMobileKeyCard.tsx')
    const helpModalsSrc = readScreenFile('OfficialCloudMobileHelpModals.tsx')

    // 操作按钮顺序：测试连接在左，立即同步在右
    const testIdx = controlSrc.indexOf('onPress={onTestConn}')
    const syncIdx = controlSrc.indexOf('onPress={onSyncNow}')
    expect(testIdx).toBeGreaterThan(-1)
    expect(syncIdx).toBeGreaterThan(testIdx)

    // 4 个功能说明卡片已从主界面移除并收进 ? 独立弹窗
    expect(controlSrc).not.toContain('pillarsList')
    expect(controlSrc).not.toContain('sync_console_intro')
    expect(controlSrc).toContain('<SettingsHelpIconButton')
    expect(controlSrc).toContain('<OfficialCloudMobileCapabilitiesHelpModal')

    // 端到端加密：长说明收进 ? 弹窗，双按钮在同一行内 flex: 1 等宽并排
    expect(keyCardSrc).not.toContain('e2ee_ready_clean_desc')
    expect(keyCardSrc).toContain('<SettingsHelpIconButton')
    expect(keyCardSrc).toContain('<OfficialCloudMobileE2eeHelpModal')
    expect(keyCardSrc).toContain('styles.equalBtnRow')
    const recoveryBtnIdx = keyCardSrc.indexOf('btn_view_recovery_key')
    const changePwdBtnIdx = keyCardSrc.indexOf('btn_change_master_pwd')
    expect(recoveryBtnIdx).toBeGreaterThan(-1)
    expect(changePwdBtnIdx).toBeGreaterThan(recoveryBtnIdx)
    expect(keyCardSrc).toMatch(
      /equalBtnRow[\s\S]*size="md"[\s\S]*style=\{styles\.flex1\}[\s\S]*size="md"[\s\S]*style=\{styles\.flex1\}/
    )
    expect(keyCardSrc).toContain('flexBasis: 0')
    expect(keyCardSrc).toContain('flexShrink: 1')
    expect(keyCardSrc).toContain('key="key-actions-unlocked"')
    expect(keyCardSrc).toContain('key="key-actions-locked"')

    // 移动端说明弹窗遵循滚动条右侧呼吸间距与禁用 bgSurfaceNormal
    expect(helpModalsSrc).toContain('paddingRight: sharedTokens.spacing.mdTight')
    expect(helpModalsSrc).toContain('keyboardShouldPersistTaps="handled"')
    expect(helpModalsSrc).not.toContain('bgSurfaceNormal')
  })

  it('Task B-3: puts threshold input + MB/GB unit selector on the same row right side and collapses hints into ? modal', () => {
    const trafficSrc = readScreenFile('MobileSyncTrafficSettingsSection.tsx')

    // 冗长说明收进 ? 独立弹窗，不在主界面平铺
    expect(trafficSrc).not.toContain('sync_traffic_enabled_hint')
    expect(trafficSrc).not.toContain('sync_traffic_threshold_hint')
    expect(trafficSrc).toContain('<SettingsHelpIconButton')
    expect(trafficSrc).toContain('<OfficialCloudMobileTrafficHelpModal')

    // 同一行右侧放输入框 + MB/GB 单位选择，接入统一换算工具
    expect(trafficSrc).toContain('styles.thresholdRow')
    expect(trafficSrc).toContain('styles.thresholdControls')
    expect(trafficSrc).toContain("label: 'MB', value: 'MB'")
    expect(trafficSrc).toContain("label: 'GB', value: 'GB'")
    expect(trafficSrc).toContain('switchSyncTrafficThresholdUnit')
    expect(trafficSrc).toContain('parseSyncTrafficThresholdInput')
    expect(trafficSrc).toContain('resolveSyncTrafficDisplayValue')
    expect(trafficSrc).not.toContain('bgSurfaceNormal')
  })
})
