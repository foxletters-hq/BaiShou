import React from 'react'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { DialogProvider } from '../../Dialog'
import { ProfileSettingsCard } from '../index'

vi.mock('react-i18next', async (importOriginal) => {
  const actual = await importOriginal<typeof import('react-i18next')>()
  return {
    ...actual,
    useTranslation: () => ({
      t: (_key: string, fallback?: string) => fallback ?? _key
    })
  }
})

describe('ProfileSettingsCard cloudAccountAvatar option', () => {
  afterEach(() => {
    cleanup()
  })

  it('hides cloud avatar option when not logged into Official Cloud', () => {
    const onSave = vi.fn()
    render(
      <DialogProvider>
        <ProfileSettingsCard
          profile={{ nickname: 'DemoUser', avatarPath: 'builtin-user:user-preset-6' }}
          onSave={onSave}
        />
      </DialogProvider>
    )

    fireEvent.click(screen.getByRole('button', { name: '更换头像' }))
    expect(screen.getByText('从本地上传')).toBeTruthy()
    expect(screen.getByText('选择内置头像')).toBeTruthy()
    expect(screen.queryByTestId('profile-use-cloud-avatar-btn')).toBeNull()
  })

  it('shows enabled cloud avatar option with thumbnail and invokes onUseCloudAvatar when logged in with cloud avatar', async () => {
    const onSave = vi.fn()
    const onUseCloudAvatar = vi.fn().mockResolvedValue(undefined)
    const cloudAvatarUrl =
      'data:image/webp;base64,UklGRh4AAABXRUJQVlA4TBEAAAAvAAAAAAfQ//73v/+BiOh/AAA='

    render(
      <DialogProvider>
        <ProfileSettingsCard
          profile={{ nickname: 'DemoUser', avatarPath: 'builtin-user:user-preset-6' }}
          onSave={onSave}
          cloudAccountAvatar={{
            isLoggedIn: true,
            avatarUrl: cloudAvatarUrl,
            accountName: 'demo@example.com',
            onUseCloudAvatar
          }}
        />
      </DialogProvider>
    )

    fireEvent.click(screen.getByRole('button', { name: '更换头像' }))

    const cloudBtn = screen.getByTestId('profile-use-cloud-avatar-btn') as HTMLButtonElement
    expect(cloudBtn.disabled).toBe(false)
    expect(screen.getByText('使用云账号头像')).toBeTruthy()
    expect(screen.getByText('demo@example.com')).toBeTruthy()

    const thumb = cloudBtn.querySelector('img')
    expect(thumb?.getAttribute('src')).toBe(cloudAvatarUrl)

    fireEvent.click(cloudBtn)
    await waitFor(() => {
      expect(onUseCloudAvatar).toHaveBeenCalledTimes(1)
    })
    expect(onSave).not.toHaveBeenCalled()
  })

  it('shows disabled state with clear hint when logged in without a cloud avatar set yet', () => {
    render(
      <DialogProvider>
        <ProfileSettingsCard
          profile={{ nickname: 'DemoUser', avatarPath: 'builtin-user:user-preset-6' }}
          onSave={vi.fn()}
          cloudAccountAvatar={{
            isLoggedIn: true,
            avatarUrl: null,
            accountName: 'demo@example.com'
          }}
        />
      </DialogProvider>
    )

    fireEvent.click(screen.getByRole('button', { name: '更换头像' }))

    const cloudBtn = screen.getByTestId('profile-use-cloud-avatar-btn') as HTMLButtonElement
    expect(cloudBtn.disabled).toBe(true)
    expect(screen.getByText('云账号暂未设置头像')).toBeTruthy()
  })
})
