import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { IFileSystem } from '@baishou/core-mobile'
import {
  createMasterKeyEnvelope,
  getRootIncrementalSyncConfigPath,
  type S3SyncConfig
} from '@baishou/shared'

const memStorage = new Map<string, string>()

vi.mock('react-native', () => ({
  Platform: { OS: 'android' }
}))

vi.mock('@react-native-async-storage/async-storage', () => ({
  default: {
    getItem: vi.fn(async (k: string) => memStorage.get(k) ?? null),
    setItem: vi.fn(async (k: string, v: string) => {
      memStorage.set(k, v)
    }),
    removeItem: vi.fn(async (k: string) => {
      memStorage.delete(k)
    })
  }
}))

vi.mock('expo-file-system/legacy', () => ({
  documentDirectory: 'file:///data/user/0/app.baishou/files/'
}))

vi.mock('../pick-directory.service', () => ({
  pickUserDirectory: vi.fn(async () => ({ status: 'unavailable' as const }))
}))

vi.mock('@baishou/ui/native', () => ({
  launchAvatarImageLibraryAsync: vi.fn(),
  requestAvatarLibraryPermission: vi.fn()
}))

import { resetWrapKeyCacheForTesting } from '../mobile-baishou-cloud-session.cipher'
import { listAndReconcileMobileCloudOrders } from '../mobile-baishou-cloud-billing.helper'
import { mobileBaiShouCloudSessionStore } from '../mobile-baishou-cloud-session.store'
import {
  inspectMobileCloudWorkspaceBinding,
  resolveMobileCloudWorkspaceSwitch
} from '../mobile-baishou-cloud-workspace.service'
import { performMobileCloudLogoutCleanup } from '../../screens/OfficialCloudSyncScreen/official-cloud-mobile.utils'

const here = dirname(fileURLToPath(import.meta.url))
const screenDir = join(here, '../../screens/OfficialCloudSyncScreen')

describe('Mobile Official Cloud Logout DEK Purge, Sibling Workspace Switch & Compliance UI', () => {
  beforeEach(async () => {
    memStorage.clear()
    resetWrapKeyCacheForTesting()
    mobileBaiShouCloudSessionStore.resetCacheForTesting()
  })

  it('purges cached dekHex and dekHexByScope by default when performMobileCloudLogoutCleanup runs', async () => {
    const created = await createMasterKeyEnvelope({ masterPassword: 'MobilePassword!2026' })
    const userA = {
      id: 'usr_mob_alice',
      email: 'user@example.com',
      nickname: 'Alice',
      avatarUrl: null,
      hasE2eeMasterKey: true
    }
    await mobileBaiShouCloudSessionStore.saveAuthSession({
      apiBaseUrl: 'https://sync.foxletters.com',
      accessToken: 'mob_at_1',
      refreshToken: 'mob_rt_1',
      user: userA
    })
    await mobileBaiShouCloudSessionStore.setDekHex(created.dekHex)
    expect((await mobileBaiShouCloudSessionStore.getSessionState()).unlocked).toBe(true)

    const cleared = await performMobileCloudLogoutCleanup({
      store: mobileBaiShouCloudSessionStore,
      apiBaseUrl: 'https://sync.foxletters.com',
      isOnline: false,
      syncCfg: {
        enabled: true,
        target: 'baishou-cloud',
        endpoint: '',
        cloudApiBaseUrl: 'https://sync.foxletters.com',
        cloudUserId: 'usr_mob_alice',
        bucket: '',
        region: 'auto',
        accessKey: '',
        secretKey: '',
        path: ''
      },
      refreshConfigured: vi.fn().mockResolvedValue(undefined)
    })
    expect(cleared.loggedIn).toBe(false)
    expect(cleared.unlocked).toBe(false)

    const relogin = await mobileBaiShouCloudSessionStore.saveAuthSession({
      apiBaseUrl: 'https://sync.foxletters.com',
      accessToken: 'mob_at_2',
      refreshToken: 'mob_rt_2',
      user: userA
    })
    expect(relogin.unlocked).toBe(false)
  })

  it('switches mobile storage root via sibling folder, reuses historical folder, and resets baseline on keep-and-reset-baseline', async () => {
    const initialRoot = '/storage/emulated/0/BaiShou'
    const dirs = new Set<string>([initialRoot, `${initialRoot}/.baishou`])
    const files = new Map<string, string>([
      [`${initialRoot}/VaultA/note.md`, '# Local journal'],
      [`${initialRoot}/.baishou/last-remote-manifest.json`, '{}'],
      [
        `${initialRoot}/.baishou/sync-storage-id.txt`,
        'baishou-cloud:https://sync.foxletters.com:usr_mob_a:'
      ],
      [
        getRootIncrementalSyncConfigPath(initialRoot),
        JSON.stringify({
          enabled: true,
          target: 'baishou-cloud',
          cloudApiBaseUrl: 'https://sync.foxletters.com',
          cloudUserId: 'usr_mob_a',
          path: ''
        })
      ]
    ])
    let currentRoot = initialRoot
    let currentCfg: S3SyncConfig = {
      enabled: true,
      target: 'baishou-cloud',
      endpoint: '',
      cloudApiBaseUrl: 'https://sync.foxletters.com',
      cloudUserId: 'usr_mob_a',
      bucket: '',
      region: 'auto',
      accessKey: '',
      secretKey: '',
      path: ''
    }

    const fileSystem = {
      exists: vi.fn(async (p: string) => dirs.has(p) || files.has(p)),
      mkdir: vi.fn(async (p: string) => {
        dirs.add(p)
      }),
      unlink: vi.fn(async (p: string) => {
        files.delete(p)
      }),
      writeFile: vi.fn(async (p: string, content: string) => {
        files.set(p, content)
      }),
      readFile: vi.fn(async (p: string) => {
        const val = files.get(p)
        if (val === undefined) throw new Error('ENOENT')
        return val
      })
    } as unknown as IFileSystem

    const pathService = {
      getRootDirectory: vi.fn(async () => currentRoot),
      updateRootDirectory: vi.fn(async (next: string) => {
        currentRoot = next
      })
    }

    const syncService = {
      getConfig: vi.fn(async () => currentCfg),
      saveConfig: vi.fn(async (next: Partial<S3SyncConfig>) => {
        currentCfg = { ...currentCfg, ...next }
      })
    }

    const userA = {
      id: 'usr_mob_a',
      email: 'user@example.com',
      nickname: 'Alice A',
      avatarUrl: null,
      hasE2eeMasterKey: true
    }
    const userB = {
      id: 'usr_mob_b',
      email: 'alice.mobile@example.com',
      nickname: 'Alice B',
      avatarUrl: null,
      hasE2eeMasterKey: true
    }

    // 1. Bind Account A -> null
    await mobileBaiShouCloudSessionStore.saveAuthSession({
      apiBaseUrl: 'https://sync.foxletters.com',
      accessToken: 'at_a',
      refreshToken: 'rt_a',
      user: userA
    })
    expect(
      await inspectMobileCloudWorkspaceBinding({ pathService, fileSystem, syncService })
    ).toBeNull()

    // 2. Switch to Account B -> creates sibling directory /storage/emulated/0/BaiShou-alice-mobile
    await mobileBaiShouCloudSessionStore.saveAuthSession({
      apiBaseUrl: 'https://sync.foxletters.com',
      accessToken: 'at_b',
      refreshToken: 'rt_b',
      user: userB
    })
    const promptB = await inspectMobileCloudWorkspaceBinding({
      pathService,
      fileSystem,
      syncService
    })
    expect(promptB?.required).toBe(true)
    expect(promptB?.targetMode).toBe('create-sibling')
    expect(promptB?.suggestedRootPath).toBe('/storage/emulated/0/BaiShou-alice-mobile')

    const retryStorageSetup = vi.fn().mockResolvedValue(true)
    const switchRes = await resolveMobileCloudWorkspaceSwitch(
      { pathService, fileSystem, syncService, retryStorageSetup },
      'switch-directory'
    )
    expect(switchRes.switched).toBe(true)
    expect(switchRes.rootPath).toBe('/storage/emulated/0/BaiShou-alice-mobile')
    expect(currentRoot).toBe('/storage/emulated/0/BaiShou-alice-mobile')
    expect(retryStorageSetup).toHaveBeenCalledTimes(1)

    // 3. Switch back to Account A -> reuses existing /storage/emulated/0/BaiShou
    await mobileBaiShouCloudSessionStore.saveAuthSession({
      apiBaseUrl: 'https://sync.foxletters.com',
      accessToken: 'at_a2',
      refreshToken: 'rt_a2',
      user: userA
    })
    const promptBackA = await inspectMobileCloudWorkspaceBinding({
      pathService,
      fileSystem,
      syncService
    })
    expect(promptBackA?.targetMode).toBe('existing-history')
    expect(promptBackA?.suggestedRootPath).toBe(initialRoot)

    await resolveMobileCloudWorkspaceSwitch(
      { pathService, fileSystem, syncService, retryStorageSetup },
      'switch-directory'
    )
    expect(currentRoot).toBe(initialRoot)

    // 4. Secondary option 'keep-and-reset-baseline' clears .baishou baseline files while keeping VaultA/note.md
    await mobileBaiShouCloudSessionStore.saveAuthSession({
      apiBaseUrl: 'https://sync.foxletters.com',
      accessToken: 'at_b2',
      refreshToken: 'rt_b2',
      user: userB
    })
    await resolveMobileCloudWorkspaceSwitch(
      { pathService, fileSystem, syncService, retryStorageSetup },
      'keep-and-reset-baseline'
    )
    expect(files.has(`${initialRoot}/.baishou/last-remote-manifest.json`)).toBe(false)
    expect(files.has(`${initialRoot}/.baishou/sync-storage-id.txt`)).toBe(false)
    expect(files.has(`${initialRoot}/VaultA/note.md`)).toBe(true)
    const diskCfg = JSON.parse(
      files.get(getRootIncrementalSyncConfigPath(initialRoot))!
    ) as S3SyncConfig
    expect(diskCfg.cloudUserId).toBe('usr_mob_b')
  })

  it('wires mobile checkout refund notice, 15-day account deletion UI, and remote agreement fetch', () => {
    const checkoutSrc = readFileSync(
      join(screenDir, 'OfficialCloudMobileCheckoutModal.tsx'),
      'utf8'
    )
    const deletionSrc = readFileSync(
      join(screenDir, 'OfficialCloudMobileDeletionSection.tsx'),
      'utf8'
    )
    const agreementSrc = readFileSync(
      join(screenDir, 'OfficialCloudMobileAgreementModal.tsx'),
      'utf8'
    )
    const accountCardSrc = readFileSync(
      join(screenDir, 'OfficialCloudMobileAccountCard.tsx'),
      'utf8'
    )

    expect(checkoutSrc).toContain('checkout_mobile_wechat_desktop_hint')
    expect(checkoutSrc).toContain('checkout_refund_policy_notice')
    expect(accountCardSrc).toContain('<OfficialCloudMobileDeletionSection')
    expect(deletionSrc).toContain("'delete_account'")
    expect(deletionSrc).toContain('requestAccountDeletion')
    expect(deletionSrc).toContain('cancelAccountDeletion')
    expect(deletionSrc).toContain('account_delete_cancel_btn')
    expect(deletionSrc).toContain('key="deletion-cooling-banner"')
    expect(deletionSrc).toContain('key="deletion-entry-footer"')
    expect(deletionSrc).toContain('styles.coolingActions')
    expect(agreementSrc).toContain('getLegalAgreement')
    expect(agreementSrc).toContain('BAISHOU_CLOUD_USER_AGREEMENT_MARKDOWN')
  })

  it('pulls remote GET /v1/billing/orders on fresh mobile device and falls back to local cache when offline', async () => {
    await mobileBaiShouCloudSessionStore.saveAuthSession({
      apiBaseUrl: 'https://sync.foxletters.com',
      accessToken: 'mob_tok_orders',
      refreshToken: 'mob_ref_orders',
      user: {
        id: 'usr_mob_orders',
        email: 'user@example.com',
        nickname: 'Alice',
        avatarUrl: null,
        hasE2eeMasterKey: true
      }
    })
    expect(await mobileBaiShouCloudSessionStore.listOrderRecords()).toEqual([])

    const onlineSpy = vi.spyOn(mobileBaiShouCloudSessionStore, 'createApiClient').mockReturnValue({
      listOrders: vi.fn().mockResolvedValue({
        orders: [
          {
            outTradeNo: 'ORD_CLOUD_MOB_1',
            planId: 'sakura_yearly',
            planName: '春樱 · Sakura（年付）',
            channel: 'wechat',
            amountCents: 5200,
            status: 'paid',
            paidAt: '2026-11-28T11:00:00.000Z',
            createdAt: '2026-11-28T10:58:00.000Z'
          }
        ]
      }),
      getOrderStatus: vi.fn()
    } as unknown as ReturnType<typeof mobileBaiShouCloudSessionStore.createApiClient>)

    const first = await listAndReconcileMobileCloudOrders()
    expect(first.orders).toHaveLength(1)
    expect(first.orders[0]?.outTradeNo).toBe('ORD_CLOUD_MOB_1')
    onlineSpy.mockRestore()

    const offlineSpy = vi.spyOn(mobileBaiShouCloudSessionStore, 'createApiClient').mockReturnValue({
      listOrders: vi.fn().mockRejectedValue(new Error('offline')),
      getOrderStatus: vi.fn()
    } as unknown as ReturnType<typeof mobileBaiShouCloudSessionStore.createApiClient>)

    const cached = await listAndReconcileMobileCloudOrders()
    expect(cached.orders).toHaveLength(1)
    expect(cached.orders[0]?.outTradeNo).toBe('ORD_CLOUD_MOB_1')
    offlineSpy.mockRestore()
  })
})
