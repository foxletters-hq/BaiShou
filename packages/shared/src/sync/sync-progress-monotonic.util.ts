import type { SyncProgressEvent } from '../types/version-control.types'

export interface SyncProgressPercentInput {
  phase?: SyncProgressEvent['phase']
  current?: number
  total?: number
  fileBytesDone?: number
  fileBytesTotal?: number
}

function clampUnitRatio(current: number | undefined, total: number | undefined): number {
  if (!total || total <= 0 || !Number.isFinite(total)) return 0
  const safeCurrent = Number.isFinite(current) ? Math.max(0, current ?? 0) : 0
  return Math.min(1, safeCurrent / total)
}

function resolveSyncingRatioWithBytes(event: SyncProgressPercentInput): number {
  if (!event.total || event.total <= 0 || !Number.isFinite(event.total)) return 0
  const baseCurrent = Number.isFinite(event.current) ? Math.max(0, event.current ?? 0) : 0
  const hasByteSlice =
    baseCurrent < event.total &&
    typeof event.fileBytesTotal === 'number' &&
    Number.isFinite(event.fileBytesTotal) &&
    event.fileBytesTotal > 0 &&
    typeof event.fileBytesDone === 'number' &&
    Number.isFinite(event.fileBytesDone) &&
    event.fileBytesDone > 0
  const fileFraction = hasByteSlice
    ? Math.min(0.99, Math.max(0, event.fileBytesDone! / event.fileBytesTotal!))
    : 0
  return clampUnitRatio(baseCurrent + fileFraction, event.total)
}

/**
 * Maps multi-phase sync progress events (`scanning` -> `comparing` -> `syncing` -> `finalizing`)
 * onto a single continuous [1..99] percentage band so UI progress bars never jump
 * `0% -> 100% -> null -> 0% -> 100% -> 37%` across phases.
 */
export function mapSyncPhaseProgressToPercent(event: SyncProgressPercentInput): number {
  const ratio = clampUnitRatio(event.current, event.total)
  switch (event.phase) {
    case 'scanning':
      return event.total && event.total > 0 ? 1 + Math.round(ratio * 11) : 2
    case 'comparing':
      return 12 + Math.round(ratio * 6)
    case 'syncing': {
      const syncingRatio = resolveSyncingRatioWithBytes(event)
      return event.total && event.total > 0 ? 18 + Math.round(syncingRatio * 77) : 18
    }
    case 'finalizing':
      return event.total && event.total > 0 && (event.current ?? 0) >= event.total ? 99 : 96
    default: {
      const fallbackRatio = resolveSyncingRatioWithBytes(event)
      return event.total && event.total > 0
        ? Math.min(99, Math.max(1, Math.round(fallbackRatio * 99)))
        : 1
    }
  }
}

/**
 * Advances monotonic sync progress percentage within a single active sync session.
 * Never decreases while `event` is non-null; returns `null` when `event` is cleared.
 */
export function advanceMonotonicSyncPercent(
  previousPercent: number | null,
  event: SyncProgressPercentInput | null | undefined
): number | null {
  if (!event) return null
  const mapped = mapSyncPhaseProgressToPercent(event)
  const prev = previousPercent !== null && Number.isFinite(previousPercent) ? previousPercent : 0
  return Math.min(99, Math.max(1, prev, mapped))
}

export const INCREMENTAL_SYNC_PROGRESS_THROTTLE_MS = 85

export function createThrottledSyncProgressPublisher(
  emit: (progress: SyncProgressEvent) => void,
  intervalMs: number = INCREMENTAL_SYNC_PROGRESS_THROTTLE_MS
): {
  publish: (progress: SyncProgressEvent) => void
  flush: () => void
  cancel: () => void
} {
  let lastEmitAt = 0
  let lastPhase: SyncProgressEvent['phase'] | null = null
  let pending: SyncProgressEvent | null = null
  let timer: ReturnType<typeof setTimeout> | null = null
  let cancelled = false

  const clearTimer = () => {
    if (timer !== null) {
      clearTimeout(timer)
      timer = null
    }
  }

  const emitNow = (progress: SyncProgressEvent, now: number) => {
    if (cancelled) return
    clearTimer()
    pending = null
    lastEmitAt = now
    lastPhase = progress.phase
    emit(progress)
  }

  return {
    publish(progress: SyncProgressEvent) {
      if (cancelled) return
      const now = Date.now()
      const isPhaseChange = lastPhase !== progress.phase
      const isTerminalTick = progress.total > 0 && progress.current >= progress.total
      const elapsed = now - lastEmitAt

      if (lastEmitAt === 0 || isPhaseChange || isTerminalTick || elapsed >= intervalMs) {
        emitNow(progress, now)
        return
      }

      pending = progress
      if (timer === null) {
        timer = setTimeout(
          () => {
            timer = null
            if (!cancelled && pending) {
              emitNow(pending, Date.now())
            }
          },
          Math.max(1, intervalMs - elapsed)
        )
      }
    },
    flush() {
      if (cancelled) return
      if (pending) {
        emitNow(pending, Date.now())
      } else {
        clearTimer()
      }
    },
    cancel() {
      cancelled = true
      clearTimer()
      pending = null
    }
  }
}
