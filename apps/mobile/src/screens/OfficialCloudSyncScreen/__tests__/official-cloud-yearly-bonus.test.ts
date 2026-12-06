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
  Check: 'Check',
  PackagePlus: 'PackagePlus'
}))

vi.mock('@baishou/ui/native', () => ({
  launchAvatarImageLibraryAsync: vi.fn(),
  requestAvatarLibraryPermission: vi.fn(),
  Button: ({ children, ...props }: { children?: React.ReactNode }) =>
    React.createElement('Button', props, children)
}))

import { BAISHOU_CLOUD_FALLBACK_PLANS, type BaiShouCloudPlanSpecDto } from '@baishou/shared'
import {
  OfficialCloudMobilePlansCard,
  resolveYearlySavePercent
} from '../OfficialCloudMobilePlansCard'
import { officialCloudPlansStyles } from '../official-cloud-plans.styles'
import type { BillingCycleTab } from '../official-cloud-quota-help.util'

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

function renderCardForCycle(cycle: BillingCycleTab) {
  const seasonalPlans = BAISHOU_CLOUD_FALLBACK_PLANS.filter(
    (p) => p.tier !== 'addon' && p.billingCycle === cycle
  )
  const addonPlan = BAISHOU_CLOUD_FALLBACK_PLANS.find((p) => p.tier === 'addon') ?? null
  const tree = React.createElement(OfficialCloudMobilePlansCard, {
    cycle,
    seasonalPlans,
    addonPlan,
    sub: {
      planId: 'breeze_monthly',
      status: 'active',
      storageQuotaBytes: 2 * 1024 ** 3,
      storageUsedBytes: 1024,
      historyQuotaBytes: 2 * 1024 ** 3,
      historyUsedBytes: 0,
      historyRetentionDays: 30,
      monthlyDownloadQuotaBytes: 5 * 1024 ** 3,
      monthlyDownloadUsedBytes: 0,
      maxDevices: 4,
      maxSingleFileSizeBytes: 100 * 1024 ** 2,
      headRevision: 1,
      currentPeriodEnd: '2026-12-31T00:00:00.000Z',
      readonlyPeriodEnd: null,
      frozenPeriodEnd: null
    },
    activeTier: 'breeze',
    isSubActive: true,
    canPurchaseAddon: true,
    colors: MOCK_COLORS,
    onSelectPlan: vi.fn()
  })
  return inspectElement(tree)
}

describe('OfficialCloudMobilePlansCard yearly save percentage badge', () => {
  it('computes floored yearly save percentage accurately and returns 0 for monthly, quarterly, and addon plans', () => {
    for (const plan of BAISHOU_CLOUD_FALLBACK_PLANS) {
      if (plan.tier === 'addon' || plan.billingCycle !== 'yearly') {
        expect(resolveYearlySavePercent(plan, BAISHOU_CLOUD_FALLBACK_PLANS)).toBe(0)
      } else {
        // (12 - 10) / 12 = 16.666...% -> Math.floor = 16
        expect(resolveYearlySavePercent(plan, BAISHOU_CLOUD_FALLBACK_PLANS)).toBe(16)
      }
    }

    // 自适应改价：例如 9 个月特惠价 (12 - 9) / 12 = 25%
    expect(
      resolveYearlySavePercent({
        tier: 'sakura',
        billingCycle: 'yearly',
        monthlyAnchorCents: 1000,
        priceCents: 9000
      })
    ).toBe(25)

    // IEEE 754 边界：29% 不因 0.29 * 100 浮点误差掉到 28%
    expect(
      resolveYearlySavePercent({
        tier: 'breeze',
        billingCycle: 'yearly',
        monthlyAnchorCents: 1000,
        priceCents: 12000 * 0.71
      })
    ).toBe(29)

    // 无折扣或高于 12 个月原价时返回 0
    expect(
      resolveYearlySavePercent({
        tier: 'amber',
        billingCycle: 'yearly',
        monthlyAnchorCents: 1000,
        priceCents: 12000
      })
    ).toBe(0)

    // 缺少 monthlyAnchorCents 时优先从同 tier 月付方案推导，仍缺失则默认兜底 16
    const customMonthly = {
      tier: 'serene' as const,
      billingCycle: 'monthly' as const,
      priceCents: 2000
    }
    expect(
      resolveYearlySavePercent(
        {
          tier: 'serene',
          billingCycle: 'yearly',
          monthlyAnchorCents: 0,
          priceCents: 18000
        },
        [customMonthly]
      )
    ).toBe(25)
    expect(
      resolveYearlySavePercent({
        tier: 'serene',
        billingCycle: 'yearly',
        monthlyAnchorCents: undefined,
        priceCents: 58000
      })
    ).toBe(16)
  })

  it('hides yearly save badge in monthly and quarterly tabs, and renders 节省 16% right after all 4 seasonal titles in yearly tab without tagging addon', () => {
    const monthlyTree = renderCardForCycle('monthly')
    const monthlyAllText = monthlyTree.flatMap((n) => n.texts).join(' | ')
    expect(monthlyAllText).not.toContain('节省')
    expect(monthlyAllText).toContain('当前使用中')

    const quarterlyTree = renderCardForCycle('quarterly')
    const quarterlyAllText = quarterlyTree.flatMap((n) => n.texts).join(' | ')
    expect(quarterlyAllText).not.toContain('节省')

    const yearlyTree = renderCardForCycle('yearly')
    const titleWraps = findNodesWhere(yearlyTree, (node) =>
      Array.isArray(node.props.style)
        ? node.props.style.includes(officialCloudPlansStyles.planTitleWrap)
        : node.props.style === officialCloudPlansStyles.planTitleWrap
    )
    expect(titleWraps).toHaveLength(4)

    const expectedTierNames = [
      '🌸 春樱 · Sakura',
      '🎐 夏风 · Breeze',
      '🍂 秋晓 · Amber',
      '⛄ 冬晴 · Serene'
    ]
    titleWraps.forEach((wrap, index) => {
      expect(wrap.texts[0]).toBe(expectedTierNames[index])
      expect(wrap.texts[1]).toBe('节省 16%')
    })

    // 夏风同时处于当前使用中，两个胶囊徽章并存且配色语义区分
    expect(titleWraps[1]!.texts).toEqual(['🎐 夏风 · Breeze', '节省 16%', '当前使用中'])

    const bonusPills = findNodesWhere(
      yearlyTree,
      (node) =>
        Array.isArray(node.props.style) &&
        node.props.style.includes(officialCloudPlansStyles.yearlyBonusPill)
    )
    expect(bonusPills).toHaveLength(4)
    for (const pill of bonusPills) {
      const styleArr = pill.props.style as Array<Record<string, unknown>>
      expect(styleArr[1]).toEqual({
        backgroundColor: MOCK_COLORS.primaryLight,
        borderColor: MOCK_COLORS.primary
      })
    }

    // 流量加油包标题栏绝不误显示年付节省徽章
    const addonWraps = findNodesWhere(
      yearlyTree,
      (node) => node.props.style === officialCloudPlansStyles.addonTitleWrap
    )
    expect(addonWraps).toHaveLength(1)
    expect(addonWraps[0]!.texts.join(' ')).toContain('下载流量加油包 · 10GB')
    expect(addonWraps[0]!.texts.join(' ')).not.toContain('节省')

    // 即使异常将 addon 混入 seasonalPlans，savePercent 仍为 0 不渲染徽章
    const addonAsItem = BAISHOU_CLOUD_FALLBACK_PLANS.find(
      (p) => p.tier === 'addon'
    ) as BaiShouCloudPlanSpecDto
    const mixedTree = inspectElement(
      React.createElement(OfficialCloudMobilePlansCard, {
        cycle: 'yearly',
        seasonalPlans: [addonAsItem],
        addonPlan: null,
        sub: null,
        activeTier: null,
        isSubActive: false,
        canPurchaseAddon: false,
        colors: MOCK_COLORS,
        onSelectPlan: vi.fn()
      })
    )
    expect(mixedTree.flatMap((n) => n.texts).join(' ')).not.toContain('节省')
  })

  it('uses semantic typography and spacing tokens in official-cloud-plans.styles.ts without hardcoded colors', () => {
    const styleSrc = readFileSync(join(screenDir, 'official-cloud-plans.styles.ts'), 'utf8')
    expect(styleSrc).toContain('yearlyBonusPill')
    expect(styleSrc).toContain('mobileTypography.caption.fontSize')
    expect(styleSrc).not.toMatch(/#[0-9a-fA-F]{3,8}/)
  })
})
