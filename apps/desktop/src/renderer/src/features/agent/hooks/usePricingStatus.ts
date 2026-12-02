import { useCallback, useEffect, useState } from 'react'
import type { TFunction } from 'i18next'
import { applyModelContextWindowRuntimeOverlay } from '@baishou/shared'
import { toast } from '@baishou/ui'

/**
 * 计费价格表的加载时间与手动刷新。
 * 启动时静默同步状态（内置快照 + 本地缓存保底），绝不在冷启动/后台刷新失败时弹警告打扰用户；
 * 仅当用户在计费面板主动点击「刷新」且当次实时网络请求失败时给出反馈。
 */
export function usePricingStatus(t: TFunction) {
  const [pricingLastUpdated, setPricingLastUpdated] = useState<Date | null>(null)
  const [hasPricingTable, setHasPricingTable] = useState<boolean | undefined>(undefined)

  const fetchPricingLastUpdated = useCallback(async () => {
    if (typeof window === 'undefined' || !window.electron) return
    try {
      const status = await window.electron.ipcRenderer.invoke('pricing:get-status')
      if (status?.contextWindows && typeof status.contextWindows === 'object') {
        applyModelContextWindowRuntimeOverlay(status.contextWindows)
      }
      if (typeof status?.hasPrices === 'boolean') {
        setHasPricingTable(status.hasPrices)
      }
      if (status?.lastUpdated) {
        setPricingLastUpdated(new Date(status.lastUpdated))
      }
    } catch (e) {
      console.warn('Failed to get pricing status on boot:', e)
    }
  }, [])

  const handleRefreshPricing = useCallback(async () => {
    if (typeof window === 'undefined' || !window.electron) {
      return { success: false, error: 'No electron context' }
    }
    try {
      const result = await window.electron.ipcRenderer.invoke('pricing:refresh')
      if (result?.contextWindows && typeof result.contextWindows === 'object') {
        applyModelContextWindowRuntimeOverlay(result.contextWindows)
      }
      if (typeof result?.hasPrices === 'boolean') {
        setHasPricingTable(result.hasPrices)
      }
      if (result?.lastUpdated) {
        setPricingLastUpdated(new Date(result.lastUpdated))
      }
      if (result?.success && !result?.loadFailed) {
        toast.showSuccess(t('agent.chat.pricing_refreshed', '价格表已更新'))
        return result
      }

      const fallbackHint =
        result?.hasPrices !== false
          ? t(
              'agent.chat.pricing_refresh_offline_fallback',
              '网络暂不可达，当前继续使用内置/本地缓存价格表'
            )
          : t('agent.chat.pricing_refresh_failed', '请检查网络环境')
      const errMsg = result?.error || fallbackHint
      toast.showError(errMsg)
      return { ...result, success: false, error: errMsg }
    } catch (e) {
      const errMsg =
        e instanceof Error && e.message
          ? e.message
          : t(
              'agent.chat.pricing_refresh_offline_fallback',
              '网络暂不可达，当前继续使用内置/本地缓存价格表'
            )
      console.warn('Failed to refresh pricing:', e)
      toast.showError(errMsg)
      return { success: false, error: errMsg }
    }
  }, [t])

  useEffect(() => {
    void fetchPricingLastUpdated()

    const ipc = typeof window !== 'undefined' ? window.electron?.ipcRenderer : undefined
    if (!ipc?.on) return
    const unsubscribe = ipc.on('pricing:updated', (_event: unknown, payload: any) => {
      if (payload?.contextWindows && typeof payload.contextWindows === 'object') {
        applyModelContextWindowRuntimeOverlay(payload.contextWindows)
      }
      if (typeof payload?.hasPrices === 'boolean') {
        setHasPricingTable(payload.hasPrices)
      }
      if (payload?.lastUpdated) {
        setPricingLastUpdated(new Date(payload.lastUpdated))
      }
    })
    return () => {
      if (typeof unsubscribe === 'function') {
        unsubscribe()
      }
    }
  }, [fetchPricingLastUpdated])

  return { pricingLastUpdated, hasPricingTable, handleRefreshPricing }
}
