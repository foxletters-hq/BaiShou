import React from 'react'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { fireEvent, render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  BAISHOU_CLOUD_FALLBACK_PLANS,
  type BaiShouCloudAccountOverviewDto,
  type BaiShouCloudPlanSpecDto
} from '@baishou/shared'

vi.mock('react-i18next', async (importOriginal) => {
  const actual = await importOriginal<typeof import('react-i18next')>()
  return {
    ...actual,
    useTranslation: () => ({
      t: (key: string, defaultValue?: string, opts?: Record<string, unknown>) => {
        const base = defaultValue ?? key
        if (!opts) return base
        return base.replace(/\{\{\s*(\w+)\s*\}\}/g, (_, k: string) => String(opts[k] ?? ''))
      }
    })
  }
})

vi.mock('@baishou/ui', () => ({
  useToast: () => ({
    showSuccess: vi.fn(),
    showError: vi.fn(),
    showInfo: vi.fn()
  }),
  HelpTooltip: ({ content }: { content?: React.ReactNode }) => (
    <span data-testid="help-tooltip">{content}</span>
  ),
  Button: ({
    children,
    isLoading,
    disabled,
    ...rest
  }: React.ButtonHTMLAttributes<HTMLButtonElement> & { isLoading?: boolean }) => (
    <button {...rest} disabled={Boolean(disabled || isLoading)}>
      {children}
    </button>
  ),
  Input: React.forwardRef<
    HTMLInputElement,
    React.InputHTMLAttributes<HTMLInputElement> & { fieldSize?: string }
  >(function MockInput({ fieldSize: _fieldSize, ...rest }, ref) {
    return <input ref={ref} {...rest} />
  }),
  Modal: ({
    isOpen,
    title,
    children
  }: {
    isOpen: boolean
    onClose: () => void
    title?: React.ReactNode
    className?: string
    animation?: string
    children: React.ReactNode
  }) =>
    isOpen ? (
      <div role="dialog">
        <div>{title}</div>
        <div>{children}</div>
      </div>
    ) : null,
  SegmentedControl: ({
    value,
    onChange,
    options
  }: {
    value: string
    onChange: (val: string) => void
    className?: string
    options: Array<{ value: string; label: React.ReactNode }>
  }) => (
    <div role="group">
      {options.map((opt) => (
        <button
          key={opt.value}
          type="button"
          aria-pressed={value === opt.value}
          onClick={() => onChange(opt.value)}
        >
          {opt.label}
        </button>
      ))}
    </div>
  )
}))

import {
  OfficialCloudPlansSection,
  resolveYearlySavePercent
} from '../official-cloud/OfficialCloudPlansSection'

const here = dirname(fileURLToPath(import.meta.url))

function buildActiveOverview(planId = 'breeze_monthly'): BaiShouCloudAccountOverviewDto {
  return {
    user: {
      id: 'u_test_1',
      email: 'user@example.com',
      nickname: 'Alice',
      avatarUrl: null,
      hasE2eeMasterKey: true,
      createdAt: '2026-01-01T00:00:00.000Z'
    },
    subscription: {
      planId,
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
    activeDeviceCount: 1
  }
}

describe('OfficialCloudPlansSection yearly save percentage badge', () => {
  beforeEach(() => {
    Object.defineProperty(window, 'api', {
      configurable: true,
      writable: true,
      value: {
        baishouCloud: {
          getAccountOverview: vi.fn().mockResolvedValue(buildActiveOverview()),
          listOrders: vi.fn().mockResolvedValue({ orders: [] }),
          redeemCode: vi.fn()
        }
      }
    })
  })

  it('calculates floored yearly save percentage from monthlyAnchorCents or monthly SKU price', () => {
    for (const plan of BAISHOU_CLOUD_FALLBACK_PLANS) {
      if (plan.tier === 'addon' || plan.billingCycle !== 'yearly') {
        expect(resolveYearlySavePercent(plan, BAISHOU_CLOUD_FALLBACK_PLANS)).toBe(0)
      } else {
        expect(resolveYearlySavePercent(plan, BAISHOU_CLOUD_FALLBACK_PLANS)).toBe(16)
      }
    }

    // 缺少 monthlyAnchorCents 时自动匹配同 tier 月付方案计算；完全缺失时默认兜底 16
    expect(
      resolveYearlySavePercent(
        {
          tier: 'sakura',
          billingCycle: 'yearly',
          monthlyAnchorCents: 0,
          priceCents: 9000
        },
        [{ tier: 'sakura', billingCycle: 'monthly', priceCents: 1000 }]
      )
    ).toBe(25)
    expect(
      resolveYearlySavePercent({
        tier: 'sakura',
        billingCycle: 'yearly',
        monthlyAnchorCents: undefined,
        priceCents: 5200
      })
    ).toBe(16)
  })

  it('omits save badge on monthly/quarterly cycles and renders 节省 16% right after all 4 seasonal plan names on yearly tab without tagging addon', () => {
    render(
      <OfficialCloudPlansSection
        isOpen
        plans={BAISHOU_CLOUD_FALLBACK_PLANS}
        overview={buildActiveOverview('breeze_monthly')}
        onSubscriptionUpdated={vi.fn()}
      />
    )

    // 默认按月订阅不显示节省徽章
    expect(screen.queryAllByText('节省 16%')).toHaveLength(0)
    expect(screen.getByText('当前使用中')).toBeTruthy()

    // 切换到按季订阅仍不显示节省徽章
    fireEvent.click(screen.getByRole('button', { name: '按季订阅' }))
    expect(screen.queryAllByText('节省 16%')).toHaveLength(0)

    // 切换到按年特惠后，春樱、夏风、秋晓、冬晴四个方案标题后均紧跟展示「节省 16%」
    fireEvent.click(screen.getByRole('button', { name: '按年特惠' }))
    const badges = screen.getAllByText('节省 16%')
    expect(badges).toHaveLength(4)

    const expectedTierTitles = [
      '🌸 春樱 · Sakura',
      '🎐 夏风 · Breeze',
      '🍂 秋晓 · Amber',
      '⛄ 冬晴 · Serene'
    ]
    for (const titleText of expectedTierTitles) {
      const titleEl = screen.getByText(titleText)
      const titleGroup = titleEl.parentElement
      expect(titleGroup).toBeTruthy()
      expect(titleGroup?.textContent).toBe(`${titleText}节省 16%`)
    }

    // 当前订阅方案「夏风」在同一行右侧依然正常展示「当前使用中」徽章
    const breezeHeaderRow = screen.getByText('🎐 夏风 · Breeze').parentElement?.parentElement
    expect(breezeHeaderRow?.textContent).toContain('🎐 夏风 · Breeze节省 16%')
    expect(breezeHeaderRow?.textContent).toContain('当前使用中')

    // 流量加油包行不误显示节省徽章
    const addonTitleEl = screen.getByText('下载流量加油包 · 10GB')
    expect(addonTitleEl.parentElement?.textContent).not.toContain('节省')
  })

  it('adapts dynamically when backend returns updated yearly pricing and keeps OfficialCloudPlansSection <= 450 lines', () => {
    const customPlans: BaiShouCloudPlanSpecDto[] = BAISHOU_CLOUD_FALLBACK_PLANS.map((p) =>
      p.billingCycle === 'yearly' && p.tier !== 'addon'
        ? { ...p, priceCents: p.monthlyAnchorCents * 9 }
        : p
    )

    render(
      <OfficialCloudPlansSection
        isOpen
        plans={customPlans}
        overview={null}
        onSubscriptionUpdated={vi.fn()}
      />
    )

    fireEvent.click(screen.getByRole('button', { name: '按年特惠' }))
    expect(screen.getAllByText('节省 25%')).toHaveLength(4)

    const sectionSrc = readFileSync(
      join(here, '../official-cloud/OfficialCloudPlansSection.tsx'),
      'utf8'
    )
    expect(sectionSrc.split(/\r?\n/).length).toBeLessThanOrEqual(450)
  })
})
