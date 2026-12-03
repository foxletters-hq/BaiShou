import React from 'react'
import * as rtl from '@testing-library/react'
import * as routerDom from 'react-router-dom'
import type { TFunction } from 'i18next'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { S3SyncConfig } from '@baishou/shared'

vi.mock('react-i18next', async (importOriginal) => {
  const actual = await importOriginal<typeof import('react-i18next')>()
  return {
    ...actual,
    useTranslation: () => ({
      t: (_key: string, fallbackText?: string) => fallbackText ?? _key
    })
  }
})

vi.mock('@baishou/shared', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@baishou/shared')>()
  return {
    ...actual,
    isIncrementalSyncReady: () => false
  }
})

vi.mock('@baishou/store', () => ({
  useSettingsStore: <T,>(selector: (s: { showTopBarVaultSwitcher: boolean }) => T): T =>
    selector({ showTopBarVaultSwitcher: false })
}))

vi.mock('@baishou/ui', () => {
  const EmptyStub = (): null => null
  return {
    IncrementalSyncPanel: EmptyStub,
    WorkspaceScopeHelpTooltip: EmptyStub
  }
})

vi.mock('../../../hooks/useOrchestratedSync', () => ({
  useOrchestratedSync: () => ({
    status: 'idle',
    isSyncing: false,
    isPlanning: false,
    progress: null,
    progressPercent: 0,
    startSync: vi.fn(),
    runBackgroundOfficialCloudSync: vi.fn()
  })
}))

vi.mock('../../../lib/vault-runtime.util', () => {
  const noop = vi.fn()
  return { switchActiveVault: noop, persistActiveVaultName: noop }
})

vi.mock('../../../features/agent/AgentGatePendingDrawer', () => {
  const NullSlot = (): null => null
  return {
    AgentGatePendingBadgeButton: NullSlot,
    AgentGatePendingDrawer: NullSlot
  }
})

vi.mock('../OfficialCloudTitleBarPill', () => ({
  OfficialCloudTitleBarPill: () => <div data-testid="official-cloud-pill-mounted">pill</div>
}))

import {
  hasDesktopCrossAccountSyncConflict,
  resetDesktopSubscriptionGateCacheForTesting,
  verifyOfficialCloudSubscriptionForSync
} from '../../../hooks/official-cloud-sync-guard.helper'
import { TitleBar } from '../index'

const mockT = ((_key: string, fallback?: string) => fallback ?? _key) as unknown as TFunction

describe('Desktop TitleBar & sync gate cross-account conflict protection', () => {
  let sessionListeners: Array<() => void> = []

  beforeEach(() => {
    vi.clearAllMocks()
    resetDesktopSubscriptionGateCacheForTesting()
    sessionListeners = []
  })

  afterEach(() => {
    rtl.cleanup()
    Reflect.deleteProperty(window, 'api')
    resetDesktopSubscriptionGateCacheForTesting()
  })

  it('refuses to re-enable sync or mount OfficialCloudTitleBarPill when account B logs into account A directory', async () => {
    const updateConfigMock = vi.fn().mockResolvedValue(true)
    const getAccountOverviewMock = vi.fn().mockResolvedValue({
      subscription: { status: 'active' }
    })

    Reflect.set(window, 'api', {
      window: {
        onMaximizedChanged: () => () => {}
      },
      vault: {
        list: async () => [{ name: 'MainVault' }],
        getActive: async () => ({ name: 'MainVault' })
      },
      incrementalSync: {
        getConfig: vi.fn().mockResolvedValue({
          target: 'baishou-cloud',
          enabled: false,
          cloudApiBaseUrl: 'https://sync.foxletters.com',
          cloudUserId: 'usr_a'
        }),
        updateConfig: updateConfigMock
      },
      baishouCloud: {
        getSessionState: vi.fn().mockResolvedValue({
          apiBaseUrl: 'https://sync.foxletters.com',
          loggedIn: true,
          unlocked: true,
          subscriptionStatus: 'active',
          userExplicitlyDisabledSync: false,
          user: { id: 'usr_b', email: 'bob@example.com' }
        }),
        inspectWorkspaceBinding: vi.fn().mockResolvedValue({
          required: true,
          previousUserId: 'usr_a',
          nextUserId: 'usr_b'
        }),
        getAccountOverview: getAccountOverviewMock,
        onSessionUpdated: (cb: () => void) => {
          sessionListeners.push(cb)
          return () => {
            sessionListeners = sessionListeners.filter((fn) => fn !== cb)
          }
        },
        onAuthRevoked: () => () => {}
      }
    })

    rtl.render(
      <routerDom.MemoryRouter initialEntries={['/diary']}>
        <TitleBar />
      </routerDom.MemoryRouter>
    )

    await rtl.act(async () => {
      await Promise.resolve()
      await Promise.resolve()
      for (const fn of sessionListeners) fn()
      await Promise.resolve()
      await Promise.resolve()
    })

    expect(updateConfigMock).not.toHaveBeenCalled()
    expect(getAccountOverviewMock).not.toHaveBeenCalled()
    expect(rtl.screen.queryByTestId('official-cloud-pill-mounted')).toBeNull()
  })

  it('auto-enables sync with cloudUserId and mounts pill when no cross-account conflict exists', async () => {
    const updateConfigMock = vi.fn().mockResolvedValue(true)

    Reflect.set(window, 'api', {
      window: {
        onMaximizedChanged: () => () => {}
      },
      vault: {
        list: async () => [{ name: 'MainVault' }],
        getActive: async () => ({ name: 'MainVault' })
      },
      incrementalSync: {
        getConfig: vi.fn().mockResolvedValue({
          target: 'baishou-cloud',
          enabled: false,
          cloudApiBaseUrl: 'https://sync.foxletters.com',
          cloudUserId: 'usr_b'
        }),
        updateConfig: updateConfigMock
      },
      baishouCloud: {
        getSessionState: vi.fn().mockResolvedValue({
          apiBaseUrl: 'https://sync.foxletters.com',
          loggedIn: true,
          unlocked: true,
          subscriptionStatus: 'active',
          userExplicitlyDisabledSync: false,
          user: { id: 'usr_b', email: 'bob@example.com' }
        }),
        inspectWorkspaceBinding: vi.fn().mockResolvedValue(null),
        getAccountOverview: vi.fn().mockResolvedValue({ subscription: { status: 'active' } }),
        onSessionUpdated: () => () => {},
        onAuthRevoked: () => () => {}
      }
    })

    rtl.render(
      <routerDom.MemoryRouter initialEntries={['/diary']}>
        <TitleBar />
      </routerDom.MemoryRouter>
    )

    await rtl.waitFor(() => {
      expect(rtl.screen.getByTestId('official-cloud-pill-mounted')).toBeTruthy()
    })
    expect(updateConfigMock).toHaveBeenCalledWith(
      expect.objectContaining({
        target: 'baishou-cloud',
        enabled: true,
        cloudReady: true,
        cloudUserId: 'usr_b'
      })
    )
  })

  it('blocks silent and manual official-cloud sync gate when cloudUserId conflicts or inspectWorkspaceBinding requires switch', async () => {
    expect(
      hasDesktopCrossAccountSyncConflict({ target: 'baishou-cloud', cloudUserId: 'usr_a' }, 'usr_b')
    ).toBe(true)
    expect(
      hasDesktopCrossAccountSyncConflict({ target: 'baishou-cloud', cloudUserId: 'usr_b' }, 'usr_b')
    ).toBe(false)
    expect(
      hasDesktopCrossAccountSyncConflict({ target: 's3', cloudUserId: 'usr_a' }, 'usr_b')
    ).toBe(false)

    const getOverviewMock = vi.fn().mockResolvedValue({ subscription: { status: 'active' } })
    Reflect.set(window, 'api', {
      baishouCloud: {
        getSessionState: vi.fn().mockResolvedValue({
          apiBaseUrl: 'https://sync.foxletters.com',
          loggedIn: true,
          unlocked: true,
          subscriptionStatus: 'active',
          user: { id: 'usr_b', email: 'bob@example.com' }
        }),
        inspectWorkspaceBinding: vi.fn().mockResolvedValue(null),
        getAccountOverview: getOverviewMock
      }
    })

    // 1. cfg.cloudUserId 与当前登录用户不一致 -> 静默与手动均拦截
    const conflictingCfg = {
      target: 'baishou-cloud',
      enabled: true,
      cloudUserId: 'usr_a'
    } as S3SyncConfig
    const silentRes = await verifyOfficialCloudSubscriptionForSync(true, mockT, conflictingCfg)
    expect(silentRes.allowed).toBe(false)
    expect(getOverviewMock).not.toHaveBeenCalled()

    const manualRes = await verifyOfficialCloudSubscriptionForSync(false, mockT, conflictingCfg)
    expect(manualRes.allowed).toBe(false)
    expect(manualRes.warningMessage).toContain('切换官方云账号')

    // 2. 即使配置无 cloudUserId，inspectWorkspaceBinding 报告冲突也立即拦截
    ;(window as any).api.baishouCloud.inspectWorkspaceBinding.mockResolvedValueOnce({
      required: true
    })
    const promptBlocked = await verifyOfficialCloudSubscriptionForSync(true, mockT, {
      target: 'baishou-cloud',
      enabled: true
    } as S3SyncConfig)
    expect(promptBlocked.allowed).toBe(false)
  })
})
