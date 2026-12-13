import React from 'react'
import * as fs from 'node:fs'
import * as path from 'node:path'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  BAISHOU_CLOUD_FALLBACK_PLANS,
  type BaiShouCloudAccountOverviewDto,
  type BaiShouCloudSessionStateDto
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

vi.mock('../../../hooks/useOrchestratedSync', () => ({
  useOrchestratedSync: () => ({
    isSyncing: false,
    isPlanning: false,
    syncResult: null,
    progress: null,
    progressPercent: null,
    startSync: vi.fn(),
    runBackgroundOfficialCloudSync: vi.fn()
  })
}))

vi.mock('@baishou/ui', () => ({
  useToast: () => ({
    showSuccess: vi.fn(),
    showError: vi.fn(),
    showInfo: vi.fn()
  }),
  useDialog: () => ({
    confirm: vi.fn().mockResolvedValue(true),
    alert: vi.fn().mockResolvedValue(undefined)
  }),
  HelpTooltip: ({ content }: { content?: React.ReactNode }) => <span>{content}</span>,
  formatSyncProgressStatus: () => '',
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
  Switch: ({
    checked,
    onChange
  }: {
    checked?: boolean
    onChange?: (e: React.ChangeEvent<HTMLInputElement>) => void
  }) => (
    <button
      type="button"
      role="switch"
      aria-checked={Boolean(checked)}
      onClick={() =>
        onChange?.({
          target: { checked: !checked }
        } as React.ChangeEvent<HTMLInputElement>)
      }
    />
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
    zIndex?: number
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

import { OfficialCloudPlansSection } from './OfficialCloudPlansSection'
import { OfficialCloudSyncControlSection } from './OfficialCloudSyncControlSection'

const LOCALES_ROOT = path.resolve(
  __dirname,
  '../../../../../../../../packages/shared/src/i18n/locales'
)

function buildMockOverview(): BaiShouCloudAccountOverviewDto {
  return {
    user: {
      id: 'u_demo_1',
      email: 'user@example.com',
      nickname: 'Alice',
      avatarUrl: null,
      hasE2eeMasterKey: true,
      createdAt: '2026-01-01T00:00:00.000Z'
    },
    subscription: {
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
    activeDeviceCount: 1
  }
}

function buildMockSession(): BaiShouCloudSessionStateDto {
  return {
    apiBaseUrl: 'https://sync.example.com',
    loggedIn: true,
    unlocked: true,
    deviceId: 'dev_demo_1',
    user: buildMockOverview().user,
    subscriptionStatus: 'active'
  }
}

describe('Official Cloud Desktop UX Redesign (Plans & Main Settings)', () => {
  beforeEach(() => {
    Object.defineProperty(window, 'api', {
      configurable: true,
      writable: true,
      value: {
        baishouCloud: {
          getAccountOverview: vi.fn().mockResolvedValue(buildMockOverview()),
          listOrders: vi.fn().mockResolvedValue({ orders: [] }),
          listDevices: vi.fn().mockResolvedValue({ devices: [] }),
          listDiaryVersionIndex: vi.fn().mockResolvedValue({ items: [] }),
          setUserExplicitlyDisabledSync: vi.fn().mockResolvedValue(undefined),
          redeemCode: vi.fn()
        },
        incrementalSync: {
          getConfig: vi.fn().mockResolvedValue({
            target: 'baishou-cloud',
            enabled: true,
            cloudApiBaseUrl: 'https://sync.example.com',
            cloudReady: true
          }),
          updateConfig: vi.fn().mockResolvedValue(undefined),
          testConnection: vi.fn().mockResolvedValue({ ok: true })
        }
      }
    })
  })

  it('Task A: removes cheap wording across all 4 locales, drops top intro banner, embeds benefits inside every plan card, and opens standalone FAQ modal from bottom', () => {
    for (const locale of ['zh', 'zh-TW', 'en', 'ja']) {
      for (const file of ['official-cloud.json', 'official-cloud-extra.json']) {
        const text = fs.readFileSync(path.join(LOCALES_ROOT, locale, file), 'utf8')
        expect(text, `${locale}/${file} must not contain cheap wording`).not.toMatch(
          /廉价|廉價|cheap|安価/i
        )
      }
    }

    render(
      <OfficialCloudPlansSection
        isOpen
        plans={BAISHOU_CLOUD_FALLBACK_PLANS}
        overview={buildMockOverview()}
        onSubscriptionUpdated={vi.fn()}
      />
    )

    // 顶部不再有旧导语或廉价字样
    expect(screen.queryByText(/所有方案均包含/)).toBeNull()
    expect(screen.queryByText(/廉价/)).toBeNull()

    // 核心能力下沉到 4 张套餐卡内部
    expect(screen.getAllByText('端到端加密自动同步 · 上传不限流量')).toHaveLength(4)
    expect(screen.getAllByText('30 天历史版本回退 · 独立历史空间')).toHaveLength(4)

    // 底部问答入口位于兑换码区域之后，点击弹出独立问答弹窗
    const redeemBtn = screen.getByRole('button', { name: '立即核销' })
    const faqTrigger = screen.getByRole('button', { name: '定价理念与计费问答' })
    expect(
      Boolean(redeemBtn.compareDocumentPosition(faqTrigger) & Node.DOCUMENT_POSITION_FOLLOWING)
    ).toBe(true)

    expect(screen.queryByText('我们的定价理念与普通网盘有何不同？')).toBeNull()
    fireEvent.click(faqTrigger)
    expect(screen.getByText('我们的定价理念与普通网盘有何不同？')).toBeTruthy()
    expect(screen.getByText('计费方式、升级折算与到期 30 天宽限期如何计算？')).toBeTruthy()
    expect(screen.getByText('历史版本空间与下载流量如何计算？')).toBeTruthy()
    expect(screen.getByText('几 GB 空间够用吗？大体积原档如何处理？')).toBeTruthy()
  })

  it('Task B: puts Test Connection left of Sync Now, collapses 4 capabilities & E2EE copy into ? modals, and renders equal-width E2EE buttons on one row', async () => {
    render(
      <OfficialCloudSyncControlSection
        session={buildMockSession()}
        subscriptionStatus="active"
        keyStatus={{
          hasRemoteEnvelope: true,
          unlocked: true,
          keyVersion: 1,
          kdfAlgorithm: 'pbkdf2-sha256',
          updatedAt: '2026-01-01T00:00:00.000Z'
        }}
        isKeyUnlocked
        onCurrentDeviceRevoked={vi.fn()}
        onAfterSyncCompleted={vi.fn()}
      />
    )

    // 操作按钮顺序：测试连接在左，立即同步在右
    const testBtn = screen.getByRole('button', { name: '测试连接' })
    const syncBtn = screen.getByRole('button', { name: '立即同步' })
    await waitFor(() => {
      expect(syncBtn.hasAttribute('disabled')).toBe(false)
    })
    expect(
      Boolean(testBtn.compareDocumentPosition(syncBtn) & Node.DOCUMENT_POSITION_FOLLOWING)
    ).toBe(true)

    // 端到端加密双按钮在同一容器内并排等宽，顺序为「查看应急恢复码」在左、「修改加密密码」在右
    const recoveryBtn = screen.getByRole('button', { name: '查看应急恢复码' })
    const changePwdBtn = screen.getByRole('button', { name: '修改加密密码' })
    expect(recoveryBtn.parentElement).toBe(changePwdBtn.parentElement)
    expect(
      Boolean(recoveryBtn.compareDocumentPosition(changePwdBtn) & Node.DOCUMENT_POSITION_FOLLOWING)
    ).toBe(true)

    // 主界面不直接平铺 4 个核心功能说明长文与 E2EE 长文，点 ? 后在独立弹窗展示
    expect(screen.queryByText('本机先加密再上传，零知识守护')).toBeNull()
    expect(screen.queryByText('无感自动云同步')).toBeNull()

    fireEvent.click(screen.getByRole('button', { name: '查看端到端加密保护说明' }))
    expect(screen.getByText('什么是端到端加密保护？')).toBeTruthy()
    expect(screen.getByText('本机先加密再上传，零知识守护')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: '我知道了' }))

    fireEvent.click(screen.getByRole('button', { name: '查看官方云核心守护能力说明' }))
    expect(screen.getByText('官方云核心守护能力')).toBeTruthy()
    expect(screen.getByText('无感自动云同步')).toBeTruthy()
    expect(screen.getByText('上传前端到端加密')).toBeTruthy()
    expect(screen.getByText('多端互通与设备管理')).toBeTruthy()
  })
})
