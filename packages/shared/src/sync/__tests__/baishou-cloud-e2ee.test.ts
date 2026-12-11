import * as nodeCrypto from 'node:crypto'
import { describe, expect, it, vi } from 'vitest'
import {
  aes256GcmDecryptPure,
  aes256GcmEncryptPure,
  BaiShouCloudApiClient,
  BaiShouCloudApiError,
  bytesToHex,
  createMasterKeyEnvelope,
  decryptPayloadWithDekHex,
  encryptPayloadWithDekHex,
  formatRecoveryKey,
  hexToBytes,
  isIncrementalSyncReady,
  normalizeBaiShouCloudClientErrorMessage,
  pbkdf2Sha256Pure,
  reencryptEnvelopeWithNewMasterPassword,
  sanitizeIncrementalSyncConfigForDisk,
  unlockEnvelopeWithMasterPassword,
  unlockEnvelopeWithRecoveryKey,
  BAISHOU_CLOUD_FALLBACK_PLANS,
  BAISHOU_CLOUD_USER_AGREEMENT_MARKDOWN,
  formatBaiShouCloudBytes,
  resolveBaiShouCloudDownloadQuotaState,
  type BaiShouCloudKeyEnvelopeDto
} from '../../index'

describe('BaiShou Cloud E2EE Envelope & Cross-Platform Crypto', () => {
  it('matches Node crypto.pbkdf2Sync & aes-256-gcm byte-for-byte in pure JS fallback', () => {
    const password = new TextEncoder().encode('BaiShou-TestPassword-2026#Example')
    const salt = nodeCrypto.randomBytes(32)
    const iterations = 4096

    const nodeKek = nodeCrypto.pbkdf2Sync(password, salt, iterations, 32, 'sha256')
    const pureKek = pbkdf2Sha256Pure(password, new Uint8Array(salt), iterations, 32)
    expect(bytesToHex(pureKek)).toBe(nodeKek.toString('hex'))

    const iv = nodeCrypto.randomBytes(12)
    const plain = new TextEncoder().encode('白守零知识端到端加密跨端互操作测试 🌸🍂')
    const cipher = nodeCrypto.createCipheriv('aes-256-gcm', nodeKek, iv)
    const nodeEncrypted = Buffer.concat([cipher.update(plain), cipher.final(), cipher.getAuthTag()])

    const pureEncrypted = aes256GcmEncryptPure(pureKek, new Uint8Array(iv), new Uint8Array(plain))
    expect(bytesToHex(pureEncrypted)).toBe(nodeEncrypted.toString('hex'))

    const pureDecrypted = aes256GcmDecryptPure(pureKek, new Uint8Array(iv), pureEncrypted)
    expect(new TextDecoder().decode(pureDecrypted)).toBe('白守零知识端到端加密跨端互操作测试 🌸🍂')
  })

  it('creates, unlocks with master password or recovery key, and changes master password keeping identical DEK', async () => {
    const created = await createMasterKeyEnvelope({
      masterPassword: 'MasterPass#2026',
      iterations: 10_000
    })

    expect(created.dekHex).toMatch(/^[0-9a-f]{64}$/)
    expect(created.recoveryKey).toBe(formatRecoveryKey(created.dekHex))

    const remoteEnvelope: BaiShouCloudKeyEnvelopeDto = {
      ...created.request,
      keyVersion: 1,
      updatedAt: '2026-11-11T00:00:00.000Z'
    }

    const unlockedByPwd = await unlockEnvelopeWithMasterPassword(remoteEnvelope, 'MasterPass#2026')
    expect(unlockedByPwd.dekHex).toBe(created.dekHex)

    await expect(
      unlockEnvelopeWithMasterPassword(remoteEnvelope, 'WrongPassword#999')
    ).rejects.toThrow(/同步主密码错误/)

    const unlockedByRecovery = unlockEnvelopeWithRecoveryKey(remoteEnvelope, created.recoveryKey)
    expect(unlockedByRecovery.dekHex).toBe(created.dekHex)

    expect(() => unlockEnvelopeWithRecoveryKey(remoteEnvelope, '0'.repeat(64))).toThrow(
      /指纹不匹配/
    )

    // Remote diary encrypted BEFORE master password rotation
    const preRotationPlain = new TextEncoder().encode('# 密码修改前的云端加密日记（无需重传）')
    const remoteCipherBeforeRotation = await encryptPayloadWithDekHex(
      preRotationPlain,
      created.dekHex
    )

    const rotated = await reencryptEnvelopeWithNewMasterPassword({
      envelope: remoteEnvelope,
      dekHex: created.dekHex,
      newMasterPassword: 'NewMasterPass#2027',
      iterations: 10_000
    })

    expect(rotated.dekHex).toBe(created.dekHex)
    expect(rotated.recoveryKey).toBe(created.recoveryKey)
    expect(rotated.request.expectedKeyVersion).toBe(1)
    expect(rotated.request.keyVerifyHash).toBe(created.request.keyVerifyHash)

    const updatedEnvelope: BaiShouCloudKeyEnvelopeDto = {
      ...rotated.request,
      keyVersion: 2,
      updatedAt: '2026-11-11T01:00:00.000Z'
    }
    const unlockedNew = await unlockEnvelopeWithMasterPassword(
      updatedEnvelope,
      'NewMasterPass#2027'
    )
    expect(unlockedNew.dekHex).toBe(created.dekHex)

    // Decryption succeeds with new master password WITHOUT re-uploading remote ciphertext
    const decryptedAfterRotation = await decryptPayloadWithDekHex(
      remoteCipherBeforeRotation.ciphertextWithTag,
      unlockedNew.dekHex,
      remoteCipherBeforeRotation.ivHex
    )
    expect(new TextDecoder().decode(decryptedAfterRotation)).toBe(
      '# 密码修改前的云端加密日记（无需重传）'
    )

    // Original 64-hex recovery key also remains valid after rotation
    const unlockedByOriginalRecovery = unlockEnvelopeWithRecoveryKey(
      updatedEnvelope,
      created.recoveryKey
    )
    expect(unlockedByOriginalRecovery.dekHex).toBe(created.dekHex)
  })

  it('encrypts and decrypts file payloads identically to desktop IncrementalBaiShouCloudClient', async () => {
    const dekHex = bytesToHex(hexToBytes('ab'.repeat(32)))
    const original = new TextEncoder().encode('# 2026-11-11 日记正文')
    const encrypted = await encryptPayloadWithDekHex(original, dekHex)
    const decrypted = await decryptPayloadWithDekHex(
      encrypted.ciphertextWithTag,
      dekHex,
      encrypted.ivHex
    )
    expect(new TextDecoder().decode(decrypted)).toBe('# 2026-11-11 日记正文')
  })

  it('evaluates isIncrementalSyncReady and strips secrets on disk for baishou-cloud', () => {
    expect(
      isIncrementalSyncReady({
        enabled: true,
        target: 'baishou-cloud',
        cloudApiBaseUrl: 'https://sync.foxletters.com',
        cloudReady: true
      })
    ).toBe(true)

    expect(
      isIncrementalSyncReady({
        enabled: true,
        target: 'baishou-cloud',
        cloudApiBaseUrl: 'https://sync.foxletters.com',
        cloudReady: false
      })
    ).toBe(false)

    const sanitized = sanitizeIncrementalSyncConfigForDisk({
      enabled: true,
      target: 'baishou-cloud',
      cloudApiBaseUrl: 'http://127.0.0.1:3100',
      cloudAccessToken: 'secret-jwt',
      cloudRefreshToken: 'secret-refresh',
      cloudDekHex: 'aa'.repeat(32),
      cloudReady: true,
      accessKey: 'projected-jwt',
      secretKey: 'projected-dek',
      path: 'baishou-sync'
    })

    expect(sanitized.cloudAccessToken).toBeUndefined()
    expect(sanitized.cloudRefreshToken).toBeUndefined()
    expect(sanitized.cloudDekHex).toBeUndefined()
    expect(sanitized.cloudReady).toBeUndefined()
    expect(sanitized.accessKey).toBe('')
    expect(sanitized.secretKey).toBe('')
  })

  it('aligns fallback seasonal plans strictly with 春樱 / 夏风 / 秋晓 / 冬晴', () => {
    const names = BAISHOU_CLOUD_FALLBACK_PLANS.map((p) => p.name).join(' | ')
    expect(names).toContain('春樱')
    expect(names).toContain('夏风')
    expect(names).toContain('秋晓')
    expect(names).toContain('冬晴')
    expect(names).toContain('下载流量加油包')
    expect(BAISHOU_CLOUD_FALLBACK_PLANS).toHaveLength(13)
    const seasonal = BAISHOU_CLOUD_FALLBACK_PLANS.filter((p) => p.tier !== 'addon')
    expect(seasonal.every((p) => p.maxHistoryVersionsPerFile === 5)).toBe(true)
    const addon = BAISHOU_CLOUD_FALLBACK_PLANS.find((p) => p.tier === 'addon')
    expect(addon?.description).toContain('30 天有效')
    expect(addon?.priceCents).toBe(500)
    expect(addon?.monthlyDownloadQuotaBytes).toBe(10 * 1024 ** 3)

    const MB = 1024 * 1024
    const GB = 1024 * 1024 * 1024
    const byId = new Map(BAISHOU_CLOUD_FALLBACK_PLANS.map((p) => [p.planId, p]))
    expect(byId.get('sakura_monthly')).toMatchObject({
      priceCents: 520,
      storageQuotaBytes: 200 * MB,
      historyQuotaBytes: 200 * MB,
      monthlyDownloadQuotaBytes: 1 * GB,
      maxDevices: 2
    })
    expect(byId.get('sakura_quarterly')).toMatchObject({
      priceCents: 1560,
      storageQuotaBytes: 200 * MB,
      historyQuotaBytes: 200 * MB
    })
    expect(byId.get('sakura_yearly')).toMatchObject({
      priceCents: 5200,
      storageQuotaBytes: 200 * MB,
      historyQuotaBytes: 200 * MB
    })
    expect(byId.get('breeze_monthly')).toMatchObject({
      priceCents: 1200,
      storageQuotaBytes: 2 * GB,
      historyQuotaBytes: 2 * GB,
      monthlyDownloadQuotaBytes: 5 * GB,
      maxDevices: 4
    })
    expect(byId.get('amber_monthly')).toMatchObject({
      priceCents: 1800,
      storageQuotaBytes: 6 * GB,
      historyQuotaBytes: 6 * GB,
      monthlyDownloadQuotaBytes: 15 * GB,
      maxDevices: 6
    })
    expect(byId.get('serene_monthly')).toMatchObject({
      priceCents: 3200,
      storageQuotaBytes: 20 * GB,
      historyQuotaBytes: 15 * GB,
      monthlyDownloadQuotaBytes: 40 * GB,
      maxDevices: 10
    })
    expect(byId.get('sakura_monthly')?.description).toContain('200MB')
    expect(byId.get('sakura_monthly')?.description).toContain('200 张高清压缩插图')
    expect(byId.get('breeze_monthly')?.description).toContain('2,000+ 张高清压缩插图')
    expect(byId.get('amber_monthly')?.description).toContain('6,000+ 张高清压缩插图')
    expect(byId.get('serene_monthly')?.description).toContain('20,000+ 张高清压缩插图')

    expect(formatBaiShouCloudBytes(0)).toBe('0 B')
    expect(formatBaiShouCloudBytes(512)).toBe('512 B')
    expect(formatBaiShouCloudBytes(80 * 1024)).toBe('80 KB')
    expect(formatBaiShouCloudBytes(12.5 * MB)).toBe('12.5 MB')
    expect(formatBaiShouCloudBytes(100 * MB)).toBe('100 MB')
    expect(formatBaiShouCloudBytes(200 * MB)).toBe('200 MB')
    expect(formatBaiShouCloudBytes(1 * GB)).toBe('1 GB')
    expect(formatBaiShouCloudBytes(1.25 * GB)).toBe('1.25 GB')
    expect(formatBaiShouCloudBytes(20 * GB)).toBe('20 GB')

    expect(BAISHOU_CLOUD_USER_AGREEMENT_MARKDOWN).toContain('默认为 **5 份**')
    expect(BAISHOU_CLOUD_USER_AGREEMENT_MARKDOWN).toContain('1～100 份')
    expect(BAISHOU_CLOUD_USER_AGREEMENT_MARKDOWN).toContain('30 天')
    expect(BAISHOU_CLOUD_USER_AGREEMENT_MARKDOWN).toContain('自动清理队列')
    expect(BAISHOU_CLOUD_USER_AGREEMENT_MARKDOWN).toContain(
      '7 天之内（即到期满 37 天后）不可逆地物理清除'
    )
    expect(BAISHOU_CLOUD_USER_AGREEMENT_MARKDOWN).toContain(
      '10GB 下载流量加油包自生效之时起账面有效期为 30 天'
    )

    const sakuraPlan = BAISHOU_CLOUD_FALLBACK_PLANS.find((p) => p.planId === 'sakura_monthly')!
    const independentState = resolveBaiShouCloudDownloadQuotaState(
      {
        status: 'expired_readonly',
        planId: 'sakura_monthly',
        storageQuotaBytes: 1024,
        storageUsedBytes: 512,
        historyQuotaBytes: 512,
        historyUsedBytes: 0,
        historyRetentionDays: 30,
        monthlyDownloadQuotaBytes: sakuraPlan.monthlyDownloadQuotaBytes,
        monthlyDownloadUsedBytes: sakuraPlan.monthlyDownloadQuotaBytes,
        addonDownloadQuotaBytes: 10 * 1024 ** 3,
        addonDownloadUsedBytes: 2 * 1024 ** 3,
        addonDownloadRemainingBytes: 8 * 1024 ** 3,
        addonDownloadExpiresAt: '2026-12-16T00:00:00.000Z',
        maxDevices: 3,
        maxSingleFileSizeBytes: 256,
        headRevision: 1,
        currentPeriodEnd: null,
        readonlyPeriodEnd: '2026-12-16T00:00:00.000Z',
        frozenPeriodEnd: null
      },
      BAISHOU_CLOUD_FALLBACK_PLANS
    )
    expect(independentState).toEqual({
      hasIndependentAddon: true,
      addonQuotaBytes: 10 * 1024 ** 3,
      addonUsedBytes: 2 * 1024 ** 3,
      addonRemainingBytes: 8 * 1024 ** 3,
      addonExpiresAt: '2026-12-16T00:00:00.000Z',
      legacyExtraAddonBytes: 0
    })

    const legacyState = resolveBaiShouCloudDownloadQuotaState(
      {
        status: 'active',
        planId: 'sakura_monthly',
        storageQuotaBytes: 1024,
        storageUsedBytes: 512,
        historyQuotaBytes: 512,
        historyUsedBytes: 0,
        historyRetentionDays: 30,
        monthlyDownloadQuotaBytes: sakuraPlan.monthlyDownloadQuotaBytes + 10 * 1024 ** 3,
        monthlyDownloadUsedBytes: 0,
        maxDevices: 3,
        maxSingleFileSizeBytes: 256,
        headRevision: 1,
        currentPeriodEnd: null,
        readonlyPeriodEnd: null,
        frozenPeriodEnd: null
      },
      BAISHOU_CLOUD_FALLBACK_PLANS
    )
    expect(legacyState.hasIndependentAddon).toBe(false)
    expect(legacyState.legacyExtraAddonBytes).toBe(10 * 1024 ** 3)
  })

  it('translates fetch network failures into readable BaiShouCloudApiError and retries localhost -> 127.0.0.1', async () => {
    const failFetch = vi.fn().mockRejectedValue(new TypeError('fetch failed'))
    const localClient = new BaiShouCloudApiClient({
      apiBaseUrl: 'http://127.0.0.1:3100',
      fetchImpl: failFetch as unknown as typeof fetch
    })

    await expect(localClient.getKeyEnvelope()).rejects.toMatchObject({
      name: 'BaiShouCloudApiError',
      status: 0,
      code: 'NETWORK_UNREACHABLE'
    })
    await expect(localClient.getKeyEnvelope()).rejects.toThrow(
      /无法连接本地白守云服务（http:\/\/127\.0\.0\.1:3100）/
    )

    const remoteClient = new BaiShouCloudApiClient({
      apiBaseUrl: 'https://sync.foxletters.com',
      fetchImpl: failFetch as unknown as typeof fetch
    })
    try {
      await remoteClient.getKeyEnvelope()
      expect.unreachable('should reject')
    } catch (err) {
      expect(err).toBeInstanceOf(BaiShouCloudApiError)
      expect((err as BaiShouCloudApiError).code).toBe('NETWORK_UNREACHABLE')
      expect((err as Error).message).toContain('无法连接白守官方云服务')
    }

    const localhostFallbackFetch = vi.fn().mockImplementation(async (url: string) => {
      if (url.startsWith('http://localhost:3100')) {
        throw new TypeError('fetch failed')
      }
      return new Response(JSON.stringify({ ok: true, data: { envelope: null } }), {
        status: 200,
        headers: { 'content-type': 'application/json' }
      })
    })
    const localhostClient = new BaiShouCloudApiClient({
      apiBaseUrl: 'http://localhost:3100',
      fetchImpl: localhostFallbackFetch as unknown as typeof fetch
    })
    const envRes = await localhostClient.getKeyEnvelope()
    expect(envRes).toEqual({ envelope: null })
    expect(localhostFallbackFetch).toHaveBeenCalledTimes(2)
    expect(localhostFallbackFetch.mock.calls[1]?.[0]).toBe(
      'http://127.0.0.1:3100/v1/account/e2ee-key'
    )
  })

  it('strips Electron IPC wrapper prefixes and raw TypeError: fetch failed via normalizeBaiShouCloudClientErrorMessage', () => {
    expect(
      normalizeBaiShouCloudClientErrorMessage(
        new Error(
          "Error invoking remote method 'baishouCloud:changeMasterPassword': TypeError: fetch failed"
        )
      )
    ).toBe('无法连接白守云服务，请检查当前网络连接或确认服务端已启动')

    expect(
      normalizeBaiShouCloudClientErrorMessage(
        new Error(
          "Error invoking remote method 'baishouCloud:changeMasterPassword': BaiShouCloudE2eeError: 应急恢复码与当前账户密钥指纹不匹配"
        )
      )
    ).toBe('应急恢复码与当前账户密钥指纹不匹配')

    expect(
      normalizeBaiShouCloudClientErrorMessage(
        new Error(
          "Error invoking remote method 'baishouCloud:changeMasterPassword': BaiShouCloudApiError: 无法连接本地白守云服务（http://127.0.0.1:3100），请确认本地 BaiShou-Cloud 服务已启动"
        )
      )
    ).toBe('无法连接本地白守云服务（http://127.0.0.1:3100），请确认本地 BaiShou-Cloud 服务已启动')
  })
})
