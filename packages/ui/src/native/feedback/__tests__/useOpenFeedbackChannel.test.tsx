import React from 'react'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  FEEDBACK_CHANNEL_FEISHU,
  FEEDBACK_CHANNEL_GITHUB,
  FEEDBACK_CHANNEL_ORDER,
  FEEDBACK_CHANNEL_QQ_BACKUP,
  FEEDBACK_CHANNEL_QQ_PRIMARY,
  FEEDBACK_QQ_GROUP_BACKUP,
  FEEDBACK_QQ_GROUP_PRIMARY,
  FEISHU_FEEDBACK_FORM_URL,
  GITHUB_ISSUES_URL
} from '@baishou/shared'
import type { ChooseOption } from '../../Dialog'
import { ToastContext, type ToastContextType } from '../../Toast/toast-context'
import { useOpenFeedbackChannel } from '../useOpenFeedbackChannel'

const mockChoose = vi.fn()
const mockAlert = vi.fn()

vi.mock('react-i18next', async (importOriginal) => {
  const actual = await importOriginal<typeof import('react-i18next')>()
  return {
    ...actual,
    useTranslation: () => ({
      t: (_key: string, fallback?: string, vars?: Record<string, string>) => {
        let text = fallback ?? _key
        if (vars) {
          for (const [k, v] of Object.entries(vars)) {
            text = text.replace(new RegExp(`\\{\\{${k}\\}\\}`, 'g'), v)
          }
        }
        return text
      }
    })
  }
})

vi.mock('lucide-react-native', () => ({
  Users: () => null
}))

vi.mock('@baishou/shared/assets/icons/feedback-github.svg', () => ({
  default: () => null
}))

vi.mock('@baishou/shared/assets/icons/feedback-feishu.svg', () => ({
  default: () => null
}))

vi.mock('../../Dialog', () => ({
  useDialog: () => ({
    choose: mockChoose,
    alert: mockAlert
  })
}))

vi.mock('../../theme', () => ({
  useNativeTheme: () => ({
    colors: {
      primary: '#5BA8F5',
      textPrimary: '#1A1C23'
    }
  })
}))

function Harness({
  openUrl,
  copyText
}: {
  openUrl: (url: string) => void
  copyText?: (text: string) => void | Promise<void>
}) {
  const openFeedback = useOpenFeedbackChannel(openUrl, copyText ? { copyText } : undefined)
  return (
    <button type="button" onClick={() => void openFeedback()}>
      open-native-feedback
    </button>
  )
}

describe('native useOpenFeedbackChannel', () => {
  beforeEach(() => {
    mockChoose.mockReset()
    mockAlert.mockReset()
  })

  afterEach(() => {
    cleanup()
  })

  it('orders Official QQ Group 1 & 2 first, copies Group 1 (234030411), and notifies via ToastContext', async () => {
    const openUrl = vi.fn()
    const copyText = vi.fn().mockResolvedValue(undefined)
    const showSuccess = vi.fn()
    const toastCtx: ToastContextType = {
      showToast: vi.fn(),
      showSuccess,
      showError: vi.fn(),
      showInfo: vi.fn(),
      showWarning: vi.fn()
    }
    mockChoose.mockResolvedValue(FEEDBACK_CHANNEL_QQ_PRIMARY)

    render(
      <ToastContext.Provider value={toastCtx}>
        <Harness openUrl={openUrl} copyText={copyText} />
      </ToastContext.Provider>
    )
    fireEvent.click(screen.getByText('open-native-feedback'))

    await waitFor(() => expect(mockChoose).toHaveBeenCalledTimes(1))
    const options = mockChoose.mock.calls[0][1] as ChooseOption[]
    expect(options.map((o) => o.value)).toEqual([...FEEDBACK_CHANNEL_ORDER])
    expect(options[0].label).toContain('官方 QQ 一群（推荐）')
    expect(options[0].description).toContain(FEEDBACK_QQ_GROUP_PRIMARY)
    expect(options[1].label).toContain('官方 QQ 二群（推荐）')
    expect(options[1].description).toContain(FEEDBACK_QQ_GROUP_BACKUP)

    await waitFor(() => {
      expect(copyText).toHaveBeenCalledWith('234030411')
      expect(showSuccess).toHaveBeenCalledTimes(1)
    })
    expect(showSuccess.mock.calls[0][0]).toContain('234030411')
    expect(openUrl).not.toHaveBeenCalled()
  })

  it('copies Official QQ Group 2 (618635637) and notifies via ToastContext when chosen', async () => {
    const openUrl = vi.fn()
    const copyText = vi.fn().mockResolvedValue(undefined)
    const showSuccess = vi.fn()
    const toastCtx: ToastContextType = {
      showToast: vi.fn(),
      showSuccess,
      showError: vi.fn(),
      showInfo: vi.fn(),
      showWarning: vi.fn()
    }
    mockChoose.mockResolvedValue(FEEDBACK_CHANNEL_QQ_BACKUP)

    render(
      <ToastContext.Provider value={toastCtx}>
        <Harness openUrl={openUrl} copyText={copyText} />
      </ToastContext.Provider>
    )
    fireEvent.click(screen.getByText('open-native-feedback'))

    await waitFor(() => {
      expect(copyText).toHaveBeenCalledWith('618635637')
      expect(showSuccess).toHaveBeenCalledTimes(1)
    })
    expect(showSuccess.mock.calls[0][0]).toContain('618635637')
    expect(openUrl).not.toHaveBeenCalled()
  })

  it('falls back to dialog.alert with corresponding group number when copyText is unavailable', async () => {
    const openUrl = vi.fn()
    mockChoose.mockResolvedValueOnce(FEEDBACK_CHANNEL_QQ_PRIMARY)
    mockChoose.mockResolvedValueOnce(FEEDBACK_CHANNEL_QQ_BACKUP)

    render(<Harness openUrl={openUrl} />)

    fireEvent.click(screen.getByText('open-native-feedback'))
    await waitFor(() => expect(mockAlert).toHaveBeenCalledTimes(1))
    expect(mockAlert.mock.calls[0][0]).toContain('234030411')
    expect(mockAlert.mock.calls[0][1]).toContain('官方 QQ 一群（推荐）')

    fireEvent.click(screen.getByText('open-native-feedback'))
    await waitFor(() => expect(mockAlert).toHaveBeenCalledTimes(2))
    expect(mockAlert.mock.calls[1][0]).toContain('618635637')
    expect(mockAlert.mock.calls[1][1]).toContain('官方 QQ 二群（推荐）')
  })

  it('opens GitHub and Feishu URLs when selected', async () => {
    const openUrl = vi.fn()
    mockChoose.mockResolvedValueOnce(FEEDBACK_CHANNEL_GITHUB)
    mockChoose.mockResolvedValueOnce(FEEDBACK_CHANNEL_FEISHU)

    render(<Harness openUrl={openUrl} />)
    fireEvent.click(screen.getByText('open-native-feedback'))
    await waitFor(() => expect(openUrl).toHaveBeenCalledWith(GITHUB_ISSUES_URL))

    fireEvent.click(screen.getByText('open-native-feedback'))
    await waitFor(() => expect(openUrl).toHaveBeenCalledWith(FEISHU_FEEDBACK_FORM_URL))
  })
})
