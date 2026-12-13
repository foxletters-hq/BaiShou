import React from 'react'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  BAISHOU_CLOUD_FALLBACK_PLANS,
  type BaiShouCloudAccountOverviewDto,
  type BaiShouCloudSessionStateDto
} from '@baishou/shared'

const toastSpies = vi.hoisted(() => ({
  showSuccess: vi.fn(),
  showError: vi.fn(),
  showInfo: vi.fn()
}))

vi.mock('react-i18next', async (importOriginal) => {
  const actual = await importOriginal<typeof import('react-i18next')>()
  const dict: Record<string, string> = {
    'official_cloud.toast_overview_refreshed': '已同步最新账户与配额状态',
    'official_cloud.toast_refresh_failed': '刷新状态失败，请检查网络连接',
    'official_cloud.checkout_create_failed': '创建支付订单失败'
  }
  return {
    ...actual,
    useTranslation: () => ({
      t: (key: string, defaultValue?: string, opts?: Record<string, unknown>) => {
        const base = defaultValue ?? dict[key] ?? key
        if (!opts) return base
        return base.replace(/\{\{(\w+)\}\}/g, (_, k: string) => String(opts[k] ?? ''))
      }
    })
  }
})

vi.mock('@baishou/ui', () => ({
  useToast: () => toastSpies,
  useDialog: () => ({ confirm: vi.fn().mockResolvedValue(true) }),
  HelpTooltip: ({
    content,
    tooltipClassName: _tooltipClassName,
    ...rest
  }: {
    content?: React.ReactNode
    tooltipClassName?: string
  }) => (
    <span data-testid="help-tooltip" {...rest}>
      {content}
    </span>
  ),
  SettingsHelpIconButton: ({
    'aria-label': ariaLabel,
    onActivate
  }: {
    'aria-label'?: string
    onActivate?: () => void
  }) => (
    <button type="button" aria-label={ariaLabel} onClick={onActivate}>
      ?
    </button>
  ),
  computeDiaryLineDiff: (cur: string, target: string) => [
    ...(cur ? [{ type: 'remove' as const, text: cur }] : []),
    ...(target ? [{ type: 'add' as const, text: target }] : [])
  ],
  formatHistoryByteSize: (bytes: number) => `${bytes} B`,
  formatHistoryTimestamp: (iso: string) => iso,
  hasDiaryHistoryLocalSource: (item?: { sources?: string[]; source?: string }) =>
    Boolean(item?.sources?.includes('local') || item?.source === 'local'),
  resolveDiaryHistorySources: (item?: {
    sources?: Array<'local' | 'cloud'>
    source?: 'local' | 'cloud'
  }) => item?.sources ?? (item?.source ? [item.source] : []),
  Button: ({
    children,
    isLoading,
    disabled,
    ...rest
  }: React.ButtonHTMLAttributes<HTMLButtonElement> & { isLoading?: boolean }) => (
    <button {...rest} disabled={Boolean(disabled || isLoading)} data-loading={Boolean(isLoading)}>
      {children}
    </button>
  ),
  Input: React.forwardRef<
    HTMLInputElement,
    React.InputHTMLAttributes<HTMLInputElement> & {
      leading?: React.ReactNode
      trailing?: React.ReactNode
      fieldSize?: string
    }
  >(function MockInput({ leading, trailing, fieldSize: _fieldSize, ...rest }, ref) {
    return (
      <div>
        {leading}
        <input ref={ref} {...rest} />
        {trailing}
      </div>
    )
  }),
  Pagination: ({
    current,
    total,
    onChange
  }: {
    current: number
    total: number
    onChange: (page: number) => void
  }) => (
    <nav aria-label="pagination">
      <button type="button" disabled={current <= 1} onClick={() => onChange(current - 1)}>
        上一页
      </button>
      <span>{`${current}/${total}`}</span>
      <button type="button" disabled={current >= total} onClick={() => onChange(current + 1)}>
        下一页
      </button>
    </nav>
  ),
  Modal: ({
    isOpen,
    onClose,
    title,
    className,
    children
  }: {
    isOpen: boolean
    onClose: () => void
    title?: React.ReactNode
    className?: string
    children: React.ReactNode
  }) =>
    isOpen ? (
      <div role="dialog" data-modal-class={className ?? ''}>
        <div data-testid="modal-overlay" onClick={onClose} />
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
    options: Array<{ value: string; label: React.ReactNode }>
  }) => (
    <div>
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
  ),
  Select: ({
    value,
    onChange,
    options
  }: {
    value: string
    onChange: React.ChangeEventHandler<HTMLSelectElement>
    options: Array<{ value: string; label: string }>
  }) => (
    <select value={value} onChange={onChange}>
      {options.map((o) => (
        <option key={o.value} value={o.value}>
          {o.label}
        </option>
      ))}
    </select>
  ),
  SettingsPageChrome: ({
    title,
    children
  }: {
    title: React.ReactNode
    children: React.ReactNode
  }) => (
    <div>
      <h1>{title}</h1>
      {children}
    </div>
  ),
  Switch: ({ checked, onChange, disabled }: React.InputHTMLAttributes<HTMLInputElement>) => (
    <input type="checkbox" checked={checked} disabled={disabled} onChange={onChange} />
  ),
  Checkbox: ({ checked, onChange, disabled }: React.InputHTMLAttributes<HTMLInputElement>) => (
    <input type="checkbox" checked={checked} disabled={disabled} onChange={onChange} />
  ),
  formatSyncProgressStatus: () => ''
}))

vi.mock('@baishou/store', () => ({
  useUserProfileStore: Object.assign(vi.fn(), {
    getState: () => ({ profile: { nickname: 'DemoUser', avatarPath: null }, loadProfile: vi.fn() })
  }),
  useSyncStore: Object.assign(
    (selector: (s: Record<string, unknown>) => unknown) =>
      selector({
        isSyncing: false,
        isPlanning: false,
        syncProgress: null,
        lastResult: null
      }),
    { getState: () => ({}) }
  ),
  useSettingsStore: (selector: (s: Record<string, unknown>) => unknown) =>
    selector({ compressImagesOnInsert: true, updateGeneral: vi.fn() })
}))

import { OfficialCloudPlansSection } from '../official-cloud/OfficialCloudPlansSection'
import { OfficialCloudSyncPage } from '../official-cloud/OfficialCloudSyncPage'
import { OfficialCloudVersionsModal } from '../official-cloud/OfficialCloudVersionsModal'
import { resetDesktopCloudOrderPollerForTesting } from '../official-cloud/desktop-official-cloud-order-poller'

const MOCK_SESSION: BaiShouCloudSessionStateDto = {
  apiBaseUrl: 'https://sync.foxletters.com',
  loggedIn: true,
  unlocked: true,
  deviceId: 'desktop-win',
  user: {
    id: 'user-1',
    email: 'demo@example.com',
    nickname: 'DemoUser',
    avatarUrl: null,
    hasE2eeMasterKey: true,
    createdAt: '2026-01-01T00:00:00.000Z'
  },
  subscriptionStatus: 'active',
  userExplicitlyDisabledSync: false,
  lastSyncedAt: '2026-11-13T00:00:00.000Z'
}

const MOCK_OVERVIEW: BaiShouCloudAccountOverviewDto = {
  user: {
    id: 'user-1',
    email: 'demo@example.com',
    nickname: 'DemoUser',
    avatarUrl: null,
    hasE2eeMasterKey: true,
    createdAt: '2026-01-01T00:00:00.000Z'
  },
  activeDeviceCount: 1,
  subscription: {
    planId: 'sakura_monthly',
    status: 'active',
    storageQuotaBytes: 100 * 1024 * 1024,
    storageUsedBytes: 12.5 * 1024 * 1024,
    historyQuotaBytes: 100 * 1024 * 1024,
    historyUsedBytes: 16 * 1024 * 1024,
    historyRetentionDays: 30,
    monthlyDownloadQuotaBytes: 1 * 1024 * 1024 * 1024,
    monthlyDownloadUsedBytes: 64 * 1024 * 1024,
    maxDevices: 2,
    maxSingleFileSizeBytes: 50 * 1024 * 1024,
    headRevision: 12,
    currentPeriodEnd: new Date(Date.now() + 30 * 86_400_000).toISOString(),
    readonlyPeriodEnd: null,
    frozenPeriodEnd: null
  }
}

describe('Official Cloud Plans modal, risk-control checkout guard & manual refresh toast', () => {
  const createOrderMock = vi.fn()
  const getOverviewMock = vi.fn()

  beforeEach(() => {
    resetDesktopCloudOrderPollerForTesting()
    toastSpies.showSuccess.mockReset()
    toastSpies.showError.mockReset()
    toastSpies.showInfo.mockReset()
    createOrderMock.mockReset()
    getOverviewMock.mockReset().mockResolvedValue(MOCK_OVERVIEW)

    Object.defineProperty(window, 'api', {
      configurable: true,
      writable: true,
      value: {
        baishouCloud: {
          getSessionState: vi.fn().mockResolvedValue(MOCK_SESSION),
          getAccountOverview: getOverviewMock,
          getKeyEnvelopeStatus: vi.fn().mockResolvedValue({
            hasRemoteEnvelope: true,
            unlocked: true
          }),
          getPlans: vi.fn().mockResolvedValue(BAISHOU_CLOUD_FALLBACK_PLANS),
          createOrder: createOrderMock,
          getOrderStatus: vi.fn().mockResolvedValue({ status: 'pending' }),
          listOrders: vi.fn().mockResolvedValue([]),
          onAuthRevoked: vi.fn(() => () => {})
        },
        incrementalSync: {
          getConfig: vi.fn().mockResolvedValue({
            enabled: true,
            target: 'baishou-cloud',
            cloudApiBaseUrl: 'https://sync.foxletters.com'
          }),
          updateConfig: vi.fn().mockResolvedValue(undefined)
        },
        shell: { openExternal: vi.fn() }
      }
    })
  })

  it('removes bottom-right close button from pricing modal, keeps top-right X & Escape close, and does not keep an empty QR modal open on 403 risk-control block', async () => {
    createOrderMock.mockRejectedValue(
      new Error(
        "Error invoking remote method 'baishouCloud:createOrder': BaiShouCloudApiError: 本月退款次数已达风控上限，当月暂停创建新订单"
      )
    )
    const onClosePlans = vi.fn()

    render(
      <OfficialCloudPlansSection
        isOpen
        onClose={onClosePlans}
        plans={BAISHOU_CLOUD_FALLBACK_PLANS}
        overview={MOCK_OVERVIEW}
        isKeyUnlocked
        onSubscriptionUpdated={vi.fn()}
      />
    )

    const dialog = screen.getByRole('dialog')
    expect(dialog.getAttribute('data-modal-class')).toContain('modalShell')
    expect(screen.getByText('订阅方案与兑换码核销')).toBeTruthy()
    expect(screen.queryByText('四季订阅方案与兑换码核销')).toBeNull()
    expect(screen.queryByText(/廉价/)).toBeNull()

    // Top-right icon button has aria-label="关闭", and there must be NO text button "关闭" in any footer
    const closeButtons = screen.getAllByRole('button', { name: '关闭' })
    expect(closeButtons).toHaveLength(1)
    expect(closeButtons[0]?.textContent ?? '').toBe('')

    // Standalone FAQ modal opens via bottom trigger and closes cleanly via "我知道了"
    const faqBtn = screen.getByRole('button', { name: '定价理念与计费问答' })
    fireEvent.click(faqBtn)
    expect(screen.getByText('我们的定价理念与普通网盘有何不同？')).toBeTruthy()
    expect(
      screen.getByText(/单次购买，到期不自动扣费.*进入自动清理队列，最晚于 7 天内清理完毕/)
    ).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: '我知道了' }))
    expect(screen.queryByText('我们的定价理念与普通网盘有何不同？')).toBeNull()

    // Clicking upgrade on 夏风 triggers createOrder -> rejected with 403 risk control
    const upgradeButtons = screen.getAllByRole('button', { name: '升级方案' })
    fireEvent.click(upgradeButtons[0]!)

    await waitFor(() => {
      expect(toastSpies.showError).toHaveBeenCalledWith(
        '本月退款次数已达风控上限，当月暂停创建新订单'
      )
    })

    // Empty QR checkout modal must close automatically instead of lingering blank on screen
    await waitFor(() => {
      expect(screen.queryByText('扫码升级订阅方案')).toBeNull()
    })

    // Escape closes pricing modal
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(onClosePlans).toHaveBeenCalledTimes(1)
  })

  it('auto-refreshes silently on mount without a redundant header refresh button, and exposes retry refresh only on overview error', async () => {
    getOverviewMock.mockRejectedValueOnce(new Error('Network request failed'))
    render(<OfficialCloudSyncPage />)

    const retryRefreshBtn = (await screen.findByRole('button', {
      name: /刷新状态/
    })) as HTMLButtonElement
    await waitFor(() => {
      expect(getOverviewMock).toHaveBeenCalledTimes(1)
      expect(retryRefreshBtn.disabled).toBe(false)
    })
    expect(toastSpies.showSuccess).not.toHaveBeenCalled()

    fireEvent.click(retryRefreshBtn)

    await waitFor(() => {
      expect(getOverviewMock).toHaveBeenCalledTimes(2)
      expect(toastSpies.showSuccess).toHaveBeenCalledWith('已同步最新账户与配额状态')
    })
    // 概览拉取成功后不再显示多余的头部刷新按钮
    await waitFor(() => {
      expect(screen.queryByRole('button', { name: /刷新状态/ })).toBeNull()
    })
  })

  it('enters logged-in console immediately without blocking on hanging network requests', async () => {
    getOverviewMock.mockImplementation(() => new Promise(() => {}))
    ;(window.api.baishouCloud.getKeyEnvelopeStatus as ReturnType<typeof vi.fn>).mockImplementation(
      () => new Promise(() => {})
    )
    ;(window.api.baishouCloud.getPlans as ReturnType<typeof vi.fn>).mockImplementation(
      () => new Promise(() => {})
    )

    render(<OfficialCloudSyncPage />)

    expect(await screen.findByText('DemoUser')).toBeTruthy()
    expect(screen.queryByText(/正在读取官方云同步状态/)).toBeNull()
    expect(screen.getByText('demo@example.com')).toBeTruthy()
  })

  it('enters login page immediately when logged out without firing background overview checks', async () => {
    ;(window.api.baishouCloud.getSessionState as ReturnType<typeof vi.fn>).mockResolvedValue({
      ...MOCK_SESSION,
      loggedIn: false,
      unlocked: false,
      user: null,
      subscriptionStatus: null
    })

    render(<OfficialCloudSyncPage />)

    expect(await screen.findByRole('button', { name: '登录' })).toBeTruthy()
    expect(screen.queryByText(/正在读取官方云同步状态/)).toBeNull()
    expect(getOverviewMock).not.toHaveBeenCalled()
  })

  it('localizes SUBSCRIPTION_REQUIRED and DOWNLOAD_TRAFFIC_EXCEEDED cleanly inside OfficialCloudVersionsModal without exposing raw URLs', async () => {
    const listCloudDiaryCandidates = vi
      .fn()
      .mockRejectedValueOnce(
        new Error(
          '[BaiShouCloud] GET /v1/sync/files?limit=200 failed (403 SUBSCRIPTION_REQUIRED): 尚未开通白守云同步会员或数据已过期清理'
        )
      )
      .mockResolvedValueOnce(['personal/Journals/2026/11/2026-11-16.md'])

    const listCloudFileVersions = vi.fn().mockResolvedValue([
      {
        versionId: 'ver-1',
        revision: 3,
        sizeBytes: 512,
        contentSha256: 'abc',
        encryptionIvHex: '1122',
        clientContentHash: null,
        clientMtimeMs: null,
        modifiedByDevice: 'desktop-win',
        isLatestGuaranteed: true,
        expiresAt: null,
        createdAt: '2026-11-16T10:00:00.000Z'
      }
    ])

    const restoreCloudFileVersion = vi
      .fn()
      .mockRejectedValue(
        new Error(
          '[BaiShouCloud] POST /v1/sync/versions/download-url failed (403 DOWNLOAD_TRAFFIC_EXCEEDED): 下载流量已达本月上限'
        )
      )

    Object.assign(window.api.baishouCloud, {
      listCloudDiaryCandidates,
      listCloudFileVersions,
      restoreCloudFileVersion
    })

    const { rerender } = render(<OfficialCloudVersionsModal isOpen onClose={vi.fn()} />)

    await waitFor(() => {
      expect(toastSpies.showError).toHaveBeenCalledWith(
        expect.stringContaining('尚未开通有效云同步订阅')
      )
    })
    const alert = screen.getByRole('alert')
    expect(alert.textContent).toContain('尚未开通有效云同步订阅')
    expect(alert.textContent).not.toContain('[BaiShouCloud]')
    expect(screen.queryByText('暂未检索到可回退的日记历史记录')).toBeNull()

    rerender(<OfficialCloudVersionsModal isOpen={false} onClose={vi.fn()} />)
    toastSpies.showError.mockReset()
    rerender(<OfficialCloudVersionsModal isOpen onClose={vi.fn()} />)

    const dayBtn = await screen.findByRole('button', { name: '2026-11-16' })
    fireEvent.click(dayBtn)

    const restoreBtn = await screen.findByRole('button', { name: /恢复此版本/ })
    fireEvent.click(restoreBtn)

    await waitFor(() => {
      expect(toastSpies.showError).toHaveBeenCalledWith(expect.stringContaining('下行流量已用尽'))
      expect(toastSpies.showError).toHaveBeenCalledWith(expect.stringContaining('30 天有效'))
    })
  })
})
