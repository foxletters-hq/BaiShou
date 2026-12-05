import { useCallback, useEffect, useMemo, useState } from 'react'
import { useContextCompressionStore } from '@baishou/store'
import type { useBaishou } from '../../../providers/BaishouProvider'
import type { useAgentStream } from '../../../hooks/useAgentStream'
import type { useNativeToast } from '@baishou/ui/native'

type Baishou = ReturnType<typeof useBaishou>
type Stream = ReturnType<typeof useAgentStream>
type Toast = ReturnType<typeof useNativeToast>

export function useAgentContextDialog(deps: {
  currentSessionId: string | null
  services: Baishou['services']
  searchMode: boolean
  toast: Toast
  t: (key: string, fallback?: string) => string
  isCompressing: Stream['isCompressing']
  compressionPhase: Stream['compressionPhase']
  compressionText: Stream['compressionText']
  compressionReasoning: Stream['compressionReasoning']
  tokenUsage: Stream['tokenUsage']
  currentProviderId: string | null
  currentModelId: string | null
  dbReady: boolean
}) {
  const {
    currentSessionId,
    services,
    searchMode,
    toast,
    t,
    isCompressing,
    compressionPhase,
    compressionText,
    compressionReasoning,
    tokenUsage,
    currentProviderId,
    currentModelId,
    dbReady
  } = deps

  const [contextDialogState, setContextDialogState] = useState<{
    visible: boolean
    sessionId?: string
    message: any
    flatEntries: any[]
    meta?: any
    compressedContent?: string
    systemPrompt?: string
  }>({
    visible: false,
    message: {},
    flatEntries: []
  })

  const activeContextSessionId = contextDialogState.sessionId ?? currentSessionId ?? undefined
  const contextRecompressJob = useContextCompressionStore((s) =>
    activeContextSessionId ? s.jobs[activeContextSessionId] : undefined
  )
  const storeRunRecompress = useContextCompressionStore((s) => s.runRecompress)
  const storeClearRecompressError = useContextCompressionStore((s) => s.clearError)

  const runContextRecompress = useCallback(
    async (targetSessionId: string) => {
      if (!targetSessionId) return
      const result = await storeRunRecompress(targetSessionId)
      if (result?.ok && result.summaryText) {
        setContextDialogState((prev) => ({
          ...prev,
          compressedContent: result.summaryText,
          flatEntries: prev.flatEntries?.map((entry: { kind?: string; summaryText?: string }) =>
            entry.kind === 'compression-summary'
              ? { ...entry, summaryText: result.summaryText }
              : entry
          )
        }))
      }
    },
    [storeRunRecompress]
  )

  const dismissContextRecompressError = useCallback(() => {
    if (activeContextSessionId) storeClearRecompressError(activeContextSessionId)
  }, [activeContextSessionId, storeClearRecompressError])

  useEffect(() => {
    if (!contextDialogState.visible || !isCompressing || compressionPhase !== 'manual') return
    if (!compressionText.trim() && !compressionReasoning.trim()) return
    setContextDialogState((prev) => ({
      ...prev,
      compressedContent: compressionText || prev.compressedContent,
      flatEntries: prev.flatEntries?.map((entry: { kind?: string; summaryText?: string }) =>
        entry.kind === 'compression-summary' && compressionText
          ? { ...entry, summaryText: compressionText }
          : entry
      )
    }))
  }, [
    contextDialogState.visible,
    isCompressing,
    compressionPhase,
    compressionText,
    compressionReasoning
  ])

  const handleShowContext = useCallback(
    async (message: any) => {
      if (!currentSessionId || !services?.getContextAtMessage) return
      try {
        const { result, flatEntries } = await services.getContextAtMessage(
          currentSessionId,
          message.id,
          searchMode
        )
        const vm = result.viewModel
        setContextDialogState({
          visible: true,
          sessionId: currentSessionId ?? undefined,
          message: {
            ...message,
            inputTokens: message.inputTokens,
            outputTokens: message.outputTokens,
            cacheReadInputTokens: message.cacheReadInputTokens,
            cacheWriteInputTokens: message.cacheWriteInputTokens,
            costMicros: message.costMicros
          },
          flatEntries,
          meta: {
            nextRequest: vm?.nextRequest,
            roundUsage: vm?.roundUsage,
            activeRoundIndex: vm?.activeRoundIndex
          },
          compressedContent: result.compressedContent,
          systemPrompt: result.systemPrompt
        })
      } catch (e) {
        console.error('[AgentScreen] Failed to load context at message:', e)
        toast.showError(t('agent.chat.context_load_failed', '加载调用链失败'))
      }
    },
    [currentSessionId, services, searchMode, toast, t]
  )

  const totalInputTokens = tokenUsage?.inputTokens || 0
  const totalOutputTokens = tokenUsage?.outputTokens || 0
  const totalCacheReadInputTokens = tokenUsage?.cacheReadInputTokens || 0
  const totalCacheWriteInputTokens = tokenUsage?.cacheWriteInputTokens || 0
  const estimatedCost = (tokenUsage?.totalCostMicros || 0) / 1_000_000
  const initialPricingStatus = services?.pricingService?.peekStatus?.()
  const [pricingLastUpdated, setPricingLastUpdated] = useState<Date | null>(() =>
    initialPricingStatus?.lastUpdated ? new Date(initialPricingStatus.lastUpdated) : null
  )
  const [hasPricingTable, setHasPricingTable] = useState<boolean>(
    () => initialPricingStatus?.hasPrices ?? false
  )
  const [pricingRevision, setPricingRevision] = useState(0)

  const syncPricingStatusFromService = useCallback(
    (status: { lastUpdated: string | null; hasPrices: boolean }) => {
      setPricingLastUpdated(status.lastUpdated ? new Date(status.lastUpdated) : null)
      setHasPricingTable(status.hasPrices)
      setPricingRevision((prev) => prev + 1)
    },
    []
  )

  useEffect(() => {
    if (!dbReady || !services?.pricingService) return
    let active = true
    const pricingService = services.pricingService
    void pricingService.getStatus().then((status) => {
      if (!active) return
      syncPricingStatusFromService(status)
    })
    const unsubscribe = pricingService.subscribe?.(() => {
      if (!active) return
      syncPricingStatusFromService(pricingService.peekStatus())
    })
    return () => {
      active = false
      unsubscribe?.()
    }
  }, [dbReady, services, syncPricingStatusFromService])

  const hasModelPrice = useMemo(() => {
    if (!currentModelId) return undefined
    if (!hasPricingTable || !services?.pricingService?.hasPrice) return false
    return services.pricingService.hasPrice(currentProviderId, currentModelId)
    // pricingRevision 用于在价格表后台或手动刷新后重新查询模型定价命中状态
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentModelId, currentProviderId, hasPricingTable, services, pricingRevision])

  const handleRefreshPricing = useCallback(async () => {
    if (!services?.pricingService) {
      return { success: false, error: t('agent.chat.pricing_refresh_failed', '请检查网络环境') }
    }
    try {
      const result = await services.pricingService.refresh()
      syncPricingStatusFromService(result)
      if (result.success) {
        toast.showSuccess(t('agent.chat.pricing_refreshed', '价格表已更新'))
      }
      const fallbackError = result.hasPrices
        ? t(
            'agent.chat.pricing_refresh_offline_fallback',
            '网络暂不可达，当前继续使用内置/本地缓存价格表'
          )
        : t('agent.chat.pricing_refresh_failed', '请检查网络环境')
      return {
        success: result.success,
        error: result.success ? undefined : fallbackError
      }
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : String(e)
      return {
        success: false,
        error:
          msg ||
          t(
            'agent.chat.pricing_refresh_offline_fallback',
            '网络暂不可达，当前继续使用内置/本地缓存价格表'
          )
      }
    }
  }, [services, syncPricingStatusFromService, t, toast])
  return {
    contextDialogState,
    setContextDialogState,
    activeContextSessionId,
    contextRecompressJob,
    runContextRecompress,
    dismissContextRecompressError,
    handleShowContext,
    handleRefreshPricing,
    pricingLastUpdated,
    hasPricingTable,
    hasModelPrice,
    totalInputTokens,
    totalOutputTokens,
    totalCacheReadInputTokens,
    totalCacheWriteInputTokens,
    estimatedCost
  }
}
