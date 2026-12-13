import React, { useEffect, useRef, useState } from 'react'
import { Animated, Easing, StyleSheet, TouchableOpacity, View } from 'react-native'
import Svg, { Path } from 'react-native-svg'
import { useTranslation } from 'react-i18next'
import { Check, Cloud, RefreshCw } from 'lucide-react-native'
import { useNativeTheme } from '@baishou/ui/native'
import { sharedTokens } from '@baishou/ui/theme/tokens'
import type { MobileDiarySyncMode } from '../../../providers/mobile-sync-entry-visibility.util'
import {
  DIARY_SYNC_CLOUD_BUTTON_SIZE as BUTTON_SIZE,
  DIARY_SYNC_WAVE_BODY_HEIGHT as WAVE_BODY_HEIGHT,
  DIARY_SYNC_WAVE_CREST_HEIGHT as WAVE_CREST_HEIGHT,
  DIARY_SYNC_WAVE_PATH_D as WAVE_PATH_D,
  DIARY_SYNC_WAVE_PERIOD as WAVE_PERIOD,
  DIARY_SYNC_WAVE_STRIP_WIDTH as WAVE_STRIP_WIDTH,
  resolveOfficialCloudMobileWaveRatio
} from './diary-sync-cloud-wave.util'

export interface DiarySyncCloudButtonProps {
  syncMode: Exclude<MobileDiarySyncMode, null>
  isSyncing: boolean
  progressPercent?: number | null
  hasPendingSync?: boolean
  justSynced?: boolean
  isServerDisconnected?: boolean
  /** 所在页面是否可见；切至其他 Tab 时暂停呼吸与水波循环，避免后台常驻唤醒 Choreographer */
  animate?: boolean
  onPress: () => void
}

/**
 * 移动端日记页顶栏「小云朵」同步入口（视觉与三态反馈对齐桌面端 OfficialCloudTitleBarPill）：
 * - 官方云同步：
 *   - 同步中：底部双层水波随同步进度缓缓上升，完成瞬间漫顶填满后淡出切换为绿色 Check；
 *   - 刚刚同步完成（2.5s）：绿色 Check；
 *   - 小云朵 + 右下角三色状态圆点（绿色呼吸=已连通且全部同步完成 / 琥珀色=有待同步变更 / 红色=当前没连上服务器）；
 * - 自建 S3 / WebDAV 增量同步：同步中平滑旋转 RefreshCw，常驻纯净按钮。
 */
export const DiarySyncCloudButton: React.FC<DiarySyncCloudButtonProps> = ({
  syncMode,
  isSyncing,
  progressPercent = null,
  hasPendingSync = false,
  justSynced = false,
  isServerDisconnected = false,
  animate = true,
  onPress
}) => {
  const { t } = useTranslation()
  const { colors, isDark } = useNativeTheme()
  const spinAnim = useRef(new Animated.Value(0)).current
  const breathAnim = useRef(new Animated.Value(0.95)).current
  const wavePhaseAnim = useRef(new Animated.Value(0)).current
  const fillAnim = useRef(new Animated.Value(0)).current
  const waveOpacityAnim = useRef(new Animated.Value(0)).current
  const wasOfficialSyncingRef = useRef(false)
  const highWaterRatioRef = useRef(0)
  const [isCompletingWave, setIsCompletingWave] = useState(false)

  const isOfficialCloud = syncMode === 'official-cloud'
  const isSelfHostedSyncing = !isOfficialCloud && isSyncing
  const isOfficialSyncing = isOfficialCloud && isSyncing
  const showOfficialWave = isOfficialCloud && (isSyncing || isCompletingWave)
  const effectiveDisconnected = isOfficialCloud && isServerDisconnected
  const effectivePending = isOfficialCloud && !effectiveDisconnected && hasPendingSync
  const showJustSynced =
    isOfficialCloud &&
    !isSyncing &&
    !isCompletingWave &&
    !effectiveDisconnected &&
    !effectivePending &&
    justSynced
  const showBreathingDot =
    isOfficialCloud &&
    !isSyncing &&
    !isCompletingWave &&
    !showJustSynced &&
    !effectiveDisconnected &&
    !effectivePending

  useEffect(() => {
    if (!animate || !isSelfHostedSyncing) {
      spinAnim.setValue(0)
      return
    }
    const loop = Animated.loop(
      Animated.timing(spinAnim, {
        toValue: 1,
        duration: 1200,
        easing: Easing.linear,
        useNativeDriver: true
      })
    )
    loop.start()
    return () => {
      loop.stop()
      spinAnim.setValue(0)
    }
  }, [animate, isSelfHostedSyncing, spinAnim])

  useEffect(() => {
    if (!animate || !showOfficialWave) {
      wavePhaseAnim.setValue(0)
      return
    }
    wavePhaseAnim.setValue(0)
    const loop = Animated.loop(
      Animated.timing(wavePhaseAnim, {
        toValue: 1,
        duration: 1350,
        easing: Easing.linear,
        useNativeDriver: true
      })
    )
    loop.start()
    return () => {
      loop.stop()
      wavePhaseAnim.setValue(0)
    }
  }, [animate, showOfficialWave, wavePhaseAnim])

  useEffect(() => {
    let completionTimer: ReturnType<typeof setTimeout> | null = null

    if (isOfficialSyncing) {
      const nextRatio = resolveOfficialCloudMobileWaveRatio(
        wasOfficialSyncingRef.current ? highWaterRatioRef.current : 0,
        progressPercent
      )
      if (!wasOfficialSyncingRef.current) {
        wasOfficialSyncingRef.current = true
        setIsCompletingWave(false)
        highWaterRatioRef.current = nextRatio
        fillAnim.setValue(0)
        waveOpacityAnim.setValue(1)
        Animated.timing(fillAnim, {
          toValue: nextRatio,
          duration: sharedTokens.animation.normal,
          easing: Easing.out(Easing.cubic),
          useNativeDriver: true
        }).start()
      } else if (nextRatio > highWaterRatioRef.current) {
        highWaterRatioRef.current = nextRatio
        Animated.timing(fillAnim, {
          toValue: nextRatio,
          duration: sharedTokens.animation.normal,
          easing: Easing.out(Easing.cubic),
          useNativeDriver: true
        }).start()
      }
    } else if (wasOfficialSyncingRef.current) {
      wasOfficialSyncingRef.current = false
      const completedCleanly = isOfficialCloud && !effectiveDisconnected && !effectivePending
      if (completedCleanly) {
        setIsCompletingWave(true)
        const fillDuration = sharedTokens.animation.swift
        const fadeDuration = sharedTokens.animation.fast
        Animated.sequence([
          Animated.timing(fillAnim, {
            toValue: 1,
            duration: fillDuration,
            easing: Easing.out(Easing.cubic),
            useNativeDriver: true
          }),
          Animated.timing(waveOpacityAnim, {
            toValue: 0,
            duration: fadeDuration,
            easing: Easing.inOut(Easing.ease),
            useNativeDriver: true
          })
        ]).start()
        completionTimer = setTimeout(
          () => {
            highWaterRatioRef.current = 0
            fillAnim.setValue(0)
            waveOpacityAnim.setValue(0)
            setIsCompletingWave(false)
          },
          fillDuration + fadeDuration + 20
        )
      } else {
        highWaterRatioRef.current = 0
        fillAnim.setValue(0)
        waveOpacityAnim.setValue(0)
        setIsCompletingWave(false)
      }
    }

    return () => {
      if (completionTimer !== null) {
        clearTimeout(completionTimer)
      }
    }
  }, [
    effectiveDisconnected,
    effectivePending,
    fillAnim,
    isOfficialCloud,
    isOfficialSyncing,
    progressPercent,
    waveOpacityAnim
  ])

  useEffect(() => {
    if (!animate || !showBreathingDot) {
      breathAnim.setValue(0.95)
      return
    }
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(breathAnim, {
          toValue: 0.45,
          duration: 1400,
          easing: Easing.inOut(Easing.ease),
          useNativeDriver: true
        }),
        Animated.timing(breathAnim, {
          toValue: 0.95,
          duration: 1400,
          easing: Easing.inOut(Easing.ease),
          useNativeDriver: true
        })
      ])
    )
    loop.start()
    return () => {
      loop.stop()
      breathAnim.setValue(0.95)
    }
  }, [animate, breathAnim, showBreathingDot])

  const spinRotate = spinAnim.interpolate({
    inputRange: [0, 1],
    outputRange: ['0deg', '360deg']
  })

  const fillTranslateY = fillAnim.interpolate({
    inputRange: [0, 1],
    outputRange: [BUTTON_SIZE, -WAVE_CREST_HEIGHT]
  })

  const frontWaveTranslateX = wavePhaseAnim.interpolate({
    inputRange: [0, 1],
    outputRange: [0, -WAVE_PERIOD]
  })

  const backWaveTranslateX = wavePhaseAnim.interpolate({
    inputRange: [0, 1],
    outputRange: [-WAVE_PERIOD, 0]
  })

  const backWaveFill = `rgba(${colors.primaryRgb}, ${isDark ? 0.24 : 0.17})`
  const frontWaveFill = `rgba(${colors.primaryRgb}, ${isDark ? 0.4 : 0.29})`

  const statusDotColor = !isOfficialCloud
    ? null
    : effectiveDisconnected
      ? colors.error
      : effectivePending
        ? colors.warning
        : colors.success

  const clampedPctLabel =
    isOfficialSyncing && typeof progressPercent === 'number' && Number.isFinite(progressPercent)
      ? ` ${Math.min(99, Math.max(1, Math.round(progressPercent)))}%`
      : ''

  const accessibilityLabel = isSyncing
    ? isOfficialCloud
      ? `${t('titlebar.official_auto_syncing', '官方自动同步中…')}${clampedPctLabel}`
      : t('data_sync.syncing', '同步中…')
    : !isOfficialCloud
      ? t('data_sync.sync_now', '立即同步')
      : effectiveDisconnected
        ? t('titlebar.official_auto_sync_disconnected', '未连接')
        : effectivePending
          ? t('titlebar.official_auto_sync_pending', '待同步')
          : showJustSynced
            ? t('titlebar.official_auto_sync_done', '已同步')
            : t('titlebar.official_auto_sync', '官方自动同步')

  return (
    <TouchableOpacity
      onPress={onPress}
      disabled={isSyncing}
      activeOpacity={0.75}
      style={[
        styles.button,
        {
          backgroundColor: colors.bgSurface,
          borderColor: showOfficialWave ? colors.borderStrong : colors.borderControl
        }
      ]}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      accessibilityState={{ disabled: isSyncing, busy: isSyncing }}
    >
      {showOfficialWave ? (
        <Animated.View pointerEvents="none" style={[styles.waveClip, { opacity: waveOpacityAnim }]}>
          <Animated.View
            style={[
              styles.waveRisingCarrier,
              {
                transform: [{ translateY: fillTranslateY }]
              }
            ]}
          >
            <Animated.View
              style={[
                styles.waveStrip,
                styles.backWaveOffset,
                { transform: [{ translateX: backWaveTranslateX }] }
              ]}
            >
              <Svg
                width={WAVE_STRIP_WIDTH}
                height={WAVE_BODY_HEIGHT}
                viewBox={`0 0 ${WAVE_STRIP_WIDTH} ${WAVE_BODY_HEIGHT}`}
              >
                <Path d={WAVE_PATH_D} fill={backWaveFill} />
              </Svg>
            </Animated.View>
            <Animated.View
              style={[styles.waveStrip, { transform: [{ translateX: frontWaveTranslateX }] }]}
            >
              <Svg
                width={WAVE_STRIP_WIDTH}
                height={WAVE_BODY_HEIGHT}
                viewBox={`0 0 ${WAVE_STRIP_WIDTH} ${WAVE_BODY_HEIGHT}`}
              >
                <Path d={WAVE_PATH_D} fill={frontWaveFill} />
              </Svg>
            </Animated.View>
          </Animated.View>
        </Animated.View>
      ) : null}

      {isSelfHostedSyncing ? (
        <Animated.View style={{ transform: [{ rotate: spinRotate }] }}>
          <RefreshCw size={17} color={colors.textSecondary} strokeWidth={2} />
        </Animated.View>
      ) : showOfficialWave ? (
        <View style={styles.foregroundIcon}>
          <Cloud size={18} color={colors.textPrimary} strokeWidth={2} />
        </View>
      ) : showJustSynced ? (
        <Check size={17} color={colors.success} strokeWidth={2.2} />
      ) : (
        <View style={styles.cloudWrap}>
          <Cloud size={18} color={colors.textPrimary} strokeWidth={2} />
          {statusDotColor ? (
            <Animated.View
              style={[
                styles.statusDot,
                {
                  backgroundColor: statusDotColor,
                  borderColor: colors.bgSurface,
                  opacity: showBreathingDot ? breathAnim : 1
                }
              ]}
            />
          ) : null}
        </View>
      )}
    </TouchableOpacity>
  )
}

const styles = StyleSheet.create({
  button: {
    width: BUTTON_SIZE,
    height: BUTTON_SIZE,
    borderRadius: sharedTokens.radius.sm,
    borderWidth: 1,
    overflow: 'hidden',
    alignItems: 'center',
    justifyContent: 'center'
  },
  waveClip: {
    ...StyleSheet.absoluteFillObject,
    overflow: 'hidden'
  },
  waveRisingCarrier: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    height: WAVE_BODY_HEIGHT
  },
  waveStrip: {
    position: 'absolute',
    top: 0,
    left: 0,
    width: WAVE_STRIP_WIDTH,
    height: WAVE_BODY_HEIGHT
  },
  backWaveOffset: {
    top: -1.5
  },
  foregroundIcon: {
    zIndex: 1,
    alignItems: 'center',
    justifyContent: 'center'
  },
  cloudWrap: {
    width: 22,
    height: 20,
    alignItems: 'center',
    justifyContent: 'center'
  },
  statusDot: {
    position: 'absolute',
    right: 0,
    bottom: 0,
    width: 8,
    height: 8,
    borderRadius: sharedTokens.radius.full,
    borderWidth: 1.5
  }
})
