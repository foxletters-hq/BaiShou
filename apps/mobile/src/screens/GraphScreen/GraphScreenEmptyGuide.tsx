import React, { useRef } from 'react'
import { ActivityIndicator, Text, View } from 'react-native'
import { useTranslation } from 'react-i18next'
import { Button, useNativeTheme } from '@baishou/ui/native'
import { sharedTokens } from '@baishou/ui/theme/tokens'
import { mobileGraphExtractQueue } from '@/src/services/mobile-graph-extract-queue.service'
import { getCachedMobileRagState } from '@/src/services/mobile-rag-runtime-cache'
import { styles } from './GraphScreen.styles'
import type { GraphCostEstimate } from './graph-screen.types'
import { useGraphLiveOrganizing } from './useGraphLiveOrganizing'

export function GraphScreenEmptyGuide(props: {
  estimate: GraphCostEstimate | null
  pendingCount: number
  onStartOrganize: () => void
  onDismissGuide: () => void
}) {
  const { t } = useTranslation()
  const { colors } = useNativeTheme()
  const live = useGraphLiveOrganizing()
  const pressLockRef = useRef(false)

  const handleStartOrganize = () => {
    if (
      live.isOrganizing ||
      getCachedMobileRagState().isRunning ||
      mobileGraphExtractQueue.isRunning ||
      pressLockRef.current
    ) {
      return
    }
    pressLockRef.current = true
    Promise.resolve(props.onStartOrganize()).finally(() => {
      setTimeout(() => {
        pressLockRef.current = false
      }, 400)
    })
  }

  return (
    <View style={styles.guide}>
      {live.isOrganizing ? (
        <>
          <View
            style={{
              flexDirection: 'row',
              alignItems: 'center',
              gap: sharedTokens.spacing.xsPlus
            }}
          >
            <ActivityIndicator size="small" color={colors.primary} />
            <Text style={[styles.guideTitle, { color: colors.textPrimary }]}>
              {t('graph.empty_organizing_title', '正在整理关系图谱…')}
            </Text>
          </View>
          {live.stageText ? (
            <Text style={[styles.guideBody, { color: colors.primary, fontWeight: '500' }]}>
              {live.stageText}
            </Text>
          ) : null}
          <Text style={[styles.guideBody, { color: colors.textSecondary }]}>
            {t(
              'graph.empty_organizing_body',
              '正在后台整理日记，首篇完成后节点将自动浮现，整理期间可随时离开本页。'
            )}
          </Text>
        </>
      ) : (
        <>
          <Text style={[styles.guideTitle, { color: colors.textPrimary }]}>
            {t('graph.empty_guide_title', '还没有开始整理你的人生关系图')}
          </Text>
          <Text style={[styles.guideBody, { color: colors.textSecondary }]}>
            {t(
              'graph.empty_guide_body',
              '有 {{count}} 篇还没整理。点「开始整理记忆」会补齐向量并整理关系图谱。',
              {
                count: props.estimate?.entryCount ?? props.pendingCount
              }
            )}
          </Text>
        </>
      )}
      <View style={styles.row}>
        <Button
          variant="outlined"
          size="sm"
          disabled={live.isOrganizing}
          onPress={handleStartOrganize}
        >
          {live.isOrganizing
            ? t('graph.empty_organizing_btn', '整理进行中…')
            : t('memory.start_organize', '开始整理记忆')}
        </Button>
        {!live.isOrganizing ? (
          <Button variant="outlined" size="sm" onPress={props.onDismissGuide}>
            {t('graph.later', '以后再说')}
          </Button>
        ) : null}
      </View>
    </View>
  )
}
