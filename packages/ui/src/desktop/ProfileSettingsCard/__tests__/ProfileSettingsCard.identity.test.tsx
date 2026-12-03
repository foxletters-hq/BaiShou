import React from 'react'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ProfileSettingsCard } from '../index'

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

describe('ProfileSettingsCard identity display & ProfileEditModal', () => {
  afterEach(() => {
    cleanup()
  })

  it('shows completion prompt when birthday and gender are unset', () => {
    render(
      <ProfileSettingsCard
        profile={{
          nickname: 'DemoUser',
          avatarPath: 'builtin-user:user-preset-6'
        }}
        onSave={vi.fn()}
      />
    )

    expect(screen.getByText('DemoUser')).toBeTruthy()
    expect(screen.getByTestId('profile-complete-prompt').textContent).toContain(
      '完善生日、性别等身份资料'
    )
    expect(screen.queryByTestId('profile-identity-meta')).toBeNull()
  })

  it('renders gender and birthday badges when configured and respects showIdentityInProfile=false', () => {
    const { rerender } = render(
      <ProfileSettingsCard
        profile={{
          nickname: 'DemoUser',
          gender: 'male',
          birthday: '2000-01-01',
          showIdentityInProfile: true,
          avatarPath: 'builtin-user:user-preset-6'
        }}
        onSave={vi.fn()}
      />
    )

    expect(screen.getByTestId('profile-gender-badge').textContent).toBe('男')
    expect(screen.getByTestId('profile-birthday-badge').textContent).toBe('2000-01-01')
    expect(screen.queryByTestId('profile-complete-prompt')).toBeNull()

    rerender(
      <ProfileSettingsCard
        profile={{
          nickname: 'DemoUser',
          gender: 'other',
          customGender: '赛博旅人',
          birthday: '2000-01-01',
          showIdentityInProfile: true,
          avatarPath: 'builtin-user:user-preset-6'
        }}
        onSave={vi.fn()}
      />
    )
    expect(screen.getByTestId('profile-gender-badge').textContent).toBe('赛博旅人')

    rerender(
      <ProfileSettingsCard
        profile={{
          nickname: 'DemoUser',
          gender: 'male',
          birthday: '2000-01-01',
          showIdentityInProfile: false,
          avatarPath: 'builtin-user:user-preset-6'
        }}
        onSave={vi.fn()}
      />
    )
    expect(screen.queryByTestId('profile-identity-meta')).toBeNull()
    expect(screen.queryByTestId('profile-complete-prompt')).toBeNull()
  })

  it('validates nickname and saves full identity fields via ProfileEditModal', async () => {
    const onSave = vi.fn().mockResolvedValue(undefined)

    render(
      <ProfileSettingsCard
        profile={{
          nickname: 'DemoUser',
          birthday: '2000-01-01',
          gender: 'other',
          customGender: '旧自定义',
          showIdentityInProfile: true,
          shareIdentityWithCompanion: true,
          avatarPath: 'avatars/user_avatar_1.webp'
        }}
        onSave={onSave}
      />
    )

    fireEvent.click(screen.getByTestId('profile-edit-identity-btn'))
    expect(screen.getByTestId('profile-edit-modal-form')).toBeTruthy()

    const nicknameInput = screen.getByLabelText('昵称') as HTMLInputElement
    expect(nicknameInput.value).toBe('DemoUser')

    fireEvent.change(nicknameInput, { target: { value: '   ' } })
    fireEvent.click(screen.getByTestId('profile-edit-save-btn'))
    expect(screen.getByText('请输入昵称')).toBeTruthy()
    expect(onSave).not.toHaveBeenCalled()

    fireEvent.change(nicknameInput, { target: { value: '用户' } })
    fireEvent.click(screen.getByTestId('profile-edit-save-btn'))
    expect(screen.getByText('请设置您的专属称呼（不能为默认昵称）')).toBeTruthy()
    expect(onSave).not.toHaveBeenCalled()

    fireEvent.change(nicknameInput, { target: { value: '林知夏' } })
    fireEvent.click(screen.getByTestId('profile-gender-option-male'))

    const companionSwitch = screen.getByLabelText(
      '与 AI 伙伴对话时同步生日与性别'
    ) as HTMLInputElement
    fireEvent.click(companionSwitch)

    fireEvent.click(screen.getByTestId('profile-edit-save-btn'))

    await waitFor(() => {
      expect(onSave).toHaveBeenCalledTimes(1)
    })

    expect(onSave).toHaveBeenCalledWith({
      nickname: '林知夏',
      birthday: '2000-01-01',
      gender: 'male',
      customGender: null,
      showIdentityInProfile: true,
      shareIdentityWithCompanion: false,
      avatarPath: 'avatars/user_avatar_1.webp'
    })
  })
})
