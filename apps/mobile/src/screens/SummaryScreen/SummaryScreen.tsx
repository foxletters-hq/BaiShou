import React, { useState, useEffect, useRef, useCallback } from 'react'
import { useFocusEffect, useRouter } from 'expo-router'
import { View, Text, StyleSheet, ScrollView, useWindowDimensions, StatusBar } from 'react-native'
import Animated, {
  Easing,
  useAnimatedStyle,
  useSharedValue,
  withTiming
} from 'react-native-reanimated'
import * as Clipboard from 'expo-clipboard'
import {
  DashboardHeroBanner,
  DashboardStatsCard,
  DashboardSharedMemoryCard,
  ActivityHeatmap,
  ShimmerLoadingText,
  useNativeTheme,
  useNativeToast,
  useDialog,
  scrollIndicatorStyle
} from '@baishou/ui/native'
import { logger } from '@baishou/shared'
import { useBaishou } from '../../providers/BaishouProvider'
import { useSummaryData } from '@/src/hooks/useSummaryData'
import { useTranslation } from 'react-i18next'
import { ScreenSafeArea } from '../../components/ScreenSafeArea'
import { SummaryTabBar } from './components/SummaryTabBar'
import { SummaryMissingSection } from './components/SummaryMissingSection'
import { SummaryGalleryView } from './components/SummaryGalleryView'
import { resolveSummaryConfig } from '../../services/mobile-summary-config.util'
import { buildSummaryTaskKey } from './utils/summary-detail.helpers'
import { peekSummaryDashboardCache } from '@/src/lib/summary-dashboard-cache'
import { emitSyncMutation } from '@/src/cache/mobile-cache-coordinator'
import { usePersistedSharedMemoryLookback } from '@/src/hooks/usePersistedSharedMemoryLookback'
import { usePersistedSharedMemoryCopyPrefix } from '@/src/hooks/usePersistedSharedMemoryCopyPrefix'
import { useSharedMemoryCopyPreview } from '@/src/hooks/useSharedMemoryCopyPreview'
import { preloadDiaryEditorWebViewSource } from '@/src/hooks/useDiaryEditorWebViewSource'
import { mobileTypography, sharedTokens } from '@baishou/ui/theme/tokens'

export const SummaryScreen: React.FC = () => {
  const { t, i18n } = useTranslation()
  const { width } = useWindowDimensions()
  const { colors, isDark } = useNativeTheme()
  const toast = useNativeToast()
  const dialog = useDialog()
  const router = useRouter()
  const { services, storageIndexing, vaultSwitching, vaultRevision } = useBaishou()
  const [activeTab, setActiveTab] = useState<'panel' | 'gallery'>('panel')
  const slideOffset = useSharedValue(0)
  const [selectedYear, setSelectedYear] = useState(new Date().getFullYear())

  useEffect(() => {
    slideOffset.value = withTiming(activeTab === 'gallery' ? 1 : 0, {
      duration: sharedTokens.animation.swift,
      easing: Easing.out(Easing.cubic)
    })
  }, [activeTab, slideOffset])

  const animatedContainerStyle = useAnimatedStyle(
    () => ({
      transform: [{ translateX: -slideOffset.value * width }]
    }),
    [width]
  )
  const panelFadeStyle = useAnimatedStyle(() => ({ opacity: 1 - slideOffset.value }))
  const galleryFadeStyle = useAnimatedStyle(() => ({ opacity: slideOffset.value }))
  const { lookbackMonths, setLookbackMonths } = usePersistedSharedMemoryLookback()
  const { copyPrefix, setCopyPrefix } = usePersistedSharedMemoryCopyPrefix()
  const { preview: copyPreview, loading: copyPreviewLoading } = useSharedMemoryCopyPreview(
    lookbackMonths,
    activeTab === 'panel',
    { userCopyPrefix: copyPrefix, locale: i18n.language }
  )
  const [isBatchGenerating, setIsBatchGenerating] = useState(false)
  const [concurrencyLimit, setConcurrencyLimit] = useState(3)
  const [isRescanning, setIsRescanning] = useState(false)

  const {
    summaries,
    stats,
    activityData,
    availableYears,
    missingSummaries,
    generationStates,
    assistantFallbackTick,
    queueGeneration,
    stopGeneration,
    setConcurrency,
    isDetectingMissing,
    refreshDashboard: _refreshDashboard,
    refreshSummaries,
    refreshData,
    refreshMissing,
    removeSummaryLocally,
    loading: galleryLoading
  } = useSummaryData(selectedYear)

  const prevStatesRef = useRef<typeof generationStates>({})
  const prevAssistantFallbackTickRef = useRef(0)
  const prevTabRef = useRef(activeTab)
  const lastFocusRefreshRef = useRef(0)
  const isWide = width >= 860

  useEffect(() => {
    if (availableYears.length === 0) return
    const fallbackYear = availableYears[availableYears.length - 1]!
    setSelectedYear((prev) => (availableYears.includes(prev) ? prev : fallbackYear))
  }, [availableYears])

  useFocusEffect(
    useCallback(() => {
      const now = Date.now()
      const cacheStale = peekSummaryDashboardCache(String(vaultRevision))?.stale ?? true
      if (!cacheStale && now - lastFocusRefreshRef.current < 4000) return
      lastFocusRefreshRef.current = now
      // 从详情页返回时一并刷画廊/补全，避免只刷新 dashboard 留下旧列表
      void refreshData()
    }, [refreshData, vaultRevision])
  )

  useEffect(() => {
    if (activeTab !== 'gallery') return
    void preloadDiaryEditorWebViewSource()
  }, [activeTab])

  useEffect(() => {
    const prev = prevTabRef.current
    prevTabRef.current = activeTab

    if (prev !== 'gallery' && activeTab === 'gallery') {
      void refreshSummaries()
    }
    if (prev !== 'panel' && activeTab === 'panel') {
      void refreshMissing()
    }
  }, [activeTab, refreshMissing, refreshSummaries])

  const checkModelConfigured = async (): Promise<boolean> => {
    if (!services) return false
    try {
      const resolution = await resolveSummaryConfig(services.settingsManager)
      if (!resolution.ok) {
        const confirmed = await dialog.confirm(
          t(
            'summary.model_not_configured_desc',
            '你还没有配置 AI 模型，无法生成总结。\n是否跳转到设置页面进行配置？'
          ),
          {
            title: t('summary.model_not_configured', '模型未配置'),
            confirmText: t('vision_model_goto_global', '去配置全局默认模型'),
            cancelText: t('common.cancel', '取消')
          }
        )
        if (confirmed) {
          router.push({ pathname: '/settings/[section]', params: { section: 'ai-models' } })
        }
        return false
      }
      return true
    } catch (e) {
      const confirmed = await dialog.confirm(
        t(
          'summary.model_not_configured_desc',
          '你还没有配置 AI 模型，无法生成总结。\n是否跳转到设置页面进行配置？'
        ),
        {
          title: t('summary.model_not_configured', '模型未配置'),
          confirmText: t('vision_model_goto_global', '去配置全局默认模型'),
          cancelText: t('common.cancel', '取消')
        }
      )
      if (confirmed) {
        router.push({ pathname: '/settings/[section]', params: { section: 'ai-models' } })
      }
      return false
    }
  }

  useEffect(() => {
    Object.keys(generationStates).forEach((uKey) => {
      const cur = generationStates[uKey]
      const prev = prevStatesRef.current[uKey]
      if (cur.status === 'error' && (!prev || prev.status !== 'error')) {
        let errText = cur.error || t('common.error')
        if (cur.error?.includes('active provider') || cur.error?.includes('No summary model')) {
          errText = t('summary.model_not_configured')
        } else if (
          cur.error?.toLowerCase().includes('api key') ||
          cur.error?.includes('invalid_api_key') ||
          cur.error?.includes('unauthorized')
        ) {
          errText = t('agent.error.api_key')
        } else if (
          cur.error?.includes('timed out') ||
          cur.error?.includes('AbortError') ||
          cur.error?.includes('timeout')
        ) {
          errText = t('summary.generation_timeout')
        } else if (
          cur.error?.includes('Generated content was empty') ||
          // eslint-disable-next-line i18n-chinese/no-hardcoded-chinese
          cur.error?.includes('生成内容为空')
        ) {
          errText = t(
            'summary.error.empty_content',
            '生成内容为空，请检查模型思考配置、输出限制或尝试更换其他模型'
          )
        }
        toast.showError(`${t('summary.generation_failed')}: ${errText}`)
      }
    })
    prevStatesRef.current = generationStates
  }, [generationStates, t, toast])

  useEffect(() => {
    if (assistantFallbackTick <= 0) return
    if (assistantFallbackTick === prevAssistantFallbackTickRef.current) return
    prevAssistantFallbackTickRef.current = assistantFallbackTick
    toast.showWarning(t('settings.summary_generation_assistant_missing'))
  }, [assistantFallbackTick, t, toast])

  const handleCopyContext = async () => {
    try {
      if (!services?.buildSharedContext) {
        toast.showError(t('common.copy_failed'))
        return
      }
      const contextText = await services.buildSharedContext(
        lookbackMonths,
        i18n.language,
        copyPrefix
      )
      if (contextText) {
        await Clipboard.setStringAsync(contextText)
        toast.showSuccess(t('summary.toast_copied'))
      } else {
        toast.showWarning(t('summary.no_data_to_copy'))
      }
    } catch (e) {
      logger.error('复制共同回忆失败', e instanceof Error ? e : String(e))
      toast.showError(t('common.copy_failed'))
    }
  }

  const handleBatchGenerate = async () => {
    if (isBatchGenerating) return
    const isConfigured = await checkModelConfigured()
    if (!isConfigured) return

    setIsBatchGenerating(true)

    const pendingTasks = missingSummaries.filter((mp) => {
      const uKey = buildSummaryTaskKey(mp.type, mp.startDate)
      const state = generationStates[uKey]
      return !state || state.status === 'pending' || state.status === 'error'
    })

    if (pendingTasks.length > 0) {
      await queueGeneration(pendingTasks, concurrencyLimit)
      toast.showSuccess(t('summary.batch_queued').replace('$count', String(pendingTasks.length)))
    } else {
      toast.showInfo(t('summary.all_processing'))
    }

    setTimeout(() => setIsBatchGenerating(false), 800)
  }

  const handleStopGeneration = useCallback(async () => {
    await stopGeneration()
    toast.showSuccess(t('summary.generation_stopped'))
  }, [stopGeneration, t, toast])

  const handleConcurrencyChange = useCallback(
    (n: number) => {
      setConcurrencyLimit(n)
      setConcurrency(n)
    },
    [setConcurrency]
  )

  const handleOpenGallery = useCallback(() => setActiveTab('gallery'), [])
  const handleDetectMissing = useCallback(() => {
    void refreshMissing()
  }, [refreshMissing])

  const handleRescan = useCallback(async () => {
    if (!services?.bootstrapper || isRescanning || storageIndexing) return
    setIsRescanning(true)
    try {
      await services.bootstrapper.resyncActiveVaultSummaryStats()
      await refreshData()
      emitSyncMutation('resync-complete', 'manual-rescan')
      toast.showSuccess(t('summary.rescan_success'))
    } catch (e) {
      logger.warn('[SummaryScreen] rescan failed:', e instanceof Error ? e : String(e))
      toast.showError(t('summary.rescan_failed'))
    } finally {
      setIsRescanning(false)
    }
  }, [isRescanning, refreshData, services, storageIndexing, t, toast])

  const handleRescanPress = useCallback(() => {
    void handleRescan()
  }, [handleRescan])

  const handleQueueSingle = useCallback(
    async (item: (typeof missingSummaries)[number]) => {
      const isConfigured = await checkModelConfigured()
      if (isConfigured) {
        queueGeneration([item], concurrencyLimit)
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [concurrencyLimit, queueGeneration, services]
  )

  const showIndexingState =
    (storageIndexing || vaultSwitching) && stats.totalDiaryCount === 0 && summaries.length === 0

  return (
    <>
      <StatusBar
        barStyle={isDark ? 'light-content' : 'dark-content'}
        backgroundColor={colors.bgApp}
      />
      <ScreenSafeArea preset="tab" style={{ backgroundColor: colors.bgApp }}>
        <View style={[styles.container, { backgroundColor: colors.bgApp }]}>
          <SummaryTabBar activeTab={activeTab} onTabChange={setActiveTab} />

          <View style={styles.sliderContainer}>
            <Animated.View
              style={[styles.sliderTrack, { width: width * 2 }, animatedContainerStyle]}
            >
              <Animated.View
                style={[styles.sliderPage, { width }, styles.panelPage, panelFadeStyle]}
              >
                {showIndexingState ? (
                  <View style={styles.indexingState}>
                    <ShimmerLoadingText
                      visible
                      mode="inline"
                      label={t('storage.indexing_title', '正在恢复日记索引')}
                      fadeInMs={0}
                      style={styles.indexingShimmer}
                    />
                    <Text style={[styles.indexingDesc, { color: colors.textSecondary }]}>
                      {t(
                        'storage.indexing_desc',
                        '数据没有丢失。白守已经连接到本地存储，正在扫描日记、会话和总结；数据较多时可能需要约一分钟。'
                      )}
                    </Text>
                  </View>
                ) : (
                  <ScrollView
                    contentContainerStyle={[styles.panelContent, styles.panelScrollContent]}
                    indicatorStyle={scrollIndicatorStyle(isDark)}
                    showsVerticalScrollIndicator={false}
                  >
                    <View style={styles.dashboardSection}>
                      <DashboardHeroBanner
                        diaryCount={stats.totalDiaryCount}
                        summaryCount={
                          stats.totalWeeklyCount +
                          stats.totalMonthlyCount +
                          stats.totalQuarterlyCount +
                          stats.totalYearlyCount
                        }
                        onOpenGallery={handleOpenGallery}
                      />
                      <View style={isWide ? styles.wideLayout : styles.narrowLayout}>
                        <View style={isWide ? styles.flex1 : undefined}>
                          <DashboardSharedMemoryCard
                            lookbackMonths={lookbackMonths}
                            onMonthsChanged={setLookbackMonths}
                            onCopyContext={handleCopyContext}
                            copyPreview={copyPreview}
                            copyPreviewLoading={copyPreviewLoading}
                            copyPrefix={copyPrefix}
                            onCopyPrefixChange={setCopyPrefix}
                          />
                        </View>
                        <View style={isWide ? styles.flex1 : undefined}>
                          <DashboardStatsCard
                            {...stats}
                            onRescan={handleRescanPress}
                            rescanning={isRescanning || storageIndexing}
                          />
                        </View>
                      </View>
                    </View>

                    <ActivityHeatmap
                      data={activityData}
                      year={selectedYear}
                      availableYears={availableYears}
                      onYearChange={setSelectedYear}
                    />

                    <SummaryMissingSection
                      missingSummaries={missingSummaries}
                      generationStates={generationStates}
                      stats={stats}
                      isBatchGenerating={isBatchGenerating}
                      isDetectingMissing={isDetectingMissing}
                      concurrencyLimit={concurrencyLimit}
                      onBatchGenerate={handleBatchGenerate}
                      onStopGeneration={handleStopGeneration}
                      onConcurrencyChange={handleConcurrencyChange}
                      onQueueSingle={handleQueueSingle}
                      onDetectMissing={handleDetectMissing}
                    />
                  </ScrollView>
                )}
              </Animated.View>
              <Animated.View style={[styles.sliderPage, { width }, galleryFadeStyle]}>
                <SummaryGalleryView
                  summaries={summaries}
                  loading={
                    galleryLoading || vaultSwitching || (storageIndexing && summaries.length === 0)
                  }
                  onRefreshData={refreshData}
                  onSummaryDeleted={removeSummaryLocally}
                />
              </Animated.View>
            </Animated.View>
          </View>
        </View>
      </ScreenSafeArea>
    </>
  )
}

const styles = StyleSheet.create({
  container: {
    flex: 1
  },
  indexingState: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: sharedTokens.spacing.xl,
    gap: sharedTokens.spacing.smPlus
  },
  indexingShimmer: {
    flex: 0,
    paddingHorizontal: 0
  },
  indexingDesc: {
    fontSize: mobileTypography.secondary.fontSize,
    lineHeight: 22,
    textAlign: 'center'
  },
  sliderContainer: {
    flex: 1,
    overflow: 'hidden'
  },
  sliderTrack: {
    flexDirection: 'row',
    flex: 1
  },
  sliderPage: {
    flex: 1
  },
  panelPage: {
    paddingTop: sharedTokens.spacing.mdTight
  },
  panelScrollContent: {
    paddingHorizontal: sharedTokens.spacing.md,
    maxWidth: 1200,
    width: '100%',
    alignSelf: 'center'
  },
  content: {
    flex: 1,
    paddingHorizontal: sharedTokens.spacing.mdTight,
    paddingTop: sharedTokens.spacing.mdTight,
    maxWidth: 1200,
    width: '100%',
    alignSelf: 'center'
  },
  contentGallery: {
    paddingHorizontal: 0,
    paddingTop: 0,
    paddingBottom: 0,
    minHeight: 0
  },
  panelContent: {
    gap: sharedTokens.spacing.xl,
    paddingBottom: sharedTokens.spacing.xlPlus
  },
  dashboardSection: {
    gap: sharedTokens.spacing.mdTight
  },
  wideLayout: {
    flexDirection: 'row',
    gap: sharedTokens.spacing.lg
  },
  narrowLayout: {
    flexDirection: 'column',
    gap: sharedTokens.spacing.lg
  },
  flex1: {
    flex: 1,
    minWidth: 0
  }
})
