import type { IFileSystem } from '@baishou/core-mobile'

export const SYNC_SESSION_FILENAME = 'sync-session.json'

/** 中断会话提示的最大有效保留时长（超过 12 小时视为陈旧残留，自动清理不再打扰用户） */
export const INTERRUPTED_SYNC_SESSION_MAX_AGE_MS = 12 * 60 * 60 * 1000

export type IncrementalSyncSessionMode = 'sync'
export type IncrementalSyncSessionCountScope = 'changes' | 'all'

export type IncrementalSyncSessionState = {
  startedAt: number
  updatedAt: number
  total: number
  completed: number
  lastFile?: string
  mode: IncrementalSyncSessionMode
  /** `'changes'` 表示仅统计非 skip 的真实待变更文件数；缺省兼容旧版含全库 skip 的计数 */
  scope?: IncrementalSyncSessionCountScope
}

export async function readIncrementalSyncSession(
  fileSystem: IFileSystem,
  metaDir: string
): Promise<IncrementalSyncSessionState | null> {
  const path = `${metaDir}/${SYNC_SESSION_FILENAME}`
  if (!(await fileSystem.exists(path))) return null
  try {
    const raw = await fileSystem.readFile(path)
    return JSON.parse(raw) as IncrementalSyncSessionState
  } catch {
    return null
  }
}

export async function writeIncrementalSyncSession(
  fileSystem: IFileSystem,
  metaDir: string,
  state: IncrementalSyncSessionState
): Promise<void> {
  const path = `${metaDir}/${SYNC_SESSION_FILENAME}`
  await fileSystem.writeFile(path, JSON.stringify(state, null, 2))
}

export async function clearIncrementalSyncSession(
  fileSystem: IFileSystem,
  metaDir: string
): Promise<void> {
  const path = `${metaDir}/${SYNC_SESSION_FILENAME}`
  if (await fileSystem.exists(path)) {
    await fileSystem.unlink(path).catch(() => {})
  }
}

/**
 * 规划阶段判断旧的中断 session 记录是否已过期、已完成或与当前待变更规模脱节，可安全清除：
 * - 当前已无任何待同步变更（`pendingChangeCount <= 0`）：必清；
 * - 会话本身已完成或未进入有效半途状态：必清；
 * - 距上次更新已超过 `INTERRUPTED_SYNC_SESSION_MAX_AGE_MS`（12 小时）：必清；
 * - 新版 `scope === 'changes'` 下剩余未完成数与当前 `pendingChangeCount` 显著脱节：必清；
 * - 旧版（无 `scope: 'changes'`，把全库 `skip` 计入 `358/364`）与当前真实待变更规模悬殊或总文件数漂移：必清。
 */
export function shouldClearInterruptedSyncSessionOnPlan(
  session: IncrementalSyncSessionState,
  decisionCount: number,
  pendingChangeCount: number,
  nowMs = Date.now()
): boolean {
  if (pendingChangeCount <= 0) return true
  if (!isInterruptedSyncSessionResumable(session)) return true
  if (session.updatedAt > 0 && nowMs - session.updatedAt > INTERRUPTED_SYNC_SESSION_MAX_AGE_MS) {
    return true
  }

  if (session.scope === 'changes') {
    const remaining = session.total - session.completed
    if (remaining <= 0) return true
    if (remaining - pendingChangeCount > Math.max(5, Math.round(remaining * 0.5))) {
      return true
    }
    if (pendingChangeCount - remaining > Math.max(8, Math.round(session.total * 0.5))) {
      return true
    }
    return false
  }

  if (session.total > 0 && decisionCount > 0) {
    const drift = Math.abs(session.total - decisionCount)
    const tolerance = Math.max(8, Math.round(decisionCount * 0.15))
    if (drift > tolerance) return true
  }
  if (session.total > Math.max(pendingChangeCount * 2, pendingChangeCount + 16)) {
    return true
  }
  return false
}

export function isInterruptedSyncSessionResumable(
  session: IncrementalSyncSessionState | null
): session is IncrementalSyncSessionState {
  return Boolean(
    session && session.total > 0 && session.completed > 0 && session.completed < session.total
  )
}
