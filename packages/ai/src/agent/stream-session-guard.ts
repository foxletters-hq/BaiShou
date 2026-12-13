interface SessionStreamClaim {
  generation: number
  abortController: AbortController
  /** 因切目录/切库/归档恢复等运行时拆解中止：禁止落库与写盘，避免触碰即将关闭的旧 DB */
  discardOutput: boolean
}

const sessionClaims = new Map<string, SessionStreamClaim>()
/** 在 claim 之前收到的 stop：下一次 claim 立即 aborted，避免配置阶段取消落空 */
const pendingStopSessionIds = new Set<string>()
const settleWaiters = new Set<() => void>()
let nextGeneration = 0

function notifySettleWaitersIfIdle(): void {
  if (sessionClaims.size > 0 || settleWaiters.size === 0) return
  const waiters = Array.from(settleWaiters)
  settleWaiters.clear()
  for (const resolve of waiters) {
    resolve()
  }
}

export interface AgentStreamSessionClaim {
  generation: number
  signal: AbortSignal
  abort: () => void
}

/**
 * 声明会话级流式生成权：中止同会话旧流，返回新 claim。
 * 用于防止快速重试导致多条并行流各自落盘。
 */
export function claimAgentStreamSession(sessionId: string): AgentStreamSessionClaim {
  const generation = ++nextGeneration

  const prev = sessionClaims.get(sessionId)
  prev?.abortController.abort()

  const abortController = new AbortController()
  if (pendingStopSessionIds.has(sessionId)) {
    pendingStopSessionIds.delete(sessionId)
    abortController.abort()
  }
  sessionClaims.set(sessionId, { generation, abortController, discardOutput: false })

  return {
    generation,
    signal: abortController.signal,
    abort: () => abortController.abort()
  }
}

export function isAgentStreamSessionClaimActive(sessionId: string, generation: number): boolean {
  return sessionClaims.get(sessionId)?.generation === generation
}

export function isAgentStreamClaimDiscardingOutput(
  sessionId: string,
  generation?: number
): boolean {
  const claim = sessionClaims.get(sessionId)
  if (!claim) return false
  if (generation !== undefined && claim.generation !== generation) return false
  return claim.discardOutput
}

export function releaseAgentStreamSession(sessionId: string, generation: number): void {
  const claim = sessionClaims.get(sessionId)
  if (claim?.generation === generation) {
    sessionClaims.delete(sessionId)
    notifySettleWaitersIfIdle()
  }
}

export function abortAgentStreamSession(sessionId: string, generation?: number): void {
  const claim = sessionClaims.get(sessionId)
  if (claim) {
    if (generation !== undefined && claim.generation !== generation) return
    claim.abortController.abort()
    return
  }
  // 过期代次的超时不要毒死下一轮 claim
  if (generation !== undefined) return
  // claim 尚未建立（如仍在 buildStreamConfig）：登记 pending，待 claim 时立即 abort
  pendingStopSessionIds.add(sessionId)
}

/** 回滚/强制开流前清除：空闲 stop 留下的 pending 会毒死下一轮 claim */
export function clearPendingAgentStreamStop(sessionId: string): void {
  pendingStopSessionIds.delete(sessionId)
}

export function abortAllAgentStreamSessions(options?: { discardOutput?: boolean }): void {
  const discardOutput = options?.discardOutput === true
  for (const claim of sessionClaims.values()) {
    if (discardOutput) {
      claim.discardOutput = true
    }
    claim.abortController.abort()
  }
  pendingStopSessionIds.clear()
}

/**
 * 等待全部活跃流完成释放（事件驱动，空闲时零等待；超时后安全返回 false 不阻塞主流程）。
 */
export async function waitForAllAgentStreamsSettled(timeoutMs = 1500): Promise<boolean> {
  if (sessionClaims.size === 0) return true
  return new Promise<boolean>((resolve) => {
    let settled = false
    const onIdle = () => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      resolve(true)
    }
    const timer = setTimeout(
      () => {
        if (settled) return
        settled = true
        settleWaiters.delete(onIdle)
        resolve(sessionClaims.size === 0)
      },
      Math.max(0, timeoutMs)
    )
    if (typeof timer === 'object' && timer !== null && 'unref' in timer) {
      timer.unref()
    }
    settleWaiters.add(onIdle)
    if (sessionClaims.size === 0) {
      onIdle()
    }
  })
}

/** 会话是否仍有活跃 stream claim（用于 admit / drain 忙闲判断） */
export function isAgentStreamSessionBusy(sessionId: string): boolean {
  return sessionClaims.has(sessionId)
}

/** 测试专用：重置全局状态 */
export function resetAgentStreamSessionGuardForTests(): void {
  abortAllAgentStreamSessions({ discardOutput: true })
  sessionClaims.clear()
  pendingStopSessionIds.clear()
  notifySettleWaitersIfIdle()
  nextGeneration = 0
}
