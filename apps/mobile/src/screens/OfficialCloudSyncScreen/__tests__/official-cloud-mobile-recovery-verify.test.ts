import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import type { TFunction } from 'i18next'
import { createMasterKeyEnvelope, formatRecoveryKey } from '@baishou/shared'
import { verifyAndReadMobileRecoveryKey } from '../official-cloud-mobile-recovery-verify.helper'

const mockT = ((_key: string, fallback?: string) => fallback ?? _key) as unknown as TFunction

describe('Mobile OfficialCloud recovery key secondary auth guard', () => {
  const sampleDekHex = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef'

  it('rejects reading recovery key when locked or without verification payload', async () => {
    const createApiClient = vi.fn()
    await expect(
      verifyAndReadMobileRecoveryKey({
        dekHex: '',
        payload: { mode: 'account_password', password: 'ValidPass#2026' },
        inMemoryEnvelope: null,
        getCachedEnvelope: () => null,
        setCachedEnvelope: vi.fn().mockResolvedValue(undefined),
        createApiClient,
        t: mockT
      })
    ).rejects.toThrow()

    await expect(
      verifyAndReadMobileRecoveryKey({
        dekHex: sampleDekHex,
        payload: undefined,
        inMemoryEnvelope: null,
        getCachedEnvelope: () => null,
        setCachedEnvelope: vi.fn().mockResolvedValue(undefined),
        createApiClient,
        t: mockT
      })
    ).rejects.toThrow()
    expect(createApiClient).not.toHaveBeenCalled()
  })

  it('verifies account login password and 6-digit email code via cloud verifyIdentity', async () => {
    const verifyIdentity = vi.fn().mockResolvedValue({ verified: true })
    const createApiClient = vi.fn(() => ({
      verifyIdentity,
      getKeyEnvelope: vi.fn()
    }))

    const byPassword = await verifyAndReadMobileRecoveryKey({
      dekHex: sampleDekHex,
      payload: { mode: 'account_password', password: 'AccountPass#2026' },
      inMemoryEnvelope: null,
      getCachedEnvelope: () => null,
      setCachedEnvelope: vi.fn().mockResolvedValue(undefined),
      createApiClient,
      t: mockT
    })
    expect(verifyIdentity).toHaveBeenCalledWith({
      mode: 'password',
      password: 'AccountPass#2026'
    })
    expect(byPassword).toBe(formatRecoveryKey(sampleDekHex))

    const byCode = await verifyAndReadMobileRecoveryKey({
      dekHex: sampleDekHex,
      payload: { mode: 'email_code', code: ' 123456 ' },
      inMemoryEnvelope: null,
      getCachedEnvelope: () => null,
      setCachedEnvelope: vi.fn().mockResolvedValue(undefined),
      createApiClient,
      t: mockT
    })
    expect(verifyIdentity).toHaveBeenCalledWith({ mode: 'code', code: '123456' })
    expect(byCode).toBe(formatRecoveryKey(sampleDekHex))
  })

  it('verifies sync master password offline using cached key envelope when network fails', async () => {
    const created = await createMasterKeyEnvelope({ masterPassword: 'MobileMaster#2026' })
    const cachedEnvelope = {
      ...created.request,
      keyVersion: 1,
      updatedAt: '2026-12-05T08:00:00.000Z'
    }
    const createApiClient = vi.fn(() => ({
      verifyIdentity: vi.fn(),
      getKeyEnvelope: vi.fn().mockRejectedValue(new Error('NETWORK_UNREACHABLE'))
    }))

    const recovery = await verifyAndReadMobileRecoveryKey({
      dekHex: created.dekHex,
      payload: { mode: 'master_password', masterPassword: 'MobileMaster#2026' },
      inMemoryEnvelope: null,
      getCachedEnvelope: () => cachedEnvelope,
      setCachedEnvelope: vi.fn().mockResolvedValue(undefined),
      createApiClient,
      t: mockT
    })
    expect(recovery).toBe(created.recoveryKey)

    await expect(
      verifyAndReadMobileRecoveryKey({
        dekHex: created.dekHex,
        payload: { mode: 'master_password', masterPassword: 'WrongMaster#2026' },
        inMemoryEnvelope: null,
        getCachedEnvelope: () => cachedEnvelope,
        setCachedEnvelope: vi.fn().mockResolvedValue(undefined),
        createApiClient,
        t: mockT
      })
    ).rejects.toThrow()
  })

  it('wires OfficialCloudMobileKeyCard and Modal to require verification on view while keeping first setup direct', () => {
    const dir = join(__dirname, '..')
    const cardSrc = readFileSync(join(dir, 'OfficialCloudMobileKeyCard.tsx'), 'utf8')
    const modalSrc = readFileSync(join(dir, 'OfficialCloudMobileKeyModal.tsx'), 'utf8')
    const verifyViewSrc = readFileSync(
      join(dir, 'OfficialCloudMobileRecoveryVerifyView.tsx'),
      'utf8'
    )

    expect(cardSrc).toContain("openModal('recovery', null, 'view')")
    expect(cardSrc).not.toContain('formatRecoveryKey(curDek)')
    expect(cardSrc).toContain('setGeneratedRecovery(created.recoveryKey)')
    expect(modalSrc).toContain('<OfficialCloudMobileRecoveryVerifyView')
    expect(verifyViewSrc).toContain('<SegmentedControl<VerifyPrimaryTab>')
    expect(verifyViewSrc).toContain('recovery_verify_tab_account')
    expect(verifyViewSrc).toContain('recovery_verify_tab_master')
  })
})
