import {
  PrecomputedCompactionStore,
  abortAllAgentStreamSessions,
  waitForAllAgentStreamsSettled
} from '@baishou/ai'
import { logger } from '@baishou/shared'

type GateCanceller = (reason?: string) => void

let registeredGateCanceller: GateCanceller | null = null

export function registerMobileAgentGateCanceller(canceller: GateCanceller | null): void {
  registeredGateCanceller = canceller
}

export interface QuiesceMobileAgentStreamsOptions {
  discardOutput?: boolean
  settleTimeoutMs?: number
}

/**
 * 移动端切小窝、切存储根目录、归档覆盖或重建 Expo SQLite Agent DB 前，
 * 先同步标记中止在途 AI 流（丢弃未落库输出），再取消挂起 AgentGate 确认并等待流退出，
 * 最后才允许 releaseExpoAgentDatabaseInstall()，杜绝旧句柄写已关闭 DB。
 */
export async function quiesceMobileAgentStreamsForSwitch(
  reason: string,
  options?: QuiesceMobileAgentStreamsOptions
): Promise<void> {
  const discardOutput = options?.discardOutput !== false
  const settleTimeoutMs = options?.settleTimeoutMs ?? 1500

  // 先同步打标 abort + discardOutput，再取消 AgentGate，保证被唤醒的流立即可见 teardown 状态
  try {
    abortAllAgentStreamSessions({ discardOutput })
  } catch (e) {
    logger.warn(`[MobileAgentQuiesce] abortAllAgentStreamSessions failed (${reason}):`, e as Error)
  }

  try {
    PrecomputedCompactionStore.invalidateAll()
  } catch (e) {
    logger.warn(
      `[MobileAgentQuiesce] PrecomputedCompactionStore.invalidateAll failed (${reason}):`,
      e as Error
    )
  }

  try {
    registeredGateCanceller?.(reason)
  } catch (e) {
    logger.warn(`[MobileAgentQuiesce] cancelAllPending failed (${reason}):`, e as Error)
  }

  try {
    const settled = await waitForAllAgentStreamsSettled(settleTimeoutMs)
    if (!settled) {
      logger.warn(
        `[MobileAgentQuiesce] Active agent streams did not settle within ${settleTimeoutMs}ms (${reason})`
      )
    }
  } catch (e) {
    logger.warn(
      `[MobileAgentQuiesce] waitForAllAgentStreamsSettled failed (${reason}):`,
      e as Error
    )
  }
}
