import * as fs from 'node:fs'
import * as path from 'node:path'
import React from 'react'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  createMasterKeyEnvelope,
  doesDekMatchKeyEnvelope,
  getBaiShouCloudEmailSuggestions
} from '@baishou/shared'

const toastSpies = vi.hoisted(() => ({
  showSuccess: vi.fn(),
  showError: vi.fn(),
  showInfo: vi.fn()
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
      inputClassName?: string
    }
  >(function MockInput(
    { trailing, fieldSize: _fieldSize, inputClassName: _inputClassName, ...rest },
    ref
  ) {
    return (
      <div>
        <input ref={ref} {...rest} />
        {trailing}
      </div>
    )
  }),
  Checkbox: (props: React.InputHTMLAttributes<HTMLInputElement>) => (
    <input type="checkbox" {...props} />
  ),
  SegmentedControl: <T extends string>({
    value,
    options,
    onChange
  }: {
    value: T
    options: Array<{ value: T; label: string }>
    onChange: (val: T) => void
  }) => (
    <div role="tablist">
      {options.map((opt) => (
        <button
          key={opt.value}
          type="button"
          role="tab"
          aria-selected={value === opt.value}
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

import { OfficialCloudAccountPasswordModal } from '../official-cloud/OfficialCloudAccountPasswordModal'
import { OfficialCloudLoginView } from '../official-cloud/OfficialCloudLoginView'

describe('Official Cloud Login UX (#4, #6), E2EE Key Match (#8) & Control Spacing (#17)', () => {
  const loginMock = vi.fn()
  const registerMock = vi.fn()
  const resetPasswordMock = vi.fn()
  const updateAccountPasswordMock = vi.fn()
  const sendCodeMock = vi.fn()
  const getUserAgreementMarkdownMock = vi.fn().mockResolvedValue('# 协议')

  beforeEach(() => {
    vi.clearAllMocks()
    const authedSession = {
      apiBaseUrl: 'https://sync.foxletters.com',
      loggedIn: true,
      unlocked: true,
      deviceId: 'desktop-test-1',
      user: {
        id: 'u-1',
        email: 'demo@gmail.com',
        nickname: 'DemoUser',
        avatarUrl: null,
        hasE2eeMasterKey: true,
        hasPassword: true,
        createdAt: '2026-01-01T00:00:00.000Z'
      }
    }
    loginMock.mockResolvedValue(authedSession)
    registerMock.mockResolvedValue(authedSession)
    resetPasswordMock.mockResolvedValue(authedSession)
    updateAccountPasswordMock.mockResolvedValue({
      passwordUpdated: true,
      hasPassword: true,
      revokedOtherSessions: 0,
      session: authedSession
    })
    sendCodeMock.mockResolvedValue({ cooldownSeconds: 60 })

    Object.defineProperty(window, 'api', {
      configurable: true,
      writable: true,
      value: {
        baishouCloud: {
          login: loginMock,
          sendCode: sendCodeMock,
          register: registerMock,
          resetPassword: resetPasswordMock,
          updateAccountPassword: updateAccountPasswordMock,
          setApiBaseUrl: vi.fn(),
          getUserAgreementMarkdown: getUserAgreementMarkdownMock
        }
      }
    })
  })

  afterEach(() => {
    cleanup()
  })

  it('#4 computes @ email domain suggestions cleanly and supports keyboard + mouse completion', () => {
    expect(getBaiShouCloudEmailSuggestions('demo')).toEqual([])
    expect(getBaiShouCloudEmailSuggestions('@')).toEqual([])
    expect(getBaiShouCloudEmailSuggestions('demo@')).toEqual([
      'demo@qq.com',
      'demo@gmail.com',
      'demo@163.com',
      'demo@126.com',
      'demo@outlook.com',
      'demo@icloud.com',
      'demo@foxmail.com',
      'demo@yeah.net'
    ])
    expect(getBaiShouCloudEmailSuggestions('demo@g')).toEqual(['demo@gmail.com'])
    expect(getBaiShouCloudEmailSuggestions('demo@qq')).toEqual(['demo@qq.com'])
    expect(getBaiShouCloudEmailSuggestions('demo@gmail.com')).toEqual([])

    render(
      <OfficialCloudLoginView
        initialApiBaseUrl="https://sync.foxletters.com"
        onAuthenticated={vi.fn()}
      />
    )

    const emailInput = screen.getByTestId('official-cloud-email-input') as HTMLInputElement
    fireEvent.focus(emailInput)
    fireEvent.change(emailInput, { target: { value: 'demo@' } })

    const popup = screen.getByTestId('official-cloud-email-suggestions')
    expect(popup).toBeTruthy()
    expect(popup.textContent).toContain('@qq.com')
    expect(popup.textContent).toContain('@gmail.com')

    // ArrowDown moves from @qq.com (index 0) to @gmail.com (index 1), Enter completes without submitting form
    fireEvent.keyDown(emailInput, { key: 'ArrowDown' })
    fireEvent.keyDown(emailInput, { key: 'Enter' })
    expect(emailInput.value).toBe('demo@gmail.com')
    expect(screen.queryByTestId('official-cloud-email-suggestions')).toBeNull()
    expect(loginMock).not.toHaveBeenCalled()

    // Typing @f and clicking @foxmail.com via mouseDown completes immediately
    fireEvent.change(emailInput, { target: { value: 'demo@f' } })
    const foxOption = screen.getByRole('option')
    expect(foxOption.textContent).toContain('@foxmail.com')
    fireEvent.mouseDown(foxOption)
    expect(emailInput.value).toBe('demo@foxmail.com')

    // Full-width ＠ and IME space before @ also trigger ASCII domain completion
    fireEvent.change(emailInput, { target: { value: 'demo ＠q' } })
    const qqOption = screen.getByRole('option')
    expect(qqOption.textContent).toBe('demo@qq.com')
    fireEvent.mouseDown(qqOption)
    expect(emailInput.value).toBe('demo@qq.com')
  })

  it('#6 defaults agreement checkbox to false, keeps buttons enabled, and prompts "同意并继续" modal on submit or sendCode', async () => {
    const onAuthenticated = vi.fn()
    render(
      <OfficialCloudLoginView
        initialApiBaseUrl="https://sync.foxletters.com"
        onAuthenticated={onAuthenticated}
      />
    )

    const checkbox = screen.getByRole('checkbox') as HTMLInputElement
    expect(checkbox.checked).toBe(false)

    const emailInput = screen.getByTestId('official-cloud-email-input')
    fireEvent.change(emailInput, { target: { value: 'demo@gmail.com' } })
    const pwdInput = screen.getByPlaceholderText('登录密码')
    fireEvent.change(pwdInput, { target: { value: 'password123' } })

    const submitBtn = screen.getByRole('button', { name: '登录' }) as HTMLButtonElement
    expect(submitBtn.disabled).toBe(false)

    fireEvent.click(submitBtn)
    expect(loginMock).not.toHaveBeenCalled()
    expect(screen.getByTestId('official-cloud-agree-prompt-modal')).toBeTruthy()

    fireEvent.click(screen.getByTestId('official-cloud-agree-confirm-btn'))

    await waitFor(() => {
      expect(checkbox.checked).toBe(true)
      expect(loginMock).toHaveBeenCalledWith({
        mode: 'password',
        email: 'demo@gmail.com',
        password: 'password123',
        apiBaseUrl: 'https://sync.foxletters.com',
        agreementVersion: '2026-12-01'
      })
      expect(onAuthenticated).toHaveBeenCalledTimes(1)
    })
  })

  it('#6 also prompts agreement modal when clicking Send Code while unchecked', async () => {
    render(
      <OfficialCloudLoginView
        initialApiBaseUrl="https://sync.foxletters.com"
        onAuthenticated={vi.fn()}
      />
    )

    fireEvent.click(screen.getByRole('tab', { name: '验证码登录' }))
    fireEvent.change(screen.getByTestId('official-cloud-email-input'), {
      target: { value: 'demo@qq.com' }
    })

    const sendBtn = screen.getByRole('button', { name: '发送验证码' }) as HTMLButtonElement
    expect(sendBtn.disabled).toBe(false)
    fireEvent.click(sendBtn)
    expect(sendCodeMock).not.toHaveBeenCalled()
    expect(screen.getByTestId('official-cloud-agree-prompt-modal')).toBeTruthy()

    fireEvent.click(screen.getByTestId('official-cloud-agree-confirm-btn'))
    await waitFor(() => {
      expect(sendCodeMock).toHaveBeenCalledWith({
        email: 'demo@qq.com',
        purpose: 'login_or_register',
        apiBaseUrl: 'https://sync.foxletters.com'
      })
    })
  })

  it('#8 verifies doesDekMatchKeyEnvelope and #4b/#17 verifies production endpoint gate & divider spacing', async () => {
    const created = await createMasterKeyEnvelope({ masterPassword: 'MySecretMasterPwd!2026' })
    const envelopeDto = {
      ...created.request,
      keyVersion: 1,
      updatedAt: '2026-11-14T00:00:00.000Z'
    }
    expect(doesDekMatchKeyEnvelope(created.dekHex, envelopeDto)).toBe(true)
    expect(doesDekMatchKeyEnvelope('b'.repeat(64), envelopeDto)).toBe(false)
    expect(doesDekMatchKeyEnvelope(created.dekHex, null)).toBe(false)

    const ipcSrc = fs.readFileSync(
      path.resolve(__dirname, '../../../../../main/ipc/baishou-cloud.ipc.ts'),
      'utf8'
    )
    expect(ipcSrc).toContain('app?.isPackaged')
    expect(ipcSrc).toContain('reconcileDekWithEnvelope')

    const layersCss = fs.readFileSync(
      path.resolve(__dirname, '../official-cloud/OfficialCloudLayers.module.css'),
      'utf8'
    )
    const primaryBarMatch = layersCss.match(/\.controlPrimaryBar\s*\{([\s\S]*?)\}/)
    expect(primaryBarMatch?.[1]).toContain('margin-top: var(--spacing-xs);')
    expect(primaryBarMatch?.[1]).toContain('padding-top: var(--spacing-md-tight);')
  })

  it('renders 3-tab mode toggle (password/code/register) with inline agreement-left and submit-right footer across login, register & reset views', async () => {
    render(
      <OfficialCloudLoginView
        initialApiBaseUrl="https://sync.foxletters.com"
        onAuthenticated={vi.fn()}
      />
    )

    const tabs = screen.getAllByRole('tab')
    expect(tabs.map((tab) => tab.textContent)).toEqual(['密码登录', '验证码登录', '注册账号'])

    for (const tabLabel of ['密码登录', '验证码登录']) {
      fireEvent.click(screen.getByRole('tab', { name: tabLabel }))
      if (tabLabel === '验证码登录') {
        expect(screen.getByText('未注册的邮箱验证后将自动创建账号')).toBeTruthy()
      }

      const footer = screen.getByTestId('official-cloud-login-footer')
      const forgotBtn = screen.getByRole('button', { name: '忘记密码' })
      const submitBtn = screen.getByRole('button', { name: '登录' })
      const agreeCheckbox = screen.getByRole('checkbox', { name: '我已阅读并同意' })
      const agreementBtn = screen.getByRole('button', { name: /用户服务协议与隐私保护声明/ })
      expect(forgotBtn).toBeTruthy()
      expect(submitBtn).toBeTruthy()
      expect(agreementBtn).toBeTruthy()
      expect(footer.contains(agreeCheckbox)).toBe(true)
      expect(footer.contains(submitBtn)).toBe(true)
      expect(footer.contains(forgotBtn)).toBe(false)
      expect(
        Boolean(agreeCheckbox.compareDocumentPosition(submitBtn) & Node.DOCUMENT_POSITION_FOLLOWING)
      ).toBe(true)
    }

    fireEvent.click(screen.getByRole('tab', { name: '注册账号' }))
    expect(screen.getByText('注册白守官方云账号')).toBeTruthy()
    const footerInReg = screen.getByTestId('official-cloud-login-footer')
    const registerSubmitBtn = screen.getByRole('button', { name: '注册并登录' })
    const agreeInReg = screen.getByRole('checkbox', { name: '我已阅读并同意' })
    expect(footerInReg.contains(agreeInReg)).toBe(true)
    expect(footerInReg.contains(registerSubmitBtn)).toBe(true)
    expect(
      Boolean(
        agreeInReg.compareDocumentPosition(registerSubmitBtn) & Node.DOCUMENT_POSITION_FOLLOWING
      )
    ).toBe(true)

    fireEvent.click(screen.getByRole('tab', { name: '密码登录' }))
    fireEvent.click(screen.getByRole('button', { name: '忘记密码' }))
    expect(screen.getByText('重设登录密码')).toBeTruthy()
    const footerInReset = screen.getByTestId('official-cloud-login-footer')
    const backBtn = screen.getByRole('button', { name: '返回登录' })
    const resetSubmitBtn = screen.getByRole('button', { name: '重置密码并登录' })
    const agreeInReset = screen.getByRole('checkbox', { name: '我已阅读并同意' })
    expect(backBtn).toBeTruthy()
    expect(footerInReset.contains(agreeInReset)).toBe(true)
    expect(footerInReset.contains(backBtn)).toBe(true)
    expect(footerInReset.contains(resetSubmitBtn)).toBe(true)
    expect(
      Boolean(
        agreeInReset.compareDocumentPosition(resetSubmitBtn) & Node.DOCUMENT_POSITION_FOLLOWING
      )
    ).toBe(true)

    fireEvent.click(backBtn)
    expect(screen.getByRole('button', { name: '登录' })).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: /用户服务协议与隐私保护声明/ }))
    await waitFor(() => {
      expect(screen.getByRole('dialog')).toBeTruthy()
      expect(screen.getByText('白守云同步用户服务协议与隐私保护声明')).toBeTruthy()
    })
  })

  it('validates password confirmation and submits email + code + password on Register tab', async () => {
    const onAuthenticated = vi.fn()
    render(
      <OfficialCloudLoginView
        initialApiBaseUrl="https://sync.foxletters.com"
        onAuthenticated={onAuthenticated}
      />
    )

    fireEvent.click(screen.getByRole('tab', { name: '注册账号' }))
    fireEvent.click(screen.getByRole('checkbox', { name: '我已阅读并同意' }))
    fireEvent.change(screen.getByTestId('official-cloud-email-input'), {
      target: { value: 'alice@example.com' }
    })
    fireEvent.change(screen.getByPlaceholderText('6 位邮箱验证码'), {
      target: { value: '123456' }
    })
    fireEvent.change(screen.getByPlaceholderText('设置登录密码（至少 8 位）'), {
      target: { value: 'MyStrongPass#2026' }
    })
    fireEvent.change(screen.getByPlaceholderText('再次输入登录密码以确认'), {
      target: { value: 'DifferentPass#2026' }
    })

    fireEvent.click(screen.getByRole('button', { name: '注册并登录' }))
    await waitFor(() => {
      expect(registerMock).not.toHaveBeenCalled()
      expect(toastSpies.showError).toHaveBeenCalledWith('两次输入的登录密码不一致')
    })

    fireEvent.change(screen.getByPlaceholderText('再次输入登录密码以确认'), {
      target: { value: 'MyStrongPass#2026' }
    })
    fireEvent.click(screen.getByRole('button', { name: '注册并登录' }))

    await waitFor(() => {
      expect(registerMock).toHaveBeenCalledWith({
        email: 'alice@example.com',
        code: '123456',
        password: 'MyStrongPass#2026',
        apiBaseUrl: 'https://sync.foxletters.com',
        agreementVersion: '2026-12-01'
      })
      expect(onAuthenticated).toHaveBeenCalledTimes(1)
    })
  })

  it('allows passwordless logged-in accounts to set login password and existing accounts to change password in OfficialCloudAccountPasswordModal', async () => {
    const onClose = vi.fn()
    const onUpdated = vi.fn()

    const { rerender } = render(
      <OfficialCloudAccountPasswordModal
        isOpen
        userEmail="alice@example.com"
        hasPassword={false}
        apiBaseUrl="https://sync.foxletters.com"
        onClose={onClose}
        onUpdated={onUpdated}
      />
    )

    expect(screen.getByText('设置账号登录密码')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: '发送验证码' }))
    await waitFor(() => {
      expect(sendCodeMock).toHaveBeenCalledWith({
        email: 'alice@example.com',
        purpose: 'reset_password',
        apiBaseUrl: 'https://sync.foxletters.com'
      })
    })

    fireEvent.change(screen.getByPlaceholderText('6 位邮箱验证码'), { target: { value: '888666' } })
    fireEvent.change(screen.getByPlaceholderText('设置新密码（至少 8 位）'), {
      target: { value: 'FirstSetPass#2026' }
    })
    fireEvent.change(screen.getByPlaceholderText('再次输入新密码以确认'), {
      target: { value: 'FirstSetPass#2026' }
    })
    fireEvent.click(screen.getByTestId('official-cloud-account-password-submit-btn'))

    await waitFor(() => {
      expect(updateAccountPasswordMock).toHaveBeenCalledWith({
        mode: 'code',
        code: '888666',
        newPassword: 'FirstSetPass#2026'
      })
      expect(onUpdated).toHaveBeenCalledTimes(1)
    })

    updateAccountPasswordMock.mockClear()
    rerender(
      <OfficialCloudAccountPasswordModal
        isOpen
        userEmail="alice@example.com"
        hasPassword
        apiBaseUrl="https://sync.foxletters.com"
        onClose={onClose}
        onUpdated={onUpdated}
      />
    )

    expect(screen.getByText('修改账号登录密码')).toBeTruthy()
    fireEvent.change(screen.getByPlaceholderText('输入当前账号登录密码'), {
      target: { value: 'FirstSetPass#2026' }
    })
    fireEvent.change(screen.getByPlaceholderText('设置新密码（至少 8 位）'), {
      target: { value: 'UpdatedPass#2026' }
    })
    fireEvent.change(screen.getByPlaceholderText('再次输入新密码以确认'), {
      target: { value: 'UpdatedPass#2026' }
    })
    fireEvent.click(screen.getByTestId('official-cloud-account-password-submit-btn'))

    await waitFor(() => {
      expect(updateAccountPasswordMock).toHaveBeenCalledWith({
        mode: 'current_password',
        currentPassword: 'FirstSetPass#2026',
        newPassword: 'UpdatedPass#2026'
      })
    })
  })
})
