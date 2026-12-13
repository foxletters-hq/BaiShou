import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  createMasterKeyEnvelope,
  getRootIncrementalSyncConfigPath,
  type S3SyncConfig
} from '@baishou/shared'

const { rootState } = vi.hoisted(() => ({
  rootState: { activeRoot: '' }
}))

vi.mock('electron', () => ({
  app: {
    isPackaged: false,
    getPath: () => os.tmpdir(),
    getVersion: () => '2.0.0'
  },
  safeStorage: {
    isEncryptionAvailable: () => false,
    encryptString: (s: string) => Buffer.from(s, 'utf8'),
    decryptString: (b: Buffer) => b.toString('utf8')
  },
  BrowserWindow: {
    getAllWindows: () => []
  }
}))

vi.mock('../desktop-diagnostic-log.service', () => ({
  appendDiagnosticLog: vi.fn()
}))

vi.mock('../../ipc/vault.ipc', () => ({
  pathService: {
    getRootDirectory: async () => rootState.activeRoot
  }
}))

vi.mock('../desktop-storage-directory.service', () => ({
  changeStorageRootDirectory: vi.fn(async (targetPath: string) => {
    rootState.activeRoot = targetPath
  }),
  pickStorageDirectory: vi.fn(async () => null)
}))

vi.mock('../../ipc/incremental-sync.ipc', () => ({
  resetSyncService: vi.fn()
}))

vi.mock('../../ipc/incremental-sync-service.factory', () => ({
  refreshActiveBaiShouCloudSyncServiceIfNeeded: vi.fn().mockResolvedValue(undefined)
}))

import { baishouCloudSessionStore } from '../baishou-cloud-session.store'
import { listDesktopCloudOrders } from '../../ipc/baishou-cloud-billing.helper'
import {
  inspectDesktopCloudWorkspaceBinding,
  resolveDesktopCloudWorkspaceSwitch
} from '../../ipc/baishou-cloud-account.helper'

describe('Desktop Official Cloud Logout DEK Purge, Sibling Workspace Switch & Compliance UI', () => {
  let tmpDir: string

  beforeEach(async () => {
    tmpDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'desktop-cloud-switch-'))
    baishouCloudSessionStore.setCustomStoreFilePathForTesting(
      path.join(tmpDir, 'baishou-cloud-session.enc.json')
    )
  })

  afterEach(async () => {
    baishouCloudSessionStore.setCustomStoreFilePathForTesting(null)
    await fs.promises.rm(tmpDir, { recursive: true, force: true }).catch(() => {})
  })

  it('purges cached dekHex and dekHexByScope by default on explicit logout', async () => {
    const created = await createMasterKeyEnvelope({ masterPassword: 'DesktopPassword!2026' })
    const userA = {
      id: 'usr_alice_a',
      email: 'user@example.com',
      nickname: 'Alice',
      avatarUrl: null,
      hasE2eeMasterKey: true
    }

    baishouCloudSessionStore.saveAuthSession({
      apiBaseUrl: 'https://sync.foxletters.com',
      accessToken: 'at_a',
      refreshToken: 'rt_a',
      user: userA
    })
    baishouCloudSessionStore.setDekHex(created.dekHex)
    expect(baishouCloudSessionStore.getSessionState().unlocked).toBe(true)

    baishouCloudSessionStore.clearAuth({ keepDek: false, purgeBoundDek: true })
    expect(baishouCloudSessionStore.getDekHex()).toBe('')

    const relogin = baishouCloudSessionStore.saveAuthSession({
      apiBaseUrl: 'https://sync.foxletters.com',
      accessToken: 'at_a2',
      refreshToken: 'rt_a2',
      user: userA
    })
    expect(relogin.unlocked).toBe(false)
    expect(baishouCloudSessionStore.getDekHex()).toBe('')
  })

  it('creates sibling storage folder on cross-account switch, switches back to historical folder, and supports keep-and-reset-baseline', async () => {
    const parentDir = path.join(tmpDir, 'ParentStorage')
    const initialRoot = path.join(parentDir, 'BaiShouData')
    rootState.activeRoot = initialRoot
    await fs.promises.mkdir(path.join(initialRoot, 'AliceVault', 'Journals'), { recursive: true })
    await fs.promises.mkdir(path.join(initialRoot, '.baishou'), { recursive: true })
    await fs.promises.writeFile(
      path.join(initialRoot, 'AliceVault', 'Journals', '2026-11-28.md'),
      '# Account A local note',
      'utf8'
    )
    await fs.promises.writeFile(
      getRootIncrementalSyncConfigPath(initialRoot),
      JSON.stringify(
        {
          enabled: true,
          target: 'baishou-cloud',
          cloudApiBaseUrl: 'https://sync.foxletters.com',
          cloudUserId: 'usr_account_a',
          path: ''
        } satisfies Partial<S3SyncConfig>,
        null,
        2
      ),
      'utf8'
    )

    const userA = {
      id: 'usr_account_a',
      email: 'user@example.com',
      nickname: 'Alice A',
      avatarUrl: null,
      hasE2eeMasterKey: true
    }
    const userB = {
      id: 'usr_account_b',
      email: 'alice.second@example.com',
      nickname: 'Alice B',
      avatarUrl: null,
      hasE2eeMasterKey: true
    }

    // 1. Account A binds initial root -> returns null (no switch needed)
    baishouCloudSessionStore.saveAuthSession({
      apiBaseUrl: 'https://sync.foxletters.com',
      accessToken: 'tok_a',
      refreshToken: 'ref_a',
      user: userA
    })
    expect(await inspectDesktopCloudWorkspaceBinding()).toBeNull()

    // 2. Account B logs in -> detects Account A's bound root and recommends sibling folder
    baishouCloudSessionStore.clearAuth({ keepDek: false, purgeBoundDek: true })
    baishouCloudSessionStore.saveAuthSession({
      apiBaseUrl: 'https://sync.foxletters.com',
      accessToken: 'tok_b',
      refreshToken: 'ref_b',
      user: userB
    })
    const promptB = await inspectDesktopCloudWorkspaceBinding()
    expect(promptB?.required).toBe(true)
    expect(promptB?.previousUserId).toBe('usr_account_a')
    expect(promptB?.targetMode).toBe('create-sibling')
    expect(promptB?.suggestedRootPath).toBe(path.join(parentDir, 'BaiShouData-alice-second'))

    // 3. Resolve with 'switch-directory' -> creates sibling directory and switches activeRoot
    const switchRes = await resolveDesktopCloudWorkspaceSwitch({ mode: 'switch-directory' })
    expect(switchRes.switched).toBe(true)
    expect(rootState.activeRoot).toBe(path.join(parentDir, 'BaiShouData-alice-second'))
    expect(fs.existsSync(rootState.activeRoot)).toBe(true)

    // 4. Account A logs back in -> recommends reusing historical BaiShouData directly
    baishouCloudSessionStore.clearAuth({ keepDek: false, purgeBoundDek: true })
    baishouCloudSessionStore.saveAuthSession({
      apiBaseUrl: 'https://sync.foxletters.com',
      accessToken: 'tok_a2',
      refreshToken: 'ref_a2',
      user: userA
    })
    const promptBackToA = await inspectDesktopCloudWorkspaceBinding()
    expect(promptBackToA?.required).toBe(true)
    expect(promptBackToA?.targetMode).toBe('existing-history')
    expect(promptBackToA?.suggestedRootPath).toBe(initialRoot)

    await resolveDesktopCloudWorkspaceSwitch({ mode: 'switch-directory' })
    expect(rootState.activeRoot).toBe(initialRoot)

    // 5. Secondary action 'keep-and-reset-baseline': clears .baishou sync baseline while keeping local journals
    await fs.promises.writeFile(
      path.join(initialRoot, '.baishou', 'last-remote-manifest.json'),
      '{"files":{}}',
      'utf8'
    )
    await fs.promises.writeFile(
      path.join(initialRoot, '.baishou', 'sync-storage-id.txt'),
      'baishou-cloud:https://sync.foxletters.com:usr_account_a:',
      'utf8'
    )
    baishouCloudSessionStore.saveAuthSession({
      apiBaseUrl: 'https://sync.foxletters.com',
      accessToken: 'tok_b2',
      refreshToken: 'ref_b2',
      user: userB
    })
    const keepRes = await resolveDesktopCloudWorkspaceSwitch({ mode: 'keep-and-reset-baseline' })
    expect(keepRes.switched).toBe(false)
    expect(fs.existsSync(path.join(initialRoot, '.baishou', 'last-remote-manifest.json'))).toBe(
      false
    )
    expect(fs.existsSync(path.join(initialRoot, '.baishou', 'sync-storage-id.txt'))).toBe(false)
    expect(fs.existsSync(path.join(initialRoot, 'AliceVault', 'Journals', '2026-11-28.md'))).toBe(
      true
    )
    const reboundCfg = JSON.parse(
      await fs.promises.readFile(getRootIncrementalSyncConfigPath(initialRoot), 'utf8')
    ) as S3SyncConfig
    expect(reboundCfg.cloudUserId).toBe('usr_account_b')
  })

  it('wires checkout refund notice (keeping desktop WeChat hint), 15-day deletion UI, and remote agreement fetch', () => {
    const rendererDir = path.resolve(
      __dirname,
      '../../../renderer/src/features/settings/official-cloud'
    )
    const ipcSrc = fs.readFileSync(
      path.resolve(__dirname, '../../ipc/baishou-cloud.ipc.ts'),
      'utf8'
    )
    const checkoutSrc = fs.readFileSync(
      path.join(rendererDir, 'OfficialCloudCheckoutModal.tsx'),
      'utf8'
    )
    const deletionSrc = fs.readFileSync(
      path.join(rendererDir, 'OfficialCloudAccountDeletionSection.tsx'),
      'utf8'
    )
    const agreementSrc = fs.readFileSync(
      path.join(rendererDir, 'OfficialCloudAgreementModal.tsx'),
      'utf8'
    )

    expect(ipcSrc).toContain('purgeBoundDek: options?.purgeBoundDek ?? true')
    expect(checkoutSrc).toContain('checkout_refund_policy_notice')
    expect(deletionSrc).toContain("'delete_account'")
    expect(deletionSrc).toContain('requestAccountDeletion')
    expect(deletionSrc).toContain('cancelAccountDeletion')
    expect(deletionSrc).toContain('account_delete_cancel_btn')
    expect(agreementSrc).toContain('getLegalAgreement')
    expect(agreementSrc).toContain('BAISHOU_CLOUD_USER_AGREEMENT_MARKDOWN')
  })

  it('hydrates remote GET /v1/billing/orders into empty desktop cache and falls back to local cache when offline', async () => {
    baishouCloudSessionStore.saveAuthSession({
      apiBaseUrl: 'https://sync.foxletters.com',
      accessToken: 'tok_orders',
      refreshToken: 'ref_orders',
      user: {
        id: 'usr_orders_1',
        email: 'user@example.com',
        nickname: 'Alice',
        avatarUrl: null,
        hasE2eeMasterKey: true
      }
    })
    expect(baishouCloudSessionStore.listOrderRecords()).toEqual([])

    const onlineSpy = vi.spyOn(baishouCloudSessionStore, 'createApiClient').mockReturnValue({
      listOrders: vi.fn().mockResolvedValue({
        orders: [
          {
            outTradeNo: 'ORD_CLOUD_DESK_1',
            planId: 'breeze_monthly',
            planName: '夏风 · Breeze（月付）',
            channel: 'alipay',
            amountCents: 1200,
            status: 'paid',
            paidAt: '2026-11-28T10:00:00.000Z',
            createdAt: '2026-11-28T09:59:00.000Z'
          }
        ]
      }),
      getOrderStatus: vi.fn()
    } as unknown as ReturnType<typeof baishouCloudSessionStore.createApiClient>)

    const pulled = await listDesktopCloudOrders()
    expect(pulled).toHaveLength(1)
    expect(pulled[0]?.outTradeNo).toBe('ORD_CLOUD_DESK_1')
    onlineSpy.mockRestore()

    const offlineSpy = vi.spyOn(baishouCloudSessionStore, 'createApiClient').mockReturnValue({
      listOrders: vi.fn().mockRejectedValue(new Error('network offline')),
      getOrderStatus: vi.fn()
    } as unknown as ReturnType<typeof baishouCloudSessionStore.createApiClient>)

    const fallback = await listDesktopCloudOrders()
    expect(fallback).toHaveLength(1)
    expect(fallback[0]?.outTradeNo).toBe('ORD_CLOUD_DESK_1')
    offlineSpy.mockRestore()
  })
})
