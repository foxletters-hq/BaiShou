import type { TFunction } from 'i18next'
import {
  normalizeBaiShouCloudClientErrorMessage,
  type BaiShouCloudSessionStateDto
} from '@baishou/shared'
import { mobileBaiShouCloudSessionStore } from '../../services/mobile-baishou-cloud-session.store'
import { finishMobileCloudAuthSession } from './official-cloud-mobile.utils'

export type MobileCloudLoginTabMode = 'password' | 'code' | 'register'
export type MobileCloudAuthMode = MobileCloudLoginTabMode | 'reset'

export interface MobileCloudAuthSubmitParams {
  mode: MobileCloudAuthMode
  email: string
  password: string
  confirmPassword: string
  code: string
  apiBaseUrl: string
  agreementVersion: string
  t: TFunction
}

export type MobileCloudAuthSubmitResult =
  | { ok: true; session: BaiShouCloudSessionStateDto; successMessage: string }
  | { ok: false; errorMessage: string }

/**
 * 校验并执行移动端官方云认证提交（密码登录 / 验证码登录 / 密码注册 / 重置密码）。
 */
export async function submitMobileCloudAuth(
  params: MobileCloudAuthSubmitParams
): Promise<MobileCloudAuthSubmitResult> {
  const { mode, email, password, confirmPassword, code, apiBaseUrl, agreementVersion, t } = params
  const cleanCode = code.trim()

  if (mode === 'password') {
    if (!password) {
      return { ok: false, errorMessage: t('official_cloud.toast_enter_password', '请输入登录密码') }
    }
  } else if (mode === 'code') {
    if (!cleanCode) {
      return { ok: false, errorMessage: t('official_cloud.toast_enter_code', '请输入邮箱验证码') }
    }
  } else {
    if (!cleanCode) {
      return { ok: false, errorMessage: t('official_cloud.toast_enter_code', '请输入邮箱验证码') }
    }
    if (password.length < 8) {
      return {
        ok: false,
        errorMessage:
          mode === 'register'
            ? t('official_cloud.toast_register_password_min_len', '登录密码长度至少 8 位')
            : t('official_cloud.toast_password_min_len', '新密码长度至少 8 位')
      }
    }
    if (password !== confirmPassword) {
      return {
        ok: false,
        errorMessage: t('official_cloud.toast_password_mismatch', '两次输入的登录密码不一致')
      }
    }
  }

  try {
    await mobileBaiShouCloudSessionStore.setApiBaseUrl(apiBaseUrl, { forceSwitch: true })
    const client = mobileBaiShouCloudSessionStore.createApiClient(apiBaseUrl)
    const device = mobileBaiShouCloudSessionStore.getDeviceMetadata()

    if (mode === 'password') {
      const auth = await client.loginWithPassword(email, password, device, { agreementVersion })
      const session = await finishMobileCloudAuthSession(
        mobileBaiShouCloudSessionStore,
        apiBaseUrl,
        auth
      )
      return {
        ok: true,
        session,
        successMessage: t('official_cloud.toast_login_success', '已登录白守官方云')
      }
    }

    if (mode === 'code') {
      const auth = await client.loginWithCode(email, cleanCode, device, { agreementVersion })
      const session = await finishMobileCloudAuthSession(
        mobileBaiShouCloudSessionStore,
        apiBaseUrl,
        auth
      )
      return {
        ok: true,
        session,
        successMessage: t('official_cloud.toast_login_success', '已登录白守官方云')
      }
    }

    if (mode === 'register') {
      const auth = await client.registerWithPassword(email, cleanCode, password, device, {
        agreementVersion
      })
      const session = await finishMobileCloudAuthSession(
        mobileBaiShouCloudSessionStore,
        apiBaseUrl,
        auth
      )
      return {
        ok: true,
        session,
        successMessage: t('official_cloud.toast_register_success', '注册并登录成功')
      }
    }

    await client.resetPassword(email, cleanCode, password)
    const auth = await client.loginWithPassword(email, password, device, { agreementVersion })
    const session = await finishMobileCloudAuthSession(
      mobileBaiShouCloudSessionStore,
      apiBaseUrl,
      auth
    )
    return {
      ok: true,
      session,
      successMessage: t('official_cloud.toast_reset_success', '密码已重置并自动登录')
    }
  } catch (err: unknown) {
    return {
      ok: false,
      errorMessage: normalizeBaiShouCloudClientErrorMessage(
        err,
        t('official_cloud.toast_auth_failed', '认证失败，请检查账号或验证码')
      )
    }
  }
}
