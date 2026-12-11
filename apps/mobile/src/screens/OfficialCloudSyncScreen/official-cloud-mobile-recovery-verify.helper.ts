import type { TFunction } from 'i18next'
import {
  formatRecoveryKey,
  unlockEnvelopeWithMasterPassword,
  type BaiShouCloudKeyEnvelopeDto,
  type BaiShouCloudRecoveryKeyVerifyPayload,
  type BaiShouCloudVerifyIdentityInput
} from '@baishou/shared'

export interface MobileRecoveryVerifyClientLike {
  verifyIdentity: (input: BaiShouCloudVerifyIdentityInput) => Promise<unknown>
  getKeyEnvelope: () => Promise<{ envelope: BaiShouCloudKeyEnvelopeDto | null }>
}

export interface VerifyAndReadMobileRecoveryKeyParams {
  dekHex: string
  payload: BaiShouCloudRecoveryKeyVerifyPayload | null | undefined
  inMemoryEnvelope: BaiShouCloudKeyEnvelopeDto | null
  getCachedEnvelope: () => BaiShouCloudKeyEnvelopeDto | null
  setCachedEnvelope: (envelope: BaiShouCloudKeyEnvelopeDto) => Promise<void>
  createApiClient: () => MobileRecoveryVerifyClientLike
  t: TFunction
}

/**
 * 移动端查看应急恢复码的二次身份核验收口：
 * - 支持账号登录密码、6 位邮箱验证码与云同步加密密码（支持离线读取本地缓存信封）；
 * - 核验 100% 通过后才返回格式化后的 64 位应急恢复码。
 */
export async function verifyAndReadMobileRecoveryKey(
  params: VerifyAndReadMobileRecoveryKeyParams
): Promise<string> {
  const {
    dekHex,
    payload,
    inMemoryEnvelope,
    getCachedEnvelope,
    setCachedEnvelope,
    createApiClient,
    t
  } = params

  if (!dekHex || dekHex.length !== 64) {
    throw new Error(
      t(
        'official_cloud.err_unlock_before_recovery',
        '当前设备尚未验证云同步加密密码，无法读取应急恢复码'
      )
    )
  }

  if (!payload || typeof payload !== 'object' || !('mode' in payload)) {
    throw new Error(
      t('official_cloud.err_recovery_verify_required', '查看应急恢复码前必须先通过身份验证')
    )
  }

  if (payload.mode === 'account_password') {
    if (!payload.password) {
      throw new Error(t('official_cloud.toast_enter_password', '请输入登录密码'))
    }
    const client = createApiClient()
    await client.verifyIdentity({ mode: 'password', password: payload.password })
  } else if (payload.mode === 'email_code') {
    const cleanCode = payload.code.trim()
    if (!/^\d{6}$/.test(cleanCode)) {
      throw new Error(
        t('official_cloud.err_recovery_verify_invalid_code', '请输入 6 位数字邮箱验证码')
      )
    }
    const client = createApiClient()
    await client.verifyIdentity({ mode: 'code', code: cleanCode })
  } else if (payload.mode === 'master_password') {
    if (!payload.masterPassword) {
      throw new Error(
        t('official_cloud.err_recovery_verify_enter_master_pwd', '请输入云同步加密密码')
      )
    }
    let targetEnvelope: BaiShouCloudKeyEnvelopeDto | null = null
    try {
      const client = createApiClient()
      const remote = await client.getKeyEnvelope()
      if (remote.envelope) {
        targetEnvelope = remote.envelope
        await setCachedEnvelope(remote.envelope)
      }
    } catch {
      // 断网离线场景优雅回退至页面内存或本机持久化缓存的密钥信封
    }
    if (!targetEnvelope) {
      targetEnvelope = inMemoryEnvelope ?? getCachedEnvelope()
    }
    if (!targetEnvelope) {
      throw new Error(
        t(
          'official_cloud.err_recovery_verify_envelope_missing',
          '未找到云端或本地加密密钥配置，请联网刷新后重试或改用账号身份验证'
        )
      )
    }
    const unlocked = await unlockEnvelopeWithMasterPassword(targetEnvelope, payload.masterPassword)
    if (unlocked.dekHex.trim().toLowerCase() !== dekHex.trim().toLowerCase()) {
      throw new Error(
        t(
          'official_cloud.err_recovery_verify_dek_mismatch',
          '验证通过的密钥与本机当前加密状态不一致，请刷新页面后重试'
        )
      )
    }
  } else {
    throw new Error(
      t('official_cloud.err_recovery_verify_required', '查看应急恢复码前必须先通过身份验证')
    )
  }

  return formatRecoveryKey(dekHex)
}
