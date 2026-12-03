import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { advanceMonotonicSyncPercent } from '@baishou/shared'
import type { IncrementalSyncProgress } from '../services/mobile-incremental-sync.service'
import type { IncrementalSyncOverlayHandle } from './IncrementalSyncOverlayHost'

const MOBILE_WAVE_PROGRESS_THROTTLE_MS = 85

/**
 * 统一汇总移动端手动同步（Overlay 通道）与官方云后台自动同步进度，
 * 映射为单调不退的 `[1..99]` 百分比供顶栏波浪按钮消费。
 */
export function useMobileSyncMonotonicProgress(
  rawOverlayRef: React.RefObject<IncrementalSyncOverlayHandle | null>
) {
  const [syncProgressPercent, setSyncProgressPercent] = useState<number | null>(null)
  const currentPctRef = useRef<number | null>(null)
  const lastEmitMsRef = useRef(0)
  const pendingPctRef = useRef<number | null>(null)
  const throttleTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  const clearThrottleTimer = useCallback(() => {
    if (throttleTimerRef.current !== null) {
      clearTimeout(throttleTimerRef.current)
      throttleTimerRef.current = null
    }
    pendingPctRef.current = null
  }, [])

  const resetSyncProgress = useCallback(() => {
    clearThrottleTimer()
    lastEmitMsRef.current = 0
    currentPctRef.current = null
    setSyncProgressPercent(null)
  }, [clearThrottleTimer])

  const reportSyncProgress = useCallback(
    (event: IncrementalSyncProgress | null) => {
      if (!event) {
        resetSyncProgress()
        return
      }
      const nextPct = advanceMonotonicSyncPercent(currentPctRef.current, event)
      if (nextPct === null || nextPct === currentPctRef.current) return
      currentPctRef.current = nextPct

      const now = Date.now()
      const elapsed = now - lastEmitMsRef.current
      if (
        lastEmitMsRef.current === 0 ||
        nextPct >= 96 ||
        elapsed >= MOBILE_WAVE_PROGRESS_THROTTLE_MS
      ) {
        clearThrottleTimer()
        lastEmitMsRef.current = now
        setSyncProgressPercent(nextPct)
        return
      }

      pendingPctRef.current = nextPct
      if (throttleTimerRef.current === null) {
        throttleTimerRef.current = setTimeout(
          () => {
            throttleTimerRef.current = null
            if (pendingPctRef.current !== null) {
              lastEmitMsRef.current = Date.now()
              setSyncProgressPercent(pendingPctRef.current)
              pendingPctRef.current = null
            }
          },
          Math.max(1, MOBILE_WAVE_PROGRESS_THROTTLE_MS - elapsed)
        )
      }
    },
    [clearThrottleTimer, resetSyncProgress]
  )

  useEffect(() => {
    return () => {
      clearThrottleTimer()
    }
  }, [clearThrottleTimer])

  const overlayBridgeRef = useMemo<
    React.MutableRefObject<IncrementalSyncOverlayHandle | null>
  >(() => {
    const handle: IncrementalSyncOverlayHandle = {
      publish: (p) => {
        rawOverlayRef.current?.publish(p)
        reportSyncProgress(p)
      },
      reset: () => {
        rawOverlayRef.current?.reset()
        resetSyncProgress()
      }
    }
    return { current: handle }
  }, [rawOverlayRef, reportSyncProgress, resetSyncProgress])

  return {
    syncProgressPercent,
    reportSyncProgress,
    resetSyncProgress,
    overlayBridgeRef
  }
}
