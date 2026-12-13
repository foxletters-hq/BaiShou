import React, { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useNativeTheme, useNativeToast } from '@baishou/ui/native'
import {
  dismissActiveMobileCloudCelebration,
  getActiveMobileCloudCelebration,
  markGlobalMobileCelebrationHostMounted,
  subscribeMobileCloudCelebration,
  type MobileCloudCelebrationItem
} from '../../services/mobile-baishou-cloud-order-poller.service'
import {
  mobileBaiShouCloudSessionStore,
  subscribeMobileCloudSessionChange
} from '../../services/mobile-baishou-cloud-session.store'
import { OfficialCloudMobileCelebrationModal } from './OfficialCloudMobileCelebrationModal'
import { formatOfficialCloudTierLabel } from './official-cloud-mobile.utils'

/**
 * 挂载于移动端根布局的官方云到账全局庆祝宿主：
 * 脱离收银台弹窗与订阅方案页生命周期，后台查单侦测到支付入账后在任意当前页面顶层弹出单次庆祝提示。
 */
export const OfficialCloudMobileGlobalCelebrationHost: React.FC = () => {
  const { t } = useTranslation()
  const { colors } = useNativeTheme()
  const toast = useNativeToast()

  const [celebration, setCelebration] = useState<MobileCloudCelebrationItem | null>(() =>
    getActiveMobileCloudCelebration()
  )
  const [isKeyUnlocked, setIsKeyUnlocked] = useState<boolean>(() =>
    Boolean(mobileBaiShouCloudSessionStore.peekSessionState()?.unlocked)
  )
  const toastedIdsRef = useRef<Set<string>>(new Set())
  const tRef = useRef(t)
  const toastRef = useRef(toast)
  tRef.current = t
  toastRef.current = toast

  useEffect(() => {
    const unmarkMounted = markGlobalMobileCelebrationHostMounted()
    const syncCelebration = () => {
      const next = getActiveMobileCloudCelebration()
      setCelebration(next)
      if (next && next.source === 'payment' && !toastedIdsRef.current.has(next.id)) {
        toastedIdsRef.current.add(next.id)
        toastRef.current.showSuccess(tRef.current('official_cloud.checkout_paid_toast'))
      }
    }
    syncCelebration()
    const unsubCelebration = subscribeMobileCloudCelebration(syncCelebration)
    const unsubSession = subscribeMobileCloudSessionChange(() => {
      void mobileBaiShouCloudSessionStore.getSessionState().then((session) => {
        setIsKeyUnlocked(Boolean(session.unlocked))
      })
    })
    void mobileBaiShouCloudSessionStore.getSessionState().then((session) => {
      setIsKeyUnlocked(Boolean(session.unlocked))
    })

    return () => {
      unsubCelebration()
      unsubSession()
      unmarkMounted()
    }
  }, [])

  const planTitle = celebration ? formatOfficialCloudTierLabel(celebration.tier, t) : ''

  return (
    <OfficialCloudMobileCelebrationModal
      visible={celebration !== null}
      planTitle={planTitle}
      tier={celebration?.tier ?? 'sakura'}
      expiresAt={celebration?.expiresAt ?? null}
      readonlyDeadline={celebration?.readonlyDeadline ?? null}
      isRenewal={celebration?.isRenewal ?? false}
      isKeyUnlocked={isKeyUnlocked}
      colors={colors}
      onClose={dismissActiveMobileCloudCelebration}
    />
  )
}
