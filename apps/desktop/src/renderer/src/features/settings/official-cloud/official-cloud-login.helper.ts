import type { TFunction } from 'i18next'
import {
  normalizeBaiShouCloudClientErrorMessage,
  type BaiShouCloudSessionStateDto
} from '@baishou/shared'

export type DesktopCloudLoginTabMode = 'password' | 'code' | 'register'
export type DesktopCloudAuthMode = DesktopCloudLoginTabMode | 'reset'

export interface DesktopCloudAuthSubmitParams {
  mode: DesktopCloudAuthMode
  email: string
  password: string
  confirmPassword: string
  code: string
  apiBaseUrl: string
  agreementVersion: string
  t: TFunction
}

export type DesktopCloudAuthSubmitResult =
  | { ok: true; session: BaiShouCloudSessionStateDto; successMessage: string }
  | { ok: false; errorMessage: string }

/**
 * 校验并执行桌面端官方云认证提交（密码登录 / 验证码登录 / 密码注册 / 重置密码）。
 */
export async function submitDesktopCloudAuth(
  params: DesktopCloudAuthSubmitParams
): Promise<DesktopCloudAuthSubmitResult> {
  const { mode, email, password, confirmPassword, code, apiBaseUrl, agreementVersion, t } = params
  const cleanCode = code.trim()

  try {
    if (mode === 'password') {
      if (!password) {
        return {
          ok: false,
          errorMessage: t('official_cloud.toast_enter_password', '请输入登录密码')
        }
      }
      const session = await window.api.baishouCloud.login({
        mode: 'password',
        email,
        password,
        apiBaseUrl,
        agreementVersion
      })
      return {
        ok: true,
        session,
        successMessage: t('official_cloud.toast_login_success', '已登录白守官方云')
      }
    }

    if (mode === 'code') {
      if (!cleanCode) {
        return { ok: false, errorMessage: t('official_cloud.toast_enter_code', '请输入邮箱验证码') }
      }
      const session = await window.api.baishouCloud.login({
        mode: 'code',
        email,
        code: cleanCode,
        apiBaseUrl,
        agreementVersion
      })
      return {
        ok: true,
        session,
        successMessage: t('official_cloud.toast_login_success', '已登录白守官方云')
      }
    }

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

    if (mode === 'register') {
      const session = await window.api.baishouCloud.register({
        email,
        code: cleanCode,
        password,
        apiBaseUrl,
        agreementVersion
      })
      return {
        ok: true,
        session,
        successMessage: t('official_cloud.toast_register_success', '注册并登录成功')
      }
    }

    const session = await window.api.baishouCloud.resetPassword({
      email,
      code: cleanCode,
      newPassword: password,
      apiBaseUrl
    })
    return {
      ok: true,
      session,
      successMessage: t('official_cloud.toast_reset_success', '密码已重置并自动登录')
    }
  } catch (err: unknown) {
    const msg = normalizeBaiShouCloudClientErrorMessage(err)
    return {
      ok: false,
      errorMessage: msg || t('official_cloud.toast_auth_failed', '认证失败，请检查账号或验证码')
    }
  }
}
