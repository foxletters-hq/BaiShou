import React from 'react'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it, vi } from 'vitest'

vi.mock('react-i18next', async (importOriginal) => {
  const actual = await importOriginal<typeof import('react-i18next')>()
  return {
    ...actual,
    useTranslation: () => ({
      t: (key: string, fallback?: string, opts?: Record<string, unknown>) => {
        const template = fallback ?? key
        if (!opts) return template
        return template.replace(/\{\{\s*(\w+)\s*\}\}/g, (_, k: string) => String(opts[k] ?? ''))
      }
    })
  }
})

vi.mock('lucide-react-native', () => ({
  AlertOctagon: 'AlertOctagon',
  AlertTriangle: 'AlertTriangle',
  Check: 'Check',
  PackagePlus: 'PackagePlus'
}))

vi.mock('@baishou/ui/native', () => ({
  launchAvatarImageLibraryAsync: vi.fn(),
  requestAvatarLibraryPermission: vi.fn(),
  Button: ({ children, ...props }: { children?: React.ReactNode }) =>
    React.createElement('Button', props, children)
}))

import { BAISHOU_CLOUD_FALLBACK_PLANS, type BaiShouCloudSubscriptionDto } from '@baishou/shared'
import { OfficialCloudMobileOrderHeaderCard } from '../OfficialCloudMobileAddonGraceAlert'
import { OfficialCloudMobilePlansCard } from '../OfficialCloudMobilePlansCard'

const here = dirname(fileURLToPath(import.meta.url))
const screenDir = join(here, '..')

const MOCK_COLORS = {
  primary: 'var(--color-primary)',
  primaryLight: 'var(--color-primary-light)',
  textPrimary: 'var(--text-primary)',
  textSecondary: 'var(--text-secondary)',
  textTertiary: 'var(--text-tertiary)',
  textOnPrimary: 'var(--text-on-primary)',
  bgSurface: 'var(--bg-surface)',
  borderCard: 'var(--border-card)',
  borderSubtle: 'var(--border-subtle)'
} as unknown as React.ComponentProps<typeof OfficialCloudMobilePlansCard>['colors']

interface ElementSnapshot {
  type: unknown
  props: Record<string, unknown>
  texts: string[]
  children: ElementSnapshot[]
}

function inspectElement(node: React.ReactNode): ElementSnapshot[] {
  if (node === null || node === undefined || typeof node === 'boolean') return []
  if (typeof node === 'string' || typeof node === 'number') {
    return [{ type: '#text', props: {}, texts: [String(node)], children: [] }]
  }
  if (Array.isArray(node)) {
    return node.flatMap((child) => inspectElement(child))
  }
  if (React.isValidElement(node)) {
    const props = (node.props ?? {}) as Record<string, unknown>
    if (typeof node.type === 'function') {
      const rendered = (node.type as (p: Record<string, unknown>) => React.ReactNode)(props)
      return inspectElement(rendered)
    }
    const childSnapshots = inspectElement(props.children as React.ReactNode)
    const texts = childSnapshots.flatMap((c) => c.texts)
    return [{ type: node.type, props, texts, children: childSnapshots }]
  }
  return []
}

function findNodesWhere(
  nodes: ElementSnapshot[],
  predicate: (node: ElementSnapshot) => boolean
): ElementSnapshot[] {
  const out: ElementSnapshot[] = []
  for (const node of nodes) {
    if (predicate(node)) out.push(node)
    out.push(...findNodesWhere(node.children, predicate))
  }
  return out
}

const ACTIVE_SUB: BaiShouCloudSubscriptionDto = {
  planId: 'sakura_monthly',
  status: 'active',
  storageQuotaBytes: 100 * 1024 * 1024,
  storageUsedBytes: 1024,
  historyQuotaBytes: 100 * 1024 * 1024,
  historyUsedBytes: 0,
  historyRetentionDays: 30,
  monthlyDownloadQuotaBytes: 1024 ** 3,
  monthlyDownloadUsedBytes: 0,
  maxDevices: 2,
  maxSingleFileSizeBytes: 50 * 1024 * 1024,
  headRevision: 1,
  currentPeriodEnd: '2099-12-31T00:00:00.000Z',
  readonlyPeriodEnd: null,
  frozenPeriodEnd: null
}

describe('Mobile Official Cloud plan renewal extension & upgrade proration copy', () => {
  const seasonalPlans = BAISHOU_CLOUD_FALLBACK_PLANS.filter(
    (p) => p.tier !== 'addon' && p.billingCycle === 'monthly'
  )
  const addonPlan = BAISHOU_CLOUD_FALLBACK_PLANS.find((p) => p.tier === 'addon') ?? null

  it('renders active rollover & upgrade proration notice at the top of cardsStack above plan cards when user has an active subscription', () => {
    const tree = inspectElement(
      React.createElement(OfficialCloudMobilePlansCard, {
        cycle: 'monthly',
        seasonalPlans,
        addonPlan,
        sub: ACTIVE_SUB,
        activeTier: 'sakura',
        isSubActive: true,
        canPurchaseAddon: true,
        colors: MOCK_COLORS,
        onSelectPlan: vi.fn()
      })
    )

    expect(tree).toHaveLength(1)
    const rootChildren = tree[0]!.children
    expect(rootChildren[0]!.props.testID).toBe('official-cloud-mobile-plan-rollover-notice')

    const noticeText = rootChildren[0]!.texts.join(' ')
    expect(noticeText).toContain('当前会员续费顺延与升级折算说明')
    expect(noticeText).toContain('原到期时间基础上直接往后顺延')
    expect(noticeText).toContain('剩余会员额度/时长不会作废')
    expect(noticeText).toContain('等值折算为新方案的有效时长并往后延续累加')

    // 紧跟其后的是第一张套餐卡片（春樱）
    expect(rootChildren[1]!.texts.join(' ')).toContain('🌸 春樱 · Sakura')
  })

  it('renders general rollover notice at the bottom of cardsStack when user has no active subscription', () => {
    const tree = inspectElement(
      React.createElement(OfficialCloudMobilePlansCard, {
        cycle: 'monthly',
        seasonalPlans,
        addonPlan,
        sub: null,
        activeTier: null,
        isSubActive: false,
        canPurchaseAddon: false,
        colors: MOCK_COLORS,
        onSelectPlan: vi.fn()
      })
    )

    const rootChildren = tree[0]!.children
    const lastChild = rootChildren[rootChildren.length - 1]!
    expect(lastChild.props.testID).toBe('official-cloud-mobile-plan-rollover-notice')
    expect(lastChild.texts.join(' ')).toContain('续费顺延与升级折算说明')
    expect(rootChildren[0]!.texts.join(' ')).toContain('🌸 春樱 · Sakura')
  })

  it('renders upgrade/renew rollover note inside OfficialCloudMobileOrderHeaderCard and wires actionKind from OfficialCloudMobileCheckoutModal', () => {
    const breezePlan = BAISHOU_CLOUD_FALLBACK_PLANS.find((p) => p.planId === 'breeze_monthly')!
    const addonSku = BAISHOU_CLOUD_FALLBACK_PLANS.find((p) => p.planId === 'addon_download_10gb')!

    const upgradeTree = inspectElement(
      React.createElement(OfficialCloudMobileOrderHeaderCard, {
        selectedPlan: breezePlan,
        actionKind: 'upgrade',
        displayAmountCents: 1200,
        activeOutTradeNo: 'BS_MOB_UP_1',
        createError: null,
        creatingOrder: false,
        colors: MOCK_COLORS
      })
    )
    const upgradeNotes = findNodesWhere(
      upgradeTree,
      (n) => n.props.testID === 'official-cloud-mobile-checkout-rollover-notice'
    )
    expect(upgradeNotes).toHaveLength(1)
    expect(upgradeNotes[0]!.texts.join(' ')).toContain('剩余会员额度/时长不会作废')

    const renewTree = inspectElement(
      React.createElement(OfficialCloudMobileOrderHeaderCard, {
        selectedPlan: breezePlan,
        actionKind: 'renew',
        displayAmountCents: 1200,
        activeOutTradeNo: 'BS_MOB_RN_1',
        createError: null,
        creatingOrder: false,
        colors: MOCK_COLORS
      })
    )
    const renewNotes = findNodesWhere(
      renewTree,
      (n) => n.props.testID === 'official-cloud-mobile-checkout-rollover-notice'
    )
    expect(renewNotes).toHaveLength(1)
    expect(renewNotes[0]!.texts.join(' ')).toContain('同档续费顺延')

    const subscribeTree = inspectElement(
      React.createElement(OfficialCloudMobileOrderHeaderCard, {
        selectedPlan: breezePlan,
        actionKind: 'subscribe',
        displayAmountCents: 1200,
        activeOutTradeNo: 'BS_MOB_SUB_1',
        createError: null,
        creatingOrder: false,
        colors: MOCK_COLORS
      })
    )
    expect(
      findNodesWhere(
        subscribeTree,
        (n) => n.props.testID === 'official-cloud-mobile-checkout-rollover-notice'
      )
    ).toHaveLength(0)

    const addonTree = inspectElement(
      React.createElement(OfficialCloudMobileOrderHeaderCard, {
        selectedPlan: addonSku,
        actionKind: 'upgrade',
        displayAmountCents: 500,
        activeOutTradeNo: 'BS_MOB_ADD_1',
        createError: null,
        creatingOrder: false,
        colors: MOCK_COLORS
      })
    )
    expect(
      findNodesWhere(
        addonTree,
        (n) => n.props.testID === 'official-cloud-mobile-checkout-rollover-notice'
      )
    ).toHaveLength(0)

    const checkoutSrc = readFileSync(
      join(screenDir, 'OfficialCloudMobileCheckoutModal.tsx'),
      'utf8'
    )
    expect(checkoutSrc).toContain('actionKind={actionKind}')
  })

  it('uses mobileTypography and sharedTokens without hardcoded hex colors in OfficialCloudMobilePlanRolloverNotice.tsx', () => {
    const noticeSrc = readFileSync(
      join(screenDir, 'OfficialCloudMobilePlanRolloverNotice.tsx'),
      'utf8'
    )
    expect(noticeSrc).toContain('mobileTypography.')
    expect(noticeSrc).toContain('sharedTokens.')
    expect(noticeSrc).not.toMatch(/#[0-9a-fA-F]{3,8}/)
    expect(noticeSrc).not.toContain('fontFamily')

    const faqSrc = readFileSync(join(screenDir, 'OfficialCloudMobilePlansFaqModal.tsx'), 'utf8')
    expect(faqSrc).toContain('剩余会员额度/时长不会作废')
  })
})
