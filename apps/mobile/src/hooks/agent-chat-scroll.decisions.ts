export type MomentumBeginAction = 'ignore' | 'track' | 'exit_following'

/** 程序化平滑贴底会触发 RN 的 momentum begin，不能当成用户离开底部 */
export function resolveMomentumScrollBegin(params: {
  isSmoothScrolling: boolean
  hasMetrics: boolean
  nearContentBottom: boolean
}): MomentumBeginAction {
  if (params.isSmoothScrolling) return 'ignore'
  if (!params.hasMetrics) return 'track'
  if (!params.nearContentBottom) return 'exit_following'
  return 'track'
}

/** 程序化平滑贴底期间的 offset 抖动不能当成上滑离开 */
export function shouldTreatScrollAsUserLeave(params: {
  isSmoothScrolling: boolean
  deltaY: number
  isUserDragging: boolean
  nearBottom: boolean
}): boolean {
  if (params.isSmoothScrolling) return false
  return params.deltaY < -2 || (params.isUserDragging && !params.nearBottom)
}

/** 拖动手势一开始就会进入 idle，按钮必须等真正离开底部再出现，否则会闪一下 */
export function shouldShowScrollToBottomButton(params: {
  followMode: 'following' | 'idle'
  nearBottom: boolean
}): boolean {
  return params.followMode === 'idle' && !params.nearBottom
}

/**
 * 仅当 ScrollView 回报高度恰好被 minHeight 托底钉住（近似等于 anchor）时才视为托底主导；
 * 一旦真实内容继续长高超过 anchor，必须正常更新 lastContentHeight，避免后续判底失真。
 */
export function isHeightDominatedByAnchor(
  contentHeight: number,
  anchor: number | undefined
): boolean {
  if (anchor == null || contentHeight <= 0) return false
  return Math.abs(contentHeight - anchor) <= 2
}

/**
 * 内容尺寸变化时的自动贴底策略：
 * - initial_pin：切会话或从空载入后的首屏布局窗口，直接瞬时贴底，确保历史会话停在最新消息处
 * - smooth_follow：流式输出/渐显期间处于跟随态，平滑贴底
 * - none：生成完成后（包含 postStreamWatch 观察期）绝不触发自动跳底
 */
export type ContentResizeFollowAction = 'initial_pin' | 'smooth_follow' | 'none'

export function resolveContentResizeFollowAction(params: {
  userLockedAway: boolean
  followMode: 'following' | 'idle'
  isUserDragging: boolean
  isInInitialBottomPin: boolean
  isStreaming: boolean
  isStreamBridgeActive: boolean
  isRevealing: boolean
}): ContentResizeFollowAction {
  if (params.userLockedAway || params.followMode !== 'following' || params.isUserDragging) {
    return 'none'
  }
  if (params.isInInitialBottomPin) {
    return 'initial_pin'
  }
  if (params.isStreaming || params.isStreamBridgeActive || params.isRevealing) {
    return 'smooth_follow'
  }
  return 'none'
}

/**
 * 拖动手势或惯性滑动结束时，是否允许重新恢复 `following` 自动贴底：
 * - 用户上滑（dragDelta < -2）哪怕只离开底部一小段，也视为明确暂停跟随，绝不悄悄解锁
 * - 流式输出期间如果只是按住/轻触停在原地（没有明确向下滑到底），保持暂停方便阅读
 * - 只有明确向下滑回真实底部（或非流式静止且原本就在底部）才恢复 `following`
 */
export function shouldReenterFollowingAfterGesture(params: {
  nearContentBottom: boolean
  offsetY: number
  dragStartOffsetY: number | null
  wasLockedAwayBeforeDrag: boolean
  isStreamingActive: boolean
}): boolean {
  if (!params.nearContentBottom) return false
  const startY = params.dragStartOffsetY
  if (startY != null) {
    const dragDelta = params.offsetY - startY
    if (dragDelta < -2) return false
    if (dragDelta > 2) return true
    // 原地轻触/几乎未位移：流式期间或原本已锁定离开底部时，不恢复自动贴底
    return !params.isStreamingActive && !params.wasLockedAwayBeforeDrag
  }
  return !params.isStreamingActive && !params.wasLockedAwayBeforeDrag
}
