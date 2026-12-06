import React, { useCallback, useEffect, useRef, useState } from 'react'
import styles from './TitleBar.module.css'

/** 两段完整 28px 竖向周期无缝衔接的波浪前锋闭合路径（左侧与实心水体平齐，右侧呈正弦波峰波谷） */
const VERTICAL_WAVE_CREST_PATH = 'M 0 0 L 4 0 Q 7.6 7, 4 14 T 4 28 T 4 42 T 4 56 L 0 56 Z'

export const OFFICIAL_CLOUD_PILL_INITIAL_WAVE_PCT = 10
const WAVE_COMPLETE_FILL_MS = 210
const WAVE_COMPLETE_FADE_MS = 160
const POST_SYNC_COMPLETE_SIGNAL_WINDOW_MS = 250

/**
 * 计算桌面顶栏官方云胶囊在同步进行中的单调横向水位百分比（范围 `[10, 99]`）：
 * - 规划起步但尚未收到进度百分比时给 `10%` 柔和初始水位；
 * - 收到进度后一点一点单调向右推进，保留 `[99% -> 100%]` 给同步完成瞬间的填满动画。
 */
export function resolveOfficialCloudPillWavePercent(
  previousHighWaterPct: number,
  rawPercent: number | null
): number {
  const safePrev = Number.isFinite(previousHighWaterPct) ? Math.max(0, previousHighWaterPct) : 0
  const incoming =
    typeof rawPercent === 'number' && Number.isFinite(rawPercent) && rawPercent > 0
      ? Math.min(99, Math.max(OFFICIAL_CLOUD_PILL_INITIAL_WAVE_PCT, Math.round(rawPercent)))
      : OFFICIAL_CLOUD_PILL_INITIAL_WAVE_PCT
  return Math.min(99, Math.max(safePrev, incoming))
}

export interface OfficialCloudPillWaveState {
  showWave: boolean
  isCompleting: boolean
  isFadingOut: boolean
  wavePct: number
}

export function useOfficialCloudPillWave(params: {
  isSyncing: boolean
  syncCompleted: boolean
  progressRatioPct: number | null
}): OfficialCloudPillWaveState {
  const { isSyncing, syncCompleted, progressRatioPct } = params
  const wasSyncingRef = useRef(false)
  const highWaterPctRef = useRef(0)
  const syncEndedAtMsRef = useRef(0)
  const completedForSessionRef = useRef(false)
  const fadeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const idleTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const [phase, setPhase] = useState<'idle' | 'active' | 'filling' | 'fading'>('idle')
  const [wavePct, setWavePct] = useState(0)

  const clearCompletionTimers = useCallback(() => {
    if (fadeTimerRef.current !== null) {
      clearTimeout(fadeTimerRef.current)
      fadeTimerRef.current = null
    }
    if (idleTimerRef.current !== null) {
      clearTimeout(idleTimerRef.current)
      idleTimerRef.current = null
    }
  }, [])

  const startCompletionFill = useCallback(() => {
    if (completedForSessionRef.current) return
    completedForSessionRef.current = true
    clearCompletionTimers()
    setPhase('filling')
    setWavePct(100)
    fadeTimerRef.current = setTimeout(() => {
      fadeTimerRef.current = null
      setPhase('fading')
    }, WAVE_COMPLETE_FILL_MS)
    idleTimerRef.current = setTimeout(() => {
      idleTimerRef.current = null
      setPhase('idle')
      setWavePct(0)
    }, WAVE_COMPLETE_FILL_MS + WAVE_COMPLETE_FADE_MS)
  }, [clearCompletionTimers])

  useEffect(() => {
    if (isSyncing) {
      clearCompletionTimers()
      completedForSessionRef.current = false
      const nextPct = resolveOfficialCloudPillWavePercent(
        wasSyncingRef.current ? highWaterPctRef.current : 0,
        progressRatioPct
      )
      wasSyncingRef.current = true
      highWaterPctRef.current = nextPct
      setPhase('active')
      setWavePct(nextPct)
      return
    }

    if (wasSyncingRef.current) {
      wasSyncingRef.current = false
      syncEndedAtMsRef.current = Date.now()
      highWaterPctRef.current = 0
      if (syncCompleted) {
        startCompletionFill()
      } else {
        setPhase('idle')
        setWavePct(0)
      }
      return
    }

    if (
      syncCompleted &&
      !completedForSessionRef.current &&
      syncEndedAtMsRef.current > 0 &&
      Date.now() - syncEndedAtMsRef.current <= POST_SYNC_COMPLETE_SIGNAL_WINDOW_MS
    ) {
      startCompletionFill()
    }
  }, [clearCompletionTimers, isSyncing, progressRatioPct, startCompletionFill, syncCompleted])

  useEffect(() => {
    return () => {
      clearCompletionTimers()
    }
  }, [clearCompletionTimers])

  return {
    showWave: isSyncing || phase !== 'idle',
    isCompleting: !isSyncing && (phase === 'filling' || phase === 'fading'),
    isFadingOut: !isSyncing && phase === 'fading',
    wavePct: isSyncing
      ? resolveOfficialCloudPillWavePercent(highWaterPctRef.current, progressRatioPct)
      : wavePct
  }
}

export const OfficialCloudPillWave: React.FC<{
  wavePct: number
  isCompleting: boolean
  isFadingOut: boolean
}> = ({ wavePct, isCompleting, isFadingOut }) => {
  const cssVars = { '--sync-wave-pct': `${wavePct}%` } as React.CSSProperties

  return (
    <span
      className={`${styles.officialAutoSyncWaveTrack} ${
        isFadingOut ? styles.officialAutoSyncWaveTrackFading : ''
      }`}
      data-testid="official-cloud-pill-wave"
      data-wave-pct={wavePct}
      aria-hidden="true"
    >
      <span
        className={`${styles.officialAutoSyncWaveFill} ${
          isCompleting ? styles.officialAutoSyncWaveFillCompleting : ''
        }`}
        style={cssVars}
      >
        <span className={styles.officialAutoSyncWaveBody} />
        <svg
          className={`${styles.officialAutoSyncWaveCrest} ${styles.officialAutoSyncWaveCrestBack}`}
          viewBox="0 0 8 56"
          preserveAspectRatio="none"
        >
          <path d={VERTICAL_WAVE_CREST_PATH} />
        </svg>
        <svg
          className={styles.officialAutoSyncWaveCrest}
          viewBox="0 0 8 56"
          preserveAspectRatio="none"
        >
          <path d={VERTICAL_WAVE_CREST_PATH} />
        </svg>
      </span>
    </span>
  )
}
