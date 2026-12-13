import * as crypto from 'node:crypto'
import * as fs from 'node:fs'
import * as path from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import {
  applyWorkspaceBindingSnapshot,
  BaiShouCloudApiClient,
  buildSiblingStorageRootPath,
  clearStaleWorkspaceUserBindings,
  computeBaiShouCloudKeyedContentHash,
  computeManifestDivergencePercent,
  createEmptySyncManifest,
  DEFAULT_BAISHOU_CLOUD_USER_AGREEMENT_VERSION,
  deriveBaiShouCloudAccountFolderSuffix,
  evaluateBaiShouCloudWorkspaceSwitch,
  extractCloudUserIdFromStorageId,
  finalizeIncrementalSyncManifest,
  getIncrementalSyncStorageId,
  getLegacyUserlessBaiShouCloudStorageId,
  inspectDeletePropagationBlock,
  isCompatibleIncrementalSyncStorageId,
  projectSyncManifestToBaiShouCloudKeyedHashes,
  resolveWorkspaceSwitchErrorI18nKey,
  threeWayMerge,
  type BaiShouCloudWorkspaceBindingSnapshot,
  type S3SyncConfig
} from '../../index.sync'

describe('BaiShou Cloud DEK-keyed HMAC-SHA256, Workspace Switch & Legal API Contracts', () => {
  const dekA = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef'
  const dekB = 'fedcba9876543210fedcba9876543210fedcba9876543210fedcba9876543210'

  it('matches Node crypto.createHmac("sha256") 100% across diverse plaintext MD5 vectors and isolates different DEKs', () => {
    const samples = [
      '',
      'a',
      'Alice journal entry 2026-11-28',
      'x'.repeat(2048),
      JSON.stringify({ author: 'Alice', ip: '192.0.2.1', email: 'user@example.com' })
    ]

    for (const text of samples) {
      const md5Lower = crypto.createHash('md5').update(text, 'utf8').digest('hex')
      const nodeHmacA = crypto
        .createHmac('sha256', Buffer.from(dekA, 'hex'))
        .update(md5Lower, 'utf8')
        .digest('hex')
      const nodeHmacB = crypto
        .createHmac('sha256', Buffer.from(dekB, 'hex'))
        .update(md5Lower, 'utf8')
        .digest('hex')

      const pureA = computeBaiShouCloudKeyedContentHash(dekA, md5Lower)
      const pureUpperInput = computeBaiShouCloudKeyedContentHash(
        dekA.toUpperCase(),
        md5Lower.toUpperCase()
      )
      const pureB = computeBaiShouCloudKeyedContentHash(dekB, md5Lower)

      expect(pureA).toBe(nodeHmacA)
      expect(pureUpperInput).toBe(nodeHmacA)
      expect(pureB).toBe(nodeHmacB)
      expect(pureA).toHaveLength(64)
      expect(pureA).not.toBe(md5Lower)
      expect(pureA).not.toBe(pureB)
    }
  })

  it('keeps threeWayMerge, divergence check, delete guard and finalizeIncrementalSyncManifest consistent across legacy 32-char MD5 and 64-char keyed hashes', () => {
    const md5One = crypto.createHash('md5').update('doc-1').digest('hex')
    const md5Two = crypto.createHash('md5').update('doc-2').digest('hex')
    const keyedOne = computeBaiShouCloudKeyedContentHash(dekA, md5One)
    const keyedTwo = computeBaiShouCloudKeyedContentHash(dekA, md5Two)

    const localRaw = createEmptySyncManifest('dev-local')
    localRaw.files['Vault/Journals/1.md'] = { hash: md5One, size: 5, lastModified: 1000 }
    localRaw.files['Vault/Journals/2.md'] = { hash: md5Two, size: 5, lastModified: 2000 }

    const ancestorLegacy = createEmptySyncManifest('dev-local')
    ancestorLegacy.files['Vault/Journals/1.md'] = { hash: md5One, size: 5, lastModified: 1000 }
    ancestorLegacy.files['Vault/Journals/2.md'] = { hash: md5Two, size: 5, lastModified: 2000 }

    const remoteMixed = createEmptySyncManifest('dev-remote')
    remoteMixed.files['Vault/Journals/1.md'] = {
      hash: md5One, // legacy 32-char MD5 on server
      size: 5,
      lastModified: 1000,
      revision: 1
    }
    remoteMixed.files['Vault/Journals/2.md'] = {
      hash: keyedTwo, // newly uploaded 64-char keyed hash on server
      size: 5,
      lastModified: 2000,
      revision: 2
    }

    const localProjected = projectSyncManifestToBaiShouCloudKeyedHashes(localRaw, dekA)
    const ancestorProjected = projectSyncManifestToBaiShouCloudKeyedHashes(ancestorLegacy, dekA)
    const remoteProjected = projectSyncManifestToBaiShouCloudKeyedHashes(remoteMixed, dekA)

    const decisions = threeWayMerge(localProjected, remoteProjected, ancestorProjected)
    expect(decisions.filter((d) => d.type !== 'skip')).toEqual([])
    expect(computeManifestDivergencePercent(localProjected, remoteProjected)).toBe(0)
    expect(
      inspectDeletePropagationBlock(decisions, localProjected, remoteProjected, ancestorProjected)
    ).toBeNull()

    const finalized = finalizeIncrementalSyncManifest({
      scanned: localProjected,
      baselineRemote: remoteProjected,
      decisions,
      deviceId: 'dev-local'
    })
    expect(finalized.files['Vault/Journals/1.md']?.hash).toBe(keyedOne)
    expect(finalized.files['Vault/Journals/2.md']?.hash).toBe(keyedTwo)
  })

  it('scopes getIncrementalSyncStorageId by cloudUserId while preserving smooth legacy upgrade for same owner', () => {
    const legacyCfg: S3SyncConfig = {
      enabled: true,
      target: 'baishou-cloud',
      endpoint: '',
      cloudApiBaseUrl: 'https://sync.foxletters.com',
      bucket: '',
      region: 'auto',
      accessKey: '',
      secretKey: '',
      path: ''
    }
    const userACfg: S3SyncConfig = { ...legacyCfg, cloudUserId: 'usr_alice_01' }
    const userBCfg: S3SyncConfig = { ...legacyCfg, cloudUserId: 'usr_alice_02' }

    const legacyId = getLegacyUserlessBaiShouCloudStorageId(userACfg)
    const idA = getIncrementalSyncStorageId(userACfg)
    const idB = getIncrementalSyncStorageId(userBCfg)

    expect(legacyId).toBe('baishou-cloud:https://sync.foxletters.com:backup_sync/')
    expect(idA).toBe('baishou-cloud:https://sync.foxletters.com:usr_alice_01:backup_sync/')
    expect(idB).toBe('baishou-cloud:https://sync.foxletters.com:usr_alice_02:backup_sync/')
    expect(extractCloudUserIdFromStorageId(idA, 'https://sync.foxletters.com')).toBe('usr_alice_01')
    expect(extractCloudUserIdFromStorageId(legacyId, 'https://sync.foxletters.com')).toBeNull()

    expect(isCompatibleIncrementalSyncStorageId(legacyId, userACfg)).toBe(true)
    expect(isCompatibleIncrementalSyncStorageId(idA, userACfg)).toBe(true)
    expect(isCompatibleIncrementalSyncStorageId(idA, userBCfg)).toBe(false)
  })

  it('derives sibling storage paths and evaluates multi-account workspace switch with historical reuse & SAF fallback', () => {
    expect(deriveBaiShouCloudAccountFolderSuffix('user@example.com', 'usr_12345678')).toBe('user')
    expect(
      buildSiblingStorageRootPath('D:\\BaiShouData\\AliceVault', 'user@example.com', 'u1')
    ).toBe('D:\\BaiShouData\\AliceVault-user')
    expect(
      buildSiblingStorageRootPath('/Users/Alice/BaiShou', 'alice+work@example.com', 'u2')
    ).toBe('/Users/Alice/BaiShou-alice-work')
    expect(
      buildSiblingStorageRootPath(
        'content://com.android.externalstorage.documents/tree/primary%3ABaiShou',
        'user@example.com',
        'u3'
      )
    ).toBeNull()

    const rootOwners = {
      '/data/BaiShou': { userId: 'u_a', email: 'user@example.com' }
    }

    // Same user -> returns null (no switch needed)
    expect(
      evaluateBaiShouCloudWorkspaceSwitch({
        currentRootPath: '/data/BaiShou',
        currentUser: { id: 'u_a', email: 'user@example.com' },
        rootOwnersByPath: rootOwners,
        workspacesByUserId: {}
      })
    ).toBeNull()

    // Account B has existing directory -> switch back directly without creating new folder
    const reuseRes = evaluateBaiShouCloudWorkspaceSwitch({
      currentRootPath: '/data/BaiShou',
      currentUser: { id: 'u_b', email: 'alice@example.com' },
      rootOwnersByPath: rootOwners,
      workspacesByUserId: {
        u_b: { rootPath: '/data/BaiShou-alice', email: 'alice@example.com' }
      },
      historicalRootExists: true
    })
    expect(reuseRes).toMatchObject({
      required: true,
      targetMode: 'existing-history',
      suggestedRootPath: '/data/BaiShou-alice'
    })

    // Account B has no existing directory -> create sibling directory
    const siblingRes = evaluateBaiShouCloudWorkspaceSwitch({
      currentRootPath: '/data/BaiShou',
      currentUser: { id: 'u_b', email: 'alice@example.com' },
      rootOwnersByPath: rootOwners,
      workspacesByUserId: {}
    })
    expect(siblingRes).toMatchObject({
      required: true,
      targetMode: 'create-sibling',
      suggestedRootPath: '/data/BaiShou-alice'
    })

    // Android SAF content:// without sibling capability -> fallback to app accessible sibling dir
    const safRes = evaluateBaiShouCloudWorkspaceSwitch({
      currentRootPath: 'content://com.android.externalstorage.documents/tree/primary%3ABaiShou',
      currentUser: { id: 'u_b', email: 'alice@example.com' },
      rootOwnersByPath: {
        'content://com.android.externalstorage.documents/tree/primary%3ABaiShou': {
          userId: 'u_a',
          email: 'user@example.com'
        }
      },
      workspacesByUserId: {},
      fallbackSiblingRootPath: '/data/user/0/app.baishou/files/BaiShou-alice'
    })
    expect(safRes).toMatchObject({
      required: true,
      targetMode: 'create-sibling',
      suggestedRootPath: '/data/user/0/app.baishou/files/BaiShou-alice'
    })
  })

  it('prevents cross-account directory mixing on A -> B(keep-and-reset-baseline) -> C -> A and clears stale user bindings', () => {
    const uA = { id: 'u_a', email: 'alice@example.com' }
    const uB = { id: 'u_b', email: 'bob@example.com' }
    const uC = { id: 'u_c', email: 'charlie@example.com' }
    const d0 = '/data/BaiShouData'
    const bind = (s: BaiShouCloudWorkspaceBindingSnapshot, rootPath: string, u: typeof uA) =>
      applyWorkspaceBindingSnapshot(s, rootPath, u, { nowIso: '2026-11-29T00:00:00.000Z' })
    const sw = evaluateBaiShouCloudWorkspaceSwitch

    // 1. 旧版脏数据防御：u_a 仍指向 d0，但 rootOwnersByPath 已属 u_b -> 忽略过期指针
    expect(
      sw({
        currentRootPath: `${d0}-charlie`,
        currentUser: uA,
        rootOwnersByPath: {
          [d0]: { userId: uB.id, email: uB.email },
          [`${d0}-charlie`]: { userId: uC.id, email: uC.email }
        },
        workspacesByUserId: {
          u_a: { rootPath: d0, email: uA.email },
          u_b: { rootPath: d0, email: uB.email },
          u_c: { rootPath: `${d0}-charlie`, email: uC.email }
        },
        historicalRootExists: true
      })
    ).toMatchObject({ targetMode: 'create-sibling', suggestedRootPath: `${d0}-alice` })

    // 2. 完整链路 A -> B(keep-and-reset-baseline) -> C -> A
    let state = bind({ workspacesByUserId: {}, rootOwnersByPath: {} }, d0, uA)!
    expect(bind(state, d0, uA)).toBeNull()
    state = bind(state, d0, uB)!
    expect(state.workspacesByUserId.u_a).toBeUndefined()
    expect(state.rootOwnersByPath[d0]?.userId).toBe('u_b')

    const promptC = sw({ currentRootPath: d0, currentUser: uC, ...state })
    expect(promptC?.suggestedRootPath).toBe(`${d0}-charlie`)
    state = bind(state, promptC!.suggestedRootPath, uC)!
    expect(
      sw({
        currentRootPath: `${d0}-charlie`,
        currentUser: uA,
        ...state,
        historicalRootExists: true
      })
    ).toMatchObject({ targetMode: 'create-sibling', suggestedRootPath: `${d0}-alice` })

    // 3. 跨分隔符/盘符大小写清理与自愈
    const winRoot = 'D:\\BaiShouData'
    const cleaned = clearStaleWorkspaceUserBindings(
      {
        u_a: { rootPath: `${winRoot}\\`, email: uA.email },
        u_b: { rootPath: 'd:/BaiShouData', email: uB.email },
        u_c: { rootPath: `${winRoot}-charlie`, email: uC.email }
      },
      winRoot,
      'u_b'
    )
    expect(cleaned.removedUserIds).toEqual(['u_a'])
    expect(cleaned.workspacesByUserId.u_a).toBeUndefined()
    expect(cleaned.workspacesByUserId.u_c?.rootPath).toBe(`${winRoot}-charlie`)

    const healed = bind(
      {
        workspacesByUserId: {
          u_a: { rootPath: `${winRoot}\\`, email: uA.email },
          u_b: { rootPath: winRoot, email: uB.email }
        },
        rootOwnersByPath: {
          [`${winRoot}\\`]: { userId: uB.id, email: uB.email },
          'd:/BaiShouData': { userId: uB.id, email: uB.email }
        }
      },
      winRoot,
      uB
    )
    expect(healed?.workspacesByUserId.u_a).toBeUndefined()
    expect(Object.keys(healed!.rootOwnersByPath)).toEqual(['d:/BaiShouData'])
  })

  it('prevents sibling folder name snowballing across A -> B -> C -> D and avoids collisions with rootOwnersByPath', () => {
    const d0 = '/data/BaiShouData'
    const sw = evaluateBaiShouCloudWorkspaceSwitch
    let state: BaiShouCloudWorkspaceBindingSnapshot = {
      workspacesByUserId: {},
      rootOwnersByPath: {}
    }
    let cur = d0
    state = applyWorkspaceBindingSnapshot(state, cur, { id: 'u_a', email: 'alice@example.com' })!
    for (const step of [
      { id: 'u_b', email: 'bob@example.com', expected: `${d0}-bob` },
      { id: 'u_c', email: 'charlie@example.com', expected: `${d0}-charlie` },
      { id: 'u_d', email: 'dave@example.com', expected: `${d0}-dave` }
    ]) {
      const p = sw({ currentRootPath: cur, currentUser: step, ...state })
      expect(p).toMatchObject({ targetMode: 'create-sibling', suggestedRootPath: step.expected })
      cur = p!.suggestedRootPath
      state = applyWorkspaceBindingSnapshot(state, cur, step)!
    }

    const bob = { email: 'bob@example.com', userId: 'u_b' }
    const ch = { email: 'charlie@example.com', userId: 'u_c' }
    const toC = (r: string, o: Parameters<typeof buildSiblingStorageRootPath>[3]) =>
      buildSiblingStorageRootPath(r, ch.email, ch.userId, o)
    const toD = (r: string, o: Parameters<typeof buildSiblingStorageRootPath>[3]) =>
      buildSiblingStorageRootPath(r, 'dave@example.com', 'u_d', o)
    const fb = 'file:///data/user/0/app.baishou/files/BaiShou'
    const bobId = { email: bob.email, userId: 'id_usr999' }
    const occBob = { previousAccount: ch, occupiedPaths: [d0, `${d0}-bob`] }
    const occWork = { previousAccount: ch, occupiedPaths: [d0, `${d0}-Work`] }

    expect(toC('D:\\BaiShou\\V-bob', { previousAccount: bob })).toBe('D:\\BaiShou\\V-charlie')
    expect(toC(`${fb}-bob`, { previousAccount: bob })).toBe(`${fb}-charlie`)
    expect(toC(`${d0}-bob-usr999`, { previousAccount: bobId })).toBe(`${d0}-charlie`)
    expect(toC(`${d0}-bob-2`, { knownOwnerSuffixes: ['bob'] })).toBe(`${d0}-charlie`)
    expect(toD(`${d0}-bob-charlie`, { knownAccounts: [bob, ch] })).toBe(`${d0}-dave`)
    expect(toD(`${d0}-custom`, { baseRootPath: d0 })).toBe(`${d0}-dave`)
    expect(toD(`${d0}-bob`, occBob)).toBe(`${d0}-dave`)
    expect(toD(`${d0}-Work`, occWork)).toBe(`${d0}-Work-dave`)

    // occupiedPaths 纳入 rootOwnersByPath（含 SAF fallback 避让）
    const safUri = 'content://com.android.externalstorage.documents/tree/primary%3ABaiShou'
    const appFb = '/data/user/0/app.baishou/files/BaiShou-alice'
    const ownerCollision = sw({
      currentRootPath: `${d0}-bob`,
      currentUser: { id: 'usr_a99999', email: 'alice@example.com' },
      rootOwnersByPath: {
        [d0]: { userId: 'u_old', email: 'legacy@example.com' },
        [`${d0}-alice`]: { userId: 'u_other', email: 'alice@other.example.com' },
        [`${d0}-bob`]: { userId: 'u_b', email: bob.email }
      },
      workspacesByUserId: { u_b: { rootPath: `${d0}-bob`, email: bob.email } }
    })
    expect(ownerCollision?.suggestedRootPath).toBe(`${d0}-alice-a99999`)
    const safCollision = sw({
      currentRootPath: safUri,
      currentUser: { id: 'usr_saf222', email: 'alice@example.com' },
      rootOwnersByPath: {
        [safUri]: { userId: 'u_a', email: 'user@example.com' },
        [appFb]: { userId: 'u_other', email: 'alice@other.example.com' }
      },
      workspacesByUserId: {},
      fallbackSiblingRootPath: appFb
    })
    expect(safCollision?.suggestedRootPath).toBe(`${appFb}-saf222`)

    const errCases: Array<[string, string | null]> = [
      ['SAME_PATH', 'official_cloud.workspace_switch_err_same_path'],
      ['INSIDE_SOURCE', 'official_cloud.workspace_switch_err_inside_source'],
      ['NOT_WRITABLE', 'official_cloud.workspace_switch_err_not_writable'],
      ['WORKSPACE_SWITCH_UNAVAILABLE', 'official_cloud.workspace_switch_err_unavailable'],
      ['WORKSPACE_SWITCH_SETUP_FAILED', 'official_cloud.workspace_switch_err_setup_failed'],
      ['UNKNOWN', null],
      ['', null]
    ]
    expect(errCases.every(([c, k]) => resolveWorkspaceSwitchErrorI18nKey(c) === k)).toBe(true)
  })

  it('supports GET /v1/legal/agreement, agreementVersion on login, and 15-day account deletion APIs', async () => {
    const calls: Array<{ method: string; url: string; body: unknown; auth: string }> = []
    const fetchMock = vi.fn(async (url: string | URL, init?: RequestInit) => {
      const headers = (init?.headers ?? {}) as Record<string, string>
      calls.push({
        method: init?.method ?? 'GET',
        url: String(url),
        body: init?.body ? JSON.parse(String(init.body)) : null,
        auth: headers.Authorization ?? headers.authorization ?? ''
      })
      const u = String(url)
      if (u.endsWith('/v1/legal/agreement')) {
        return new Response(
          JSON.stringify({
            ok: true,
            data: { version: '2026-12-01', markdown: '# 远程权威协议' }
          }),
          { status: 200 }
        )
      }
      if (u.endsWith('/v1/auth/send-code')) {
        return new Response(JSON.stringify({ ok: true, data: { cooldownSeconds: 60 } }), {
          status: 200
        })
      }
      if (u.includes('/v1/dev/verification-code')) {
        return new Response('{}', { status: 404 })
      }
      if (u.endsWith('/v1/auth/login-password')) {
        return new Response(
          JSON.stringify({
            ok: true,
            data: {
              accessToken: 'at_1',
              refreshToken: 'rt_1',
              expiresInSeconds: 3600,
              user: {
                id: 'u_1',
                email: 'user@example.com',
                nickname: 'Alice',
                avatarUrl: null,
                hasE2eeMasterKey: false
              }
            }
          }),
          { status: 200 }
        )
      }
      if (u.endsWith('/v1/account/deletion-request')) {
        return new Response(
          JSON.stringify({
            ok: true,
            data: {
              deletionRequestedAt: '2026-11-28T10:00:00.000Z',
              deletionScheduledAt: '2026-12-13T10:00:00.000Z'
            }
          }),
          { status: 200 }
        )
      }
      if (u.includes('/v1/billing/orders')) {
        return new Response(
          JSON.stringify({
            ok: true,
            data: {
              orders: [
                {
                  outTradeNo: 'ORD_REMOTE_1',
                  planId: 'breeze_monthly',
                  planName: '夏风 · Breeze（月付）',
                  channel: 'alipay',
                  amountCents: 1200,
                  status: 'paid',
                  paidAt: '2026-11-28T09:00:00.000Z',
                  createdAt: '2026-11-28T08:59:00.000Z'
                }
              ]
            }
          }),
          { status: 200 }
        )
      }
      return new Response(
        JSON.stringify({
          ok: true,
          data: { cancelled: true, deletionRequestedAt: null, deletionScheduledAt: null }
        }),
        { status: 200 }
      )
    })

    const client = new BaiShouCloudApiClient({
      apiBaseUrl: 'https://sync.foxletters.com',
      getAccessToken: () => 'tok_member',
      fetchImpl: fetchMock as unknown as typeof fetch
    })

    const legal = await client.getLegalAgreement()
    expect(legal.version).toBe(DEFAULT_BAISHOU_CLOUD_USER_AGREEMENT_VERSION)
    expect(calls[0]?.auth).toBe('')

    await client.sendCode('user@example.com', 'delete_account')
    expect(calls[1]?.body).toEqual({ email: 'user@example.com', purpose: 'delete_account' })

    await client.loginWithPassword(
      'user@example.com',
      'Password!123',
      { deviceId: 'dev-1', deviceName: 'Alice-PC', platform: 'windows', appVersion: '2.0.0' },
      { agreementVersion: '2026-12-01' }
    )
    expect(calls[3]?.body).toMatchObject({
      email: 'user@example.com',
      agreementVersion: '2026-12-01'
    })

    const delState = await client.requestAccountDeletion('123456')
    expect(delState.deletionScheduledAt).toBe('2026-12-13T10:00:00.000Z')
    expect(calls[4]?.body).toEqual({ code: '123456' })
    expect(calls[4]?.auth).toBe('Bearer tok_member')

    const cancelState = await client.cancelAccountDeletion()
    expect(cancelState.cancelled).toBe(true)
    expect(calls[5]?.url).toContain('/v1/account/deletion-cancel')

    const ordersRes = await client.listOrders(20)
    expect(ordersRes.orders).toHaveLength(1)
    expect(ordersRes.orders[0]?.outTradeNo).toBe('ORD_REMOTE_1')
    expect(calls[6]?.url).toContain('/v1/billing/orders?limit=20')
  })

  it('enforces 100% locale key symmetry across zh, zh-TW, en, ja for official-cloud, official-cloud-extra, and data-sync', () => {
    const localesRoot = path.resolve(__dirname, '../../i18n/locales')
    const langs = ['zh', 'zh-TW', 'en', 'ja'] as const
    const targets: Array<{ file: string; ns: string }> = [
      { file: 'official-cloud.json', ns: 'official_cloud' },
      { file: 'official-cloud-extra.json', ns: 'official_cloud' },
      { file: 'data-sync.json', ns: 'data_sync' }
    ]

    for (const { file, ns } of targets) {
      const keySets = langs.map((lang) => {
        const parsed = JSON.parse(
          fs.readFileSync(path.join(localesRoot, lang, file), 'utf8')
        ) as Record<string, Record<string, unknown>>
        return Object.keys(parsed[ns] ?? {}).sort()
      })
      expect(keySets[0]!.length).toBeGreaterThan(20)
      expect(keySets[1], `zh-TW mismatch in ${file}`).toEqual(keySets[0])
      expect(keySets[2], `en mismatch in ${file}`).toEqual(keySets[0])
      expect(keySets[3], `ja mismatch in ${file}`).toEqual(keySets[0])
    }

    const zhCloud = JSON.parse(
      fs.readFileSync(path.join(localesRoot, 'zh', 'official-cloud.json'), 'utf8')
    ) as { official_cloud: Record<string, string> }
    const zhExtra = JSON.parse(
      fs.readFileSync(path.join(localesRoot, 'zh', 'official-cloud-extra.json'), 'utf8')
    ) as { official_cloud: Record<string, string> }

    expect(zhCloud.official_cloud.agree_link).toBe('《用户服务协议与隐私保护声明》')
    expect(zhExtra.official_cloud.checkout_refund_policy_notice).toContain('不适用七日无理由退款')
    expect(zhExtra.official_cloud.account_delete_cancel_btn).toBe('撤销注销申请')
    expect(zhExtra.official_cloud.workspace_switch_primary_btn).toContain(
      '切换至新账号独立数据目录'
    )
  })
})
