import React from 'react'
import { describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import { IdentitySettingsCard } from '../IdentitySettingsCard'

describe('IdentitySettingsCard', () => {
  const profile = {
    nickname: 'DemoUser',
    avatarPath: '',
    activePersonaId: '默认身份卡',
    personas: {
      默认身份卡: { id: '默认身份卡', facts: {} }
    }
  }

  it('opens identity help modal when clicking ? icon without triggering onManageIdentity', () => {
    const onManageIdentity = vi.fn()
    render(<IdentitySettingsCard embedded profile={profile} onManageIdentity={onManageIdentity} />)

    const helpBtn = screen.getByRole('button', { name: /身份卡作用说明|identity_help_aria/i })
    fireEvent.mouseDown(helpBtn)
    fireEvent.click(helpBtn)

    expect(onManageIdentity).not.toHaveBeenCalled()
    expect(screen.getByText(/身份卡说明|identity_help_modal_title/)).toBeTruthy()
  })

  it('navigates to identity management when clicking the row body', () => {
    const onManageIdentity = vi.fn()
    const { container } = render(
      <IdentitySettingsCard embedded profile={profile} onManageIdentity={onManageIdentity} />
    )

    const row = container.querySelector('.settings-list-tile')
    expect(row).toBeTruthy()
    fireEvent.click(row!)

    expect(onManageIdentity).toHaveBeenCalledTimes(1)
  })
})
