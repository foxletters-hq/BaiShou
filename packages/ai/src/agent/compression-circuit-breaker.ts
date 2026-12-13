import {
  COMPRESSION_CIRCUIT_BREAKER_COOLDOWN_MS,
  COMPRESSION_CIRCUIT_BREAKER_FAILURE_THRESHOLD,
  COMPRESSION_CIRCUIT_BREAKER_MESSAGE_DELTA
} from './compression.constants'

interface SessionCompressionCircuitState {
  consecutiveFailures: number
  openedUntil: number
  lastFailedMessageCount: number
}

const circuitMap = new Map<string, SessionCompressionCircuitState>()

/**
 * 判断当前会话的自动压缩是否处于失败熔断冷却期：
 * - 手动重压或强制溢出恢复（force === true）始终绕过熔断器；
 * - 连续失败达到阈值后，在冷却窗口内且新增消息不足时直接跳过，避免每轮发消息前白等模型超时/报错。
 */
export function isCompressionCircuitOpen(
  sessionId: string,
  currentMessageCount: number,
  force = false,
  now = Date.now()
): boolean {
  if (force) return false
  const state = circuitMap.get(sessionId)
  if (!state) return false
  if (state.consecutiveFailures < COMPRESSION_CIRCUIT_BREAKER_FAILURE_THRESHOLD) {
    return false
  }
  if (now >= state.openedUntil) {
    return false
  }
  if (
    currentMessageCount - state.lastFailedMessageCount >=
    COMPRESSION_CIRCUIT_BREAKER_MESSAGE_DELTA
  ) {
    return false
  }
  return true
}

export function recordCompressionFailure(
  sessionId: string,
  currentMessageCount: number,
  now = Date.now()
): void {
  const prev = circuitMap.get(sessionId)
  const consecutiveFailures = (prev?.consecutiveFailures ?? 0) + 1
  const openedUntil =
    consecutiveFailures >= COMPRESSION_CIRCUIT_BREAKER_FAILURE_THRESHOLD
      ? now + COMPRESSION_CIRCUIT_BREAKER_COOLDOWN_MS
      : 0

  circuitMap.set(sessionId, {
    consecutiveFailures,
    openedUntil,
    lastFailedMessageCount: currentMessageCount
  })
}

export function recordCompressionSuccess(sessionId: string): void {
  circuitMap.delete(sessionId)
}

export function resetCompressionCircuitBreaker(sessionId?: string): void {
  if (sessionId) {
    circuitMap.delete(sessionId)
    return
  }
  circuitMap.clear()
}
