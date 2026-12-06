import React from 'react'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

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
        const base = defaultValue ?? _key
        if (!opts) return base
        return base.replace(/\{\{(\w+)\}\}/g, (_, k: string) => String(opts[k] ?? ''))
      }
    })
  }
})

vi.mock('@baishou/ui', () => ({
  useToast: () => toastSpies,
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
    React.InputHTMLAttributes<HTMLInputElement> & {
      trailing?: React.ReactNode
      fieldSize?: string
    }
  >(function MockInput({ trailing, fieldSize: _fieldSize, ...rest }, ref) {
    return (
      <div>
        <input ref={ref} {...rest} />
        {trailing}
      </div>
    )
  }),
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
  Modal: ({
    isOpen,
    title,
    children
  }: {
    isOpen: boolean
    title?: React.ReactNode
    children: React.ReactNode
  }) =>
    isOpen ? (
      <div role="dialog">
        {title ? <div>{title}</div> : null}
        {children}
      </div>
    ) : null
}))

import { OfficialCloudAccountDeletionSection } from '../official-cloud/OfficialCloudAccountDeletionSection'
import { OfficialCloudAccountPasswordModal } from '../official-cloud/OfficialCloudAccountPasswordModal'
import { OfficialCloudRecoveryVerifyForm } from '../official-cloud/OfficialCloudRecoveryVerifyForm'

describe('Official Cloud verification-code modals inline rate-limit error & cooldown guard', () => {
  const sendCodeMock = vi.fn()

  beforeEach(() => {
    vi.clearAllMocks()
    Object.defineProperty(window, 'api', {
      configurable: true,
      writable: true,
      value: {
        baishouCloud: {
          sendCode: sendCodeMock,
          updateAccountPassword: vi.fn(),
          getRecoveryKey: vi.fn(),
          requestAccountDeletion: vi.fn(),
          cancelAccountDeletion: vi.fn()
        }
      }
    })
  })

  it('shows inline error alert and toast inside OfficialCloudAccountPasswordModal on 429 rate-limited sendCode, then clears and starts cooldown on retry success', async () => {
    sendCodeMock
      .mockRejectedValueOnce(
        new Error(
          "Error invoking remote method 'baishouCloud:sendCode': BaiShouCloudApiError: 发送过于频繁，请 45 秒后再试"
        )
      )
      .mockResolvedValueOnce({ cooldownSeconds: 60 })

    render(
      <OfficialCloudAccountPasswordModal
        isOpen
        userEmail="alice@example.com"
        hasPassword={false}
        apiBaseUrl="https://sync.foxletters.com"
        onClose={vi.fn()}
        onUpdated={vi.fn()}
      />
    )

    const sendBtn = screen.getByRole('button', { name: '发送验证码' }) as HTMLButtonElement
    fireEvent.click(sendBtn)

    await waitFor(() => {
      const inlineAlert = screen.getByTestId('official-cloud-account-password-error')
      expect(inlineAlert.getAttribute('role')).toBe('alert')
      expect(inlineAlert.textContent).toContain('发送过于频繁，请 45 秒后再试')
      expect(toastSpies.showError).toHaveBeenCalledWith('发送过于频繁，请 45 秒后再试')
    })
    expect(sendBtn.disabled).toBe(false)

    fireEvent.click(sendBtn)
    await waitFor(() => {
      expect(screen.queryByTestId('official-cloud-account-password-error')).toBeNull()
      const countdownBtn = screen.getByRole('button', { name: '60s 后重发' }) as HTMLButtonElement
      expect(countdownBtn.disabled).toBe(true)
    })
  })

  it('shows inline error alert inside OfficialCloudRecoveryVerifyForm on rate-limited sendCode and clears on retry success', async () => {
    sendCodeMock
      .mockRejectedValueOnce(new Error('发送过于频繁，请稍后再试'))
      .mockResolvedValueOnce({ cooldownSeconds: 60 })

    render(
      <OfficialCloudRecoveryVerifyForm
        userEmail="alice@example.com"
        apiBaseUrl="https://sync.foxletters.com"
        busy={false}
        onBusyChange={vi.fn()}
        onVerified={vi.fn()}
        onClose={vi.fn()}
      />
    )

    fireEvent.click(screen.getByRole('button', { name: /改用邮箱验证码验证/ }))
    fireEvent.click(screen.getByRole('button', { name: '发送验证码' }))

    await waitFor(() => {
      const inlineAlert = screen.getByTestId('official-cloud-recovery-verify-error')
      expect(inlineAlert.getAttribute('role')).toBe('alert')
      expect(inlineAlert.textContent).toContain('发送过于频繁，请稍后再试')
      expect(toastSpies.showError).toHaveBeenCalledWith('发送过于频繁，请稍后再试')
    })

    fireEvent.click(screen.getByRole('button', { name: '发送验证码' }))
    await waitFor(() => {
      expect(screen.queryByTestId('official-cloud-recovery-verify-error')).toBeNull()
      expect(screen.getByRole('button', { name: '60s 后重发' })).toBeTruthy()
    })
  })

  it('shows inline error alert inside OfficialCloudAccountDeletionSection modal on rate-limited sendCode and clears on retry success', async () => {
    sendCodeMock
      .mockRejectedValueOnce(new Error('请求过于频繁，请稍后再试'))
      .mockResolvedValueOnce({ cooldownSeconds: 60 })

    render(
      <OfficialCloudAccountDeletionSection
        user={{
          id: 'u-1',
          email: 'alice@example.com',
          nickname: 'Alice',
          avatarUrl: null,
          hasE2eeMasterKey: true,
          createdAt: '2026-01-01T00:00:00.000Z'
        }}
        apiBaseUrl="https://sync.foxletters.com"
        onStateChanged={vi.fn()}
      />
    )

    fireEvent.click(screen.getByTestId('official-cloud-open-deletion-modal-btn'))
    fireEvent.click(screen.getByRole('button', { name: '发送验证码' }))

    await waitFor(() => {
      const inlineAlert = screen.getByTestId('official-cloud-deletion-modal-error')
      expect(inlineAlert.getAttribute('role')).toBe('alert')
      expect(inlineAlert.textContent).toContain('请求过于频繁，请稍后再试')
      expect(toastSpies.showError).toHaveBeenCalledWith('请求过于频繁，请稍后再试')
    })

    fireEvent.click(screen.getByRole('button', { name: '发送验证码' }))
    await waitFor(() => {
      expect(screen.queryByTestId('official-cloud-deletion-modal-error')).toBeNull()
      expect(screen.getByRole('button', { name: '60s 后重发' })).toBeTruthy()
    })
  })
})
