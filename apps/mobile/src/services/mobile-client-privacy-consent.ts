import { useCallback, useEffect, useState } from 'react'
import { BackHandler } from 'react-native'
import AsyncStorage from '@react-native-async-storage/async-storage'
import { BAISHOU_CLIENT_PRIVACY_POLICY_VERSION } from '@baishou/shared'

export const MOBILE_CLIENT_PRIVACY_CONSENT_KEY = 'baishou_client_privacy_accepted_version'

export type MobilePrivacyConsentStatus = 'loading' | 'pending' | 'accepted'

let cachedAcceptedVersion: string | null | undefined
const listeners = new Set<(status: MobilePrivacyConsentStatus) => void>()

function emitConsentStatus(status: MobilePrivacyConsentStatus): void {
  for (const listener of listeners) {
    listener(status)
  }
}

/**
 * 读取当前设备是否已同意最新《白守客户端隐私政策》。
 * 注意：仅读取独立同意键，绝不修改或清空 `ONBOARDING_STORAGE_KEY`、小窝数据或已有设置。
 */
export async function isMobileClientPrivacyAccepted(): Promise<boolean> {
  if (cachedAcceptedVersion === BAISHOU_CLIENT_PRIVACY_POLICY_VERSION) {
    return true
  }
  try {
    const stored = await AsyncStorage.getItem(MOBILE_CLIENT_PRIVACY_CONSENT_KEY)
    cachedAcceptedVersion = stored
    return stored === BAISHOU_CLIENT_PRIVACY_POLICY_VERSION
  } catch {
    return false
  }
}

/**
 * 记录用户点击「同意并继续」并广播状态变更，解锁应用主路由与后续正常引导。
 */
export async function acceptMobileClientPrivacyPolicy(): Promise<void> {
  cachedAcceptedVersion = BAISHOU_CLIENT_PRIVACY_POLICY_VERSION
  await AsyncStorage.setItem(
    MOBILE_CLIENT_PRIVACY_CONSENT_KEY,
    BAISHOU_CLIENT_PRIVACY_POLICY_VERSION
  )
  emitConsentStatus('accepted')
}

/**
 * 清除本机《白守客户端隐私政策》同意留痕并立即切回 pending 状态（供开发者调试重新弹出隐私提示，不触碰任何用户数据或引导状态）。
 */
export async function resetMobileClientPrivacyConsent(): Promise<void> {
  cachedAcceptedVersion = null
  await AsyncStorage.removeItem(MOBILE_CLIENT_PRIVACY_CONSENT_KEY)
  emitConsentStatus('pending')
}

/**
 * 用户点击「不同意并退出」时干净退出应用，不触碰任何存量本地文件或配置。
 */
export function declineAndExitMobileApp(customExit?: () => void): void {
  if (customExit) {
    customExit()
    return
  }
  BackHandler.exitApp()
}

export function useMobileClientPrivacyConsent(): {
  status: MobilePrivacyConsentStatus
  accept: () => Promise<void>
} {
  const [status, setStatus] = useState<MobilePrivacyConsentStatus>(() =>
    cachedAcceptedVersion === BAISHOU_CLIENT_PRIVACY_POLICY_VERSION ? 'accepted' : 'loading'
  )

  useEffect(() => {
    let active = true
    const handleUpdate = (nextStatus: MobilePrivacyConsentStatus) => {
      if (active) setStatus(nextStatus)
    }
    listeners.add(handleUpdate)

    void isMobileClientPrivacyAccepted().then((accepted) => {
      if (!active) return
      setStatus(accepted ? 'accepted' : 'pending')
    })

    return () => {
      active = false
      listeners.delete(handleUpdate)
    }
  }, [])

  const accept = useCallback(async () => {
    await acceptMobileClientPrivacyPolicy()
  }, [])

  return { status, accept }
}

/** @internal 仅供单测重置模块内存态 */
export function resetMobileClientPrivacyConsentCacheForTests(): void {
  cachedAcceptedVersion = undefined
  listeners.clear()
}
