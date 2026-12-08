import React, { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useToast } from '@baishou/ui'
import { OfficialCloudCelebrationModal } from './OfficialCloudCelebrationModal'
import {
  dismissActiveDesktopCloudCelebration,
  getActiveDesktopCloudCelebration,
  markGlobalDesktopCelebrationHostMounted,
  subscribeDesktopCloudCelebration,
  type DesktopCloudCelebrationItem
} from './desktop-official-cloud-order-poller'

/**
 * 挂载于桌面端根路由的官方云支付到账全局庆祝弹窗宿主：
 * 即使已关闭收银台二维码弹窗、订阅方案弹窗甚至退出了系统设置页，后台查单侦测到支付到账后仍立即单次弹出庆祝提示。
 */
export const DesktopOfficialCloudCelebrationHost: React.FC = () => {
  const { t } = useTranslation()
  const toast = useToast()
  const [item, setItem] = useState<DesktopCloudCelebrationItem | null>(() =>
    getActiveDesktopCloudCelebration()
  )
  const toastedIdsRef = useRef<Set<string>>(new Set())
  const tRef = useRef(t)
  const toastRef = useRef(toast)
  tRef.current = t
  toastRef.current = toast

  useEffect(() => {
    const unmarkMounted = markGlobalDesktopCelebrationHostMounted()
    const sync = () => {
      const next = getActiveDesktopCloudCelebration()
      setItem(next)
      if (next && next.source === 'payment' && !toastedIdsRef.current.has(next.id)) {
        toastedIdsRef.current.add(next.id)
        toastRef.current.showSuccess(tRef.current('official_cloud.checkout_paid_toast'))
      }
    }
    sync()
    const unsubscribe = subscribeDesktopCloudCelebration(sync)
    return () => {
      unsubscribe()
      unmarkMounted()
    }
  }, [])

  return (
    <OfficialCloudCelebrationModal
      celebration={item?.payload ?? null}
      isKeyUnlocked={item?.isKeyUnlocked ?? false}
      onClose={dismissActiveDesktopCloudCelebration}
    />
  )
}
