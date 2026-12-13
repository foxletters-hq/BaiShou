import { logger } from '@baishou/shared'
import {
  PrecomputedCompactionStore,
  abortAllAgentStreamSessions,
  waitForAllAgentStreamsSettled
} from '@baishou/ai'

export interface QuiesceDesktopAgentRuntimesOptions {
  /** 切库 / 切小窝 / 备份恢复时丢弃未落库流输出，严禁向即将关闭的旧 DB 写入 */
  discardStreamOutput?: boolean
  /** 是否同时停止后台总结 / 图谱抽取 / 批量向量化队列 */
  stopBackgroundQueues?: boolean
  /** 等待在途 AI 流收尾的最大时长（毫秒） */
  settleTimeoutMs?: number
}

/**
 * 在切换存储根目录、切换/重命名小窝、导入备份或清理数据库前，
 * 统一中止并排空所有 AI 流、挂起的 AgentGate 确认与后台队列，
 * 彻底阻断旧闭包继续访问即将 close() 的 better-sqlite3 连接。
 */
export async function quiesceDesktopAgentRuntimes(
  reason: string,
  options?: QuiesceDesktopAgentRuntimesOptions
): Promise<void> {
  const discardStreamOutput = options?.discardStreamOutput !== false
  const stopBackgroundQueues = options?.stopBackgroundQueues !== false
  const settleTimeoutMs = options?.settleTimeoutMs ?? 1500

  // 关键顺序：必须先同步标记所有活跃流为 discardOutput + abort，再取消 AgentGate！
  // 否则取消 AgentGate 唤醒挂起协程后，若经过 await import 微任务窗口才打标，
  // 被唤醒的旧流会误以为自己未被 teardown 并尝试写入即将 close() 的旧 DB。
  try {
    abortAllAgentStreamSessions({ discardOutput: discardStreamOutput })
  } catch (e) {
    logger.warn(`[AgentQuiesce] abortAllAgentStreamSessions failed (${reason}):`, e as Error)
  }

  try {
    PrecomputedCompactionStore.invalidateAll()
  } catch (e) {
    logger.warn(
      `[AgentQuiesce] PrecomputedCompactionStore.invalidateAll failed (${reason}):`,
      e as Error
    )
  }

  try {
    const { resetAgentGateRuntimes } = await import('./agent-gate.service')
    if (typeof resetAgentGateRuntimes === 'function') {
      resetAgentGateRuntimes(reason)
    }
  } catch (e) {
    logger.warn(`[AgentQuiesce] resetAgentGateRuntimes failed (${reason}):`, e as Error)
  }

  try {
    const { AgentChatService } = await import('../ipc/AgentChatService')
    if (discardStreamOutput && typeof AgentChatService?.stopStreamForTeardown === 'function') {
      AgentChatService.stopStreamForTeardown(reason)
    } else if (typeof AgentChatService?.stopStream === 'function') {
      AgentChatService.stopStream()
    }
  } catch (e) {
    logger.warn(`[AgentQuiesce] stopStream failed (${reason}):`, e as Error)
  }

  try {
    const settled = await waitForAllAgentStreamsSettled(settleTimeoutMs)
    if (!settled) {
      logger.warn(
        `[AgentQuiesce] Active agent streams did not settle within ${settleTimeoutMs}ms (${reason})`
      )
    }
  } catch (e) {
    logger.warn(`[AgentQuiesce] waitForAllAgentStreamsSettled failed (${reason}):`, e as Error)
  }

  if (!stopBackgroundQueues) return

  try {
    const { SummaryQueueService } = await import('./summary-queue.service')
    SummaryQueueService.getInstance().stop()
  } catch (e) {
    logger.warn(`[AgentQuiesce] SummaryQueueService.stop failed (${reason}):`, e as Error)
  }

  try {
    const { GraphExtractQueueService } = await import('./graph-extract-queue.service')
    GraphExtractQueueService.getInstance().stop()
  } catch (e) {
    logger.warn(`[AgentQuiesce] GraphExtractQueueService.stop failed (${reason}):`, e as Error)
  }

  try {
    const { isBatchEmbedSessionActive, requestBatchEmbedCancel } =
      await import('./batch-embed-control.service')
    if (typeof isBatchEmbedSessionActive === 'function' && isBatchEmbedSessionActive()) {
      requestBatchEmbedCancel()
    }
  } catch (e) {
    logger.warn(`[AgentQuiesce] requestBatchEmbedCancel failed (${reason}):`, e as Error)
  }
}
