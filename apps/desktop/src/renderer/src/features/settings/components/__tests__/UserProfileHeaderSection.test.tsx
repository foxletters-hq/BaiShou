import React from 'react'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const showSuccessMock = vi.fn()
const showErrorMock = vi.fn()
const loadProfileMock = vi.fn().mockResolvedValue(undefined)
const invokeMock = vi.fn().mockResolvedValue(undefined)

const mockStoreState = {
  profile: {
    nickname: 'DemoUser',
    birthday: '2000-01-01',
    gender: 'male' as const,
    customGender: null,
    showIdentityInProfile: true,
    shareIdentityWithCompanion: true,
    avatarPath: 'builtin-user:user-preset-6',
    activePersonaId: '默认身份卡',
    personas: { 默认身份卡: { id: '默认身份卡', facts: {} } }
  },
  loadProfile: loadProfileMock
}

const GENDER_FALLBACKS: Record<string, string> = {
  'graph.awaken_gender_male': '男',
  'graph.awaken_gender_female': '女',
  'graph.awaken_gender_other': '其他'
}

vi.mock('react-i18next', async (importOriginal) => {
  const actual = await importOriginal<typeof import('react-i18next')>()
  return {
    ...actual,
    useTranslation: () => ({
      t: (key: string, fallback?: string) => fallback ?? GENDER_FALLBACKS[key] ?? key
    })
  }
})

vi.mock('@baishou/store', () => ({
  useUserProfileStore: (selector?: (s: typeof mockStoreState) => unknown) =>
    selector ? selector(mockStoreState) : mockStoreState
}))

vi.mock('@baishou/ui', async () => {
  const { ProfileSettingsCard } = await import('@baishou/ui/desktop/ProfileSettingsCard')
  return {
    ProfileSettingsCard,
    useToast: () => ({
      showSuccess: showSuccessMock,
      showError: showErrorMock
    })
  }
})

vi.mock('../../hooks/useDesktopCloudAccountAvatar', () => ({
  useDesktopCloudAccountAvatar: () => ({
    isLoggedIn: true,
    avatarUrl: 'data:image/webp;base64,UklGRh4AAABXRUJQVlA4TBEAAAAvAAAAAAfQ//73v/+BiOh/AAA=',
    accountName: 'demo@example.com',
    onUseCloudAvatar: vi.fn()
  })
}))

import { UserProfileHeaderSection } from '../UserProfileHeaderSection'

describe('UserProfileHeaderSection (Desktop)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    Object.defineProperty(window, 'electron', {
      configurable: true,
      writable: true,
      value: {
        ipcRenderer: {
          invoke: invokeMock
        }
      }
    })
  })

  afterEach(() => {
    cleanup()
  })

  it('displays gender & birthday from store and persists edits via profile:save IPC', async () => {
    render(<UserProfileHeaderSection />)

    expect(screen.getByText('DemoUser')).toBeTruthy()
    expect(screen.getByTestId('profile-gender-badge').textContent).toBe('男')
    const birthdayBadge = screen.getByTestId('profile-birthday-badge')
    expect(birthdayBadge.textContent).toBe('2000-01-01')
    const birthdaySvg = birthdayBadge.querySelector('svg')
    expect(birthdaySvg).toBeTruthy()
    expect(birthdaySvg?.getAttribute('class') ?? '').toContain('lucide-calendar-days')
    expect(birthdaySvg?.getAttribute('class') ?? '').not.toContain('lucide-gift')
    expect(birthdaySvg?.getAttribute('class') ?? '').not.toContain('lucide-cake')

    fireEvent.click(screen.getByTestId('profile-edit-identity-btn'))
    fireEvent.click(screen.getByTestId('profile-gender-option-female'))
    fireEvent.click(screen.getByTestId('profile-edit-save-btn'))

    await waitFor(() => {
      expect(invokeMock).toHaveBeenCalledWith(
        'profile:save',
        expect.objectContaining({
          nickname: 'DemoUser',
          birthday: '2000-01-01',
          gender: 'female',
          customGender: null
        })
      )
    })
    expect(loadProfileMock).toHaveBeenCalledTimes(1)
    expect(showSuccessMock).toHaveBeenCalledTimes(1)
  })
})
