/**
 * 重发/编辑/重新生成会先截断并删掉失效快照。
 * - 强制溢出恢复（`force === true`）始终允许评估并执行压缩；
 * - 未压过且未超阈值的会话不要借着重发开第一次压缩；
 * - 若未压过但当前上下文已超过压缩阈值（例如超长导入会话、首次压缩中断后点击重试、或调低阈值后重试），
 *   必须放行评估与压缩，避免直接把超长历史原样发往供应商触发 400 溢出。
 */
export function shouldEvaluateCompressionAfterResend(input: {
  forceRecompress?: boolean
  hasCompressionSnapshot: boolean
  force?: boolean
  exceedsThreshold?: boolean
}): boolean {
  if (input.force === true) return true
  if (input.forceRecompress !== true) return true
  if (input.hasCompressionSnapshot) return true
  return input.exceedsThreshold === true
}

/** 重发且上一张快照还在（非溢出强压）：触发量只算快照之后的增量 */
export function shouldCountTokensSinceLastSnapshot(input: {
  forceRecompress?: boolean
  hasCompressionSnapshot: boolean
  force?: boolean
}): boolean {
  if (input.force === true) return false
  return input.forceRecompress === true && input.hasCompressionSnapshot
}
