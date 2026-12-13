import type { TokenUsage } from './useAgentStream-types'

export function tokenUsageUnchanged(a: TokenUsage, b: TokenUsage): boolean {
  return (
    a.inputTokens === b.inputTokens &&
    a.outputTokens === b.outputTokens &&
    a.cacheReadInputTokens === b.cacheReadInputTokens &&
    a.cacheWriteInputTokens === b.cacheWriteInputTokens &&
    a.totalCostMicros === b.totalCostMicros
  )
}

/** 数值不变时复用旧对象，避免 setTokenUsage 因引用变化反复重渲染 */
export function applyTokenUsage(prev: TokenUsage, next: TokenUsage): TokenUsage {
  return tokenUsageUnchanged(prev, next) ? prev : next
}

/** 清空列表时复用已有空数组，避免 setState([]) 因引用变化反复重渲染 */
export function reuseEmptyAgentList<T>(prev: T[]): T[] {
  return prev.length === 0 ? prev : []
}

/** 在 React Native 端让出一帧渲染，避免同步 JSI/SQLite 写盘阻断 UI 占位态提交 */
export function yieldFrameOnNative(): Promise<void> {
  if (
    typeof navigator !== 'undefined' &&
    (navigator as { product?: string }).product === 'ReactNative' &&
    typeof requestAnimationFrame === 'function'
  ) {
    return new Promise<void>((resolve) => {
      requestAnimationFrame(() => resolve())
    })
  }
  return Promise.resolve()
}

/** 乐观截断/编辑消息列表；无变化时返回 null 以避免多余的 store 更新 */
export function sliceMessagesForOptimisticRetry<T extends { id: string; content: string }>(
  messages: T[],
  targetUserMessageId: string,
  editedContent?: string
): T[] | null {
  const idx = messages.findIndex((m) => m.id === targetUserMessageId)
  if (idx < 0) return null
  const sliced = messages.slice(0, idx + 1)
  if (editedContent !== undefined) {
    sliced[idx] = { ...sliced[idx]!, content: editedContent }
  }
  if (sliced.length === messages.length && editedContent === undefined) return null
  return sliced
}
