import React from 'react'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const mockOrchestratedSync = vi.hoisted(() => ({
  isSyncing: false,
  isPlanning: false,
  syncResult: {
    duration: 1240,
    uploaded: 3,
    downloaded: 1,
    deletedLocal: 0,
    deletedRemote: 0,
    conflicts: 0,
    errors: 0
  } as {
    duration: number
    uploaded: number
    downloaded: number
    deletedLocal: number
    deletedRemote: number
    conflicts: number
    errors: number
  } | null,
  progress: null as { current: number; total: number; phase?: string } | null,
  progressPercent: null as number | null,
  startSync: vi.fn()
}))

vi.mock('react-i18next', async (importOriginal) => {
  const actual = await importOriginal<typeof import('react-i18next')>()
  return {
    ...actual,
    useTranslation: () => ({
      t: (_key: string, fallback?: string, opts?: Record<string, unknown>) => {
        const text = fallback ?? _key
        if (!opts) return text
        return text.replace(/\{\{(\w+)\}\}/g, (_, k: string) => String(opts[k] ?? ''))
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
  HelpTooltip: () => <span data-testid="help-tooltip" />,
  SyncModeComparisonHelp: () => <span data-testid="sync-mode-comparison-help" />,
  formatSyncProgressStatus: () => '',
  SettingsPageChrome: ({
    title,
    titleAccessory,
    children
  }: {
    title: React.ReactNode
    titleAccessory?: React.ReactNode
    children: React.ReactNode
  }) => (
    <div>
      <h1>
        {title}
        {titleAccessory}
      </h1>
      {children}
    </div>
  )
}))

vi.mock('../../../hooks/useOrchestratedSync', () => ({
  useOrchestratedSync: () => mockOrchestratedSync
}))

vi.mock('../components/sync/SyncConfigForm', () => ({
  SyncConfigForm: ({
    afterTestAction,
    syncStatusSlot,
    syncProgressSlot
  }: {
    afterTestAction?: React.ReactNode
    syncStatusSlot?: React.ReactNode
    syncProgressSlot?: React.ReactNode
  }) => (
    <div data-testid="mock-sync-config-form">
      {afterTestAction}
      {syncStatusSlot}
      {syncProgressSlot}
    </div>
  )
}))

import { OfficialCloudScopePanel } from '../official-cloud/OfficialCloudScopePanel'
import {
  OFFICIAL_CLOUD_SUPPORT_EMAIL,
  OfficialCloudSupportCard
} from '../official-cloud/OfficialCloudSupportCard'
import { IncrementalSyncPage } from '../IncrementalSyncPage'

describe('Round 2 Official Cloud & Self-Hosted Sync UI (#5, #13, #131)', () => {
  beforeEach(() => {
    Object.defineProperty(window, 'api', {
      configurable: true,
      writable: true,
      value: {
        incrementalSync: {
          getConfig: vi.fn().mockResolvedValue({
            enabled: true,
            target: 's3',
            endpoint: 'https://s3.example.com',
            bucket: 'test-bucket',
            region: 'us-east-1',
            accessKey: 'test-ak',
            secretKey: 'test-sk'
          })
        }
      }
    })
  })

  afterEach(() => {
    cleanup()
  })

  it('#5 renders OfficialCloudScopePanel as a single unified collapsible card with aria-expanded + drawer aria-hidden', () => {
    const { container } = render(<OfficialCloudScopePanel mode="official-cloud" />)
    const trigger = screen.getByRole('button', { name: /查看纳入云同步的数据范围/ })
    expect(trigger.getAttribute('aria-expanded')).toBe('false')

    const drawer = container.querySelector('[aria-hidden="true"]')
    expect(drawer).toBeTruthy()
    expect(screen.getByText('双向增量 · 端到端加密')).toBeTruthy()

    fireEvent.click(trigger)
    expect(trigger.getAttribute('aria-expanded')).toBe('true')
    expect(container.querySelector('[aria-hidden="false"]')).toBeTruthy()
    expect(screen.getByText('全部工作区')).toBeTruthy()
    expect(screen.getByText('工作区注册表')).toBeTruthy()
  })

  it('#13 removes the 6 gray StatCard boxes on IncrementalSyncPage and shares unified OfficialCloudScopePanel(mode="self-hosted")', async () => {
    const { container } = render(<IncrementalSyncPage />)

    expect(await screen.findByText('最近一次同步已完成（耗时 1.2 秒）')).toBeTruthy()
    expect(container.querySelector('[class*="statsGrid"]')).toBeNull()

    const scopeBtn = screen.getByRole('button', { name: /查看纳入增量同步的数据范围/ })
    expect(scopeBtn.getAttribute('aria-expanded')).toBe('false')
    expect(screen.getByText('多工作区增量双向同步')).toBeTruthy()
    expect(screen.getByText('.agents/skills/')).toBeTruthy()
  })

  it('#131 displays official contact email ansontrio1004@gmail.com in OfficialCloudSupportCard', () => {
    expect(OFFICIAL_CLOUD_SUPPORT_EMAIL).toBe('ansontrio1004@gmail.com')
    render(<OfficialCloudSupportCard />)
    expect(screen.getByText('ansontrio1004@gmail.com')).toBeTruthy()
  })

  it('hides official-cloud syncing progress and completion status on IncrementalSyncPage when self-hosted sync is inactive', async () => {
    mockOrchestratedSync.isSyncing = true
    mockOrchestratedSync.isPlanning = false
    mockOrchestratedSync.progress = { current: 2, total: 5, phase: 'uploading' }
    mockOrchestratedSync.progressPercent = 42
    ;(window.api.incrementalSync.getConfig as ReturnType<typeof vi.fn>).mockResolvedValueOnce({
      enabled: true,
      target: 'baishou-cloud'
    })

    render(<IncrementalSyncPage />)

    await new Promise((r) => setTimeout(r, 10))

    const syncBtn = screen.getByRole('button', { name: 'Sync' })
    expect(syncBtn.hasAttribute('disabled')).toBe(true)
    expect(screen.queryByText(/42%/)).toBeNull()
    expect(screen.queryByText(/最近一次同步已完成/)).toBeNull()

    // 恢复共享 mock 状态，避免污染后续用例
    mockOrchestratedSync.isSyncing = false
    mockOrchestratedSync.progress = null
    mockOrchestratedSync.progressPercent = null
  })
})
