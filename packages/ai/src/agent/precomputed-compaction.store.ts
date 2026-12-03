export interface PrecomputedCompactionEntry {
  sessionId: string
  assistantId: string | null
  modelId: string
  coveredUpToMessageId: string
  tailStartMessageId: string | null
  compressedMessageCount: number
  priorSnapshotId: number | null
  summaryText: string
  reasoningText?: string
  completionTokens: number
  thoughtDurationMs: number
  summaryDurationMs: number
  createdAt: number
}

export interface InFlightPrecomputedCompaction {
  sessionId: string
  assistantId: string | null
  modelId: string
  coveredUpToMessageId: string
  abortController: AbortController
  phase: 'scheduled' | 'running'
  cancelScheduledTimer: () => void
  flushScheduledNow: () => void
  promise: Promise<PrecomputedCompactionEntry | null>
  startedAt: number
}

const readyEntries = new Map<string, PrecomputedCompactionEntry>()
const inFlightJobs = new Map<string, InFlightPrecomputedCompaction>()

export function normalizeCompactionAssistantId(assistantId?: string | null): string | null {
  const trimmed = assistantId?.trim()
  return trimmed ? trimmed : null
}

export class PrecomputedCompactionStore {
  static getReady(sessionId: string): PrecomputedCompactionEntry | null {
    return readyEntries.get(sessionId) ?? null
  }

  static setReady(entry: PrecomputedCompactionEntry): void {
    readyEntries.set(entry.sessionId, entry)
  }

  static consumeReady(sessionId: string, expected?: PrecomputedCompactionEntry): boolean {
    const existing = readyEntries.get(sessionId)
    if (!existing) return false
    if (expected && existing !== expected) return false
    readyEntries.delete(sessionId)
    return true
  }

  static getInFlight(sessionId: string): InFlightPrecomputedCompaction | null {
    return inFlightJobs.get(sessionId) ?? null
  }

  static registerInFlight(job: InFlightPrecomputedCompaction): void {
    const prev = inFlightJobs.get(job.sessionId)
    if (prev && prev !== job) {
      prev.cancelScheduledTimer()
      prev.abortController.abort()
    }
    inFlightJobs.set(job.sessionId, job)
  }

  static clearInFlight(sessionId: string, expected?: InFlightPrecomputedCompaction): void {
    const current = inFlightJobs.get(sessionId)
    if (!current) return
    if (expected && current !== expected) return
    inFlightJobs.delete(sessionId)
  }

  /**
   * 中止飞行中的后台预压缩任务（及尚未触发的延迟定时器），保留已完成的 ready 稿。
   * 用于用户在未达 100% 硬阈值时秒发新消息抢占让路。
   */
  static abortInFlight(sessionId: string): boolean {
    const current = inFlightJobs.get(sessionId)
    if (!current) return false
    current.cancelScheduledTimer()
    current.abortController.abort()
    inFlightJobs.delete(sessionId)
    return true
  }

  /**
   * 彻底清空指定会话的飞行中任务与已缓存预压缩手札。
   * 用于消息截断/编辑/重生成/手动重压缩，杜绝脏状态残留。
   */
  static invalidateSession(sessionId: string): void {
    PrecomputedCompactionStore.abortInFlight(sessionId)
    readyEntries.delete(sessionId)
  }

  /**
   * 彻底清空全部会话的飞行中预压缩任务与已缓存手札。
   * 用于切换存储根目录、切换小窝或数据库重建，避免后台任务持有旧连接或跨库串台。
   */
  static invalidateAll(): void {
    for (const job of inFlightJobs.values()) {
      job.cancelScheduledTimer()
      job.abortController.abort()
    }
    inFlightJobs.clear()
    readyEntries.clear()
  }

  static resetForTests(): void {
    PrecomputedCompactionStore.invalidateAll()
  }
}
