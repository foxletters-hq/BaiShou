import React from 'react'
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { BAISHOU_CLOUD_FALLBACK_PLANS, type BaiShouCloudAccountOverviewDto } from '@baishou/shared'

vi.mock('react-i18next', async (importOriginal) => {
  const actual = await importOriginal<typeof import('react-i18next')>()
  return {
    ...actual,
    useTranslation: () => ({
      t: (
        key: string,
        defaultValue?: string | Record<string, unknown>,
        opts?: Record<string, unknown>
      ) => {
        const base = typeof defaultValue === 'string' ? defaultValue : key
        const params =
          typeof defaultValue === 'object' && defaultValue !== null ? defaultValue : opts
        if (!params) return base
        return base.replace(/\{\{(\w+)\}\}/g, (_, k: string) => String(params[k] ?? ''))
      }
    })
  }
})

vi.mock('@baishou/ui', () => ({
  HelpTooltip: ({
    content,
    tooltipClassName: _tooltipClassName,
    ...rest
  }: React.HTMLAttributes<HTMLSpanElement> & {
    content?: React.ReactNode
    tooltipClassName?: string
  }) => (
    <span data-testid="quota-help-tooltip" {...rest}>
      {content}
    </span>
  )
}))

import { OfficialCloudQuotaCard } from '../official-cloud/OfficialCloudQuotaCard'

function buildOverview(
  subOverrides: Partial<NonNullable<BaiShouCloudAccountOverviewDto['subscription']>>
): BaiShouCloudAccountOverviewDto {
  const sakuraPlan = BAISHOU_CLOUD_FALLBACK_PLANS.find((p) => p.planId === 'sakura_monthly')!
  return {
    user: {
      id: 'user-demo',
      email: 'user@example.com',
      nickname: 'Alice',
      avatarUrl: null,
      hasE2eeMasterKey: true,
      createdAt: '2026-01-01T00:00:00.000Z'
    },
    activeDeviceCount: 1,
    subscription: {
      planId: sakuraPlan.planId,
      status: 'active',
      storageQuotaBytes: sakuraPlan.storageQuotaBytes,
      storageUsedBytes: 128 * 1024 * 1024,
      historyQuotaBytes: 1024 * 1024 * 1024,
      historyUsedBytes: 16 * 1024 * 1024,
      historyRetentionDays: 30,
      monthlyDownloadQuotaBytes: sakuraPlan.monthlyDownloadQuotaBytes,
      monthlyDownloadUsedBytes: 512 * 1024 * 1024,
      maxDevices: sakuraPlan.maxDevices,
      maxSingleFileSizeBytes: 50 * 1024 * 1024,
      headRevision: 5,
      currentPeriodEnd: '2026-12-31T00:00:00.000Z',
      readonlyPeriodEnd: null,
      frozenPeriodEnd: null,
      ...subOverrides
    }
  }
}

describe('OfficialCloudQuotaCard clean download header & "?" HelpTooltip breakdown', () => {
  afterEach(() => {
    cleanup()
  })

  it('removes inline addon suffix/row and renders structured independent addon + reset date inside HelpTooltip', () => {
    const overview = buildOverview({
      downloadQuotaResetAt: '2026-12-01T00:00:00.000Z',
      addonDownloadQuotaBytes: 10 * 1024 * 1024 * 1024,
      addonDownloadUsedBytes: 2 * 1024 * 1024 * 1024,
      addonDownloadRemainingBytes: 8 * 1024 * 1024 * 1024,
      addonDownloadExpiresAt: '2026-12-20T00:00:00.000Z'
    })

    render(<OfficialCloudQuotaCard overview={overview} plans={BAISHOU_CLOUD_FALLBACK_PLANS} />)

    expect(screen.getByText('当月下载流量')).toBeTruthy()
    expect(screen.queryByText(/（含加油包/)).toBeNull()
    expect(screen.queryByText(/独立加油包 · 已用/)).toBeNull()

    const tooltip = screen.getByTestId('quota-help-tooltip')
    expect(tooltip.textContent).toContain('下载流量构成说明')
    expect(tooltip.textContent).toContain('当月套餐流量：已用')
    expect(tooltip.textContent).toContain('月度重置时间：')
    expect(tooltip.textContent).toContain('独立流量加油包：已用 2 GB / 10 GB（剩余 8 GB')
    expect(tooltip.textContent).toContain('优先扣减当月套餐流量')
  })

  it('renders legacy stacked addon and no-addon states accurately inside HelpTooltip', () => {
    const sakuraPlan = BAISHOU_CLOUD_FALLBACK_PLANS.find((p) => p.planId === 'sakura_monthly')!
    const legacyOverview = buildOverview({
      monthlyDownloadQuotaBytes: sakuraPlan.monthlyDownloadQuotaBytes + 10 * 1024 * 1024 * 1024
    })

    const { rerender } = render(
      <OfficialCloudQuotaCard overview={legacyOverview} plans={BAISHOU_CLOUD_FALLBACK_PLANS} />
    )
    expect(screen.queryByText(/（含加油包/)).toBeNull()
    const legacyTooltipText = screen.getByTestId('quota-help-tooltip').textContent ?? ''
    expect(legacyTooltipText).toContain('当月套餐流量：已用 512 MB / 1 GB')
    expect(legacyTooltipText).toContain('叠加流量加油包：含额外 10 GB 加油包额度')

    rerender(
      <OfficialCloudQuotaCard overview={buildOverview({})} plans={BAISHOU_CLOUD_FALLBACK_PLANS} />
    )
    expect(screen.getByTestId('quota-help-tooltip').textContent).toContain(
      '流量加油包：当前未叠加加油包（可在订阅方案页按需加购）'
    )
  })
})
