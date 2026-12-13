import React from 'react'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import type { TFunction } from 'i18next'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { BaiShouCloudWorkspaceSwitchPrompt } from '@baishou/shared'

const toastSpies = vi.hoisted(() => ({
  showSuccess: vi.fn(),
  showError: vi.fn(),
  showInfo: vi.fn(),
  showWarning: vi.fn()
}))

vi.mock('react-i18next', async (importOriginal) => {
  const actual = await importOriginal<typeof import('react-i18next')>()
  return {
    ...actual,
    useTranslation: () => ({
      t: (_key: string, defaultValue?: string, opts?: Record<string, unknown>) => {
        const base = typeof defaultValue === 'string' ? defaultValue : _key
        if (!opts) return base
        return base.replace(/\{\{(\w+)\}\}/g, (_, k: string) => String(opts[k] ?? ''))
      }
    })
  }
})

vi.mock('@baishou/ui', () => ({
  useToast: () => toastSpies,
  Modal: ({
    isOpen,
    children,
    title
  }: {
    isOpen: boolean
    children: React.ReactNode
    title?: string
  }) =>
    isOpen ? (
      <div role="dialog" aria-label={title}>
        {children}
      </div>
    ) : null,
  Button: ({
    children,
    isLoading,
    disabled,
    ...rest
  }: React.ButtonHTMLAttributes<HTMLButtonElement> & { isLoading?: boolean }) => (
    <button {...rest} disabled={Boolean(disabled || isLoading)}>
      {children}
    </button>
  )
}))

import {
  BAISHOU_CLOUD_AUTO_SYNC_TRIGGER_EVENT,
  canSurfaceDesktopAutoSyncPrompt,
  DESKTOP_AUTO_SYNC_PROMPT_COOLDOWN_MS,
  resetDesktopSubscriptionGateCacheForTesting,
  suppressDesktopAutoSyncPrompt
} from '../../../hooks/official-cloud-sync-guard.helper'
import {
  mapDesktopWorkspaceSwitchErrorMessage,
  OfficialCloudWorkspaceSwitchModal
} from '../official-cloud/OfficialCloudWorkspaceSwitchModal'

const mockPrompt: BaiShouCloudWorkspaceSwitchPrompt = {
  required: true,
  currentRootPath: '/tmp/BaiShouData',
  previousUserId: 'usr_a',
  previousEmail: 'alice@example.com',
  nextUserId: 'usr_b',
  nextEmail: 'bob@example.com',
  targetMode: 'create-sibling',
  suggestedRootPath: '/tmp/BaiShouData-bob'
}

describe('OfficialCloudWorkspaceSwitchModal error mapping and immediate auto-sync trigger', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    resetDesktopSubscriptionGateCacheForTesting()
  })

  afterEach(() => {
    Reflect.deleteProperty(window, 'api')
    resetDesktopSubscriptionGateCacheForTesting()
  })

  it('maps SAME_PATH, INSIDE_SOURCE, NOT_WRITABLE, and WORKSPACE_SWITCH_CANCELLED cleanly', () => {
    const mockT = ((_key: string, fallback?: string) => fallback ?? _key) as unknown as TFunction

    expect(
      mapDesktopWorkspaceSwitchErrorMessage(
        new Error(
          "Error invoking remote method 'baishouCloud:resolveWorkspaceSwitch': Error: SAME_PATH"
        ),
        mockT
      )
    ).toContain('相同')

    expect(mapDesktopWorkspaceSwitchErrorMessage(new Error('INSIDE_SOURCE'), mockT)).toContain(
      '子文件夹'
    )

    expect(mapDesktopWorkspaceSwitchErrorMessage(new Error('NOT_WRITABLE'), mockT)).toContain(
      '写入权限'
    )

    expect(
      mapDesktopWorkspaceSwitchErrorMessage(new Error('WORKSPACE_SWITCH_CANCELLED'), mockT)
    ).toBeNull()
  })

  it('shows localized error toast on NOT_WRITABLE and clears cooldown + dispatches immediate sync trigger on success', async () => {
    const resolveWorkspaceSwitch = vi
      .fn()
      .mockRejectedValueOnce(new Error('NOT_WRITABLE'))
      .mockResolvedValueOnce({ switched: true, rootPath: '/tmp/BaiShouData-bob' })

    Reflect.set(window, 'api', {
      baishouCloud: {
        resolveWorkspaceSwitch
      }
    })

    const onResolved = vi.fn()
    const triggerSpy = vi.fn()
    window.addEventListener(BAISHOU_CLOUD_AUTO_SYNC_TRIGGER_EVENT, triggerSpy)

    render(<OfficialCloudWorkspaceSwitchModal prompt={mockPrompt} onResolved={onResolved} />)

    // 1. 目标目录不可写 -> 弹出清晰中文错误提示
    fireEvent.click(screen.getByTestId('official-cloud-workspace-switch-btn'))
    await waitFor(() => {
      expect(toastSpies.showError).toHaveBeenCalledWith(expect.stringContaining('写入权限'))
    })
    expect(onResolved).not.toHaveBeenCalled()
    expect(triggerSpy).not.toHaveBeenCalled()

    // 2. 切换成功 -> 清除冷却并立刻派发自动同步触发事件
    const now = Date.now()
    suppressDesktopAutoSyncPrompt(DESKTOP_AUTO_SYNC_PROMPT_COOLDOWN_MS, now)
    expect(canSurfaceDesktopAutoSyncPrompt(now + 1000)).toBe(false)

    fireEvent.click(screen.getByTestId('official-cloud-workspace-switch-btn'))
    await waitFor(() => {
      expect(onResolved).toHaveBeenCalledTimes(1)
    })
    expect(canSurfaceDesktopAutoSyncPrompt(now + 1000)).toBe(true)
    expect(triggerSpy).toHaveBeenCalledTimes(1)

    window.removeEventListener(BAISHOU_CLOUD_AUTO_SYNC_TRIGGER_EVENT, triggerSpy)
  })
})
