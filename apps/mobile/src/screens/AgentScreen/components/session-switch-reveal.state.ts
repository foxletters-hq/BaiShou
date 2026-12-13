export type RevealAnimationAction =
  | { type: 'none' }
  | { type: 'snap_visible' }
  | { type: 'snap_hidden' }
  | { type: 'fade_out' }
  | { type: 'fade_in'; duration: 'normal' | 'empty' }

export interface SessionSwitchRevealState {
  prevSessionId: string | null
  awaitingReveal: boolean
  wasPreparingSwitch: boolean
  showLoadingHint: boolean
  isVisible: boolean
}

export interface SessionSwitchRevealStepInput {
  sessionId: string | null
  pendingSwitchSessionId: string | null
  messagesCount: number
  isSessionLoading: boolean
  isStreaming: boolean
  isCachedSessionSwitch: boolean
  scrollSettledSessionId: string | null
}

export interface SessionSwitchRevealStepResult {
  state: SessionSwitchRevealState
  action: RevealAnimationAction
  /** 仅在非加载态等待父级贴底完成时启用短兜底定时器；加载中绝不提前揭露空屏 */
  needsScrollSettleFallback: boolean
  needsPendingSwitchFallback: boolean
}

export function createInitialSessionSwitchRevealState(
  sessionId: string | null
): SessionSwitchRevealState {
  return {
    prevSessionId: sessionId,
    awaitingReveal: false,
    wasPreparingSwitch: false,
    showLoadingHint: false,
    isVisible: true
  }
}

/** 切会话瞬间（useLayoutEffect 阶段）的同步状态跃迁 */
export function reduceSessionSwitchLayoutTransition(
  prev: SessionSwitchRevealState,
  input: Pick<
    SessionSwitchRevealStepInput,
    'sessionId' | 'messagesCount' | 'isSessionLoading' | 'isStreaming' | 'isCachedSessionSwitch'
  >
): { state: SessionSwitchRevealState; action: RevealAnimationAction } {
  const normalizedSessionId = input.sessionId ?? null
  if (normalizedSessionId === prev.prevSessionId) {
    return { state: prev, action: { type: 'none' } }
  }

  // 切回空闲态或新建会话即时流式态：直接保持完全可见
  if (!normalizedSessionId || input.isStreaming) {
    return {
      state: {
        prevSessionId: normalizedSessionId,
        awaitingReveal: false,
        wasPreparingSwitch: false,
        showLoadingHint: false,
        isVisible: true
      },
      action: { type: 'snap_visible' }
    }
  }

  // LRU 缓存命中且非准备淡出态：走即时展示路径（不强制 opacity=0、不弹流光遮罩）
  if (input.isCachedSessionSwitch && !input.isSessionLoading && !prev.wasPreparingSwitch) {
    return {
      state: {
        prevSessionId: normalizedSessionId,
        awaitingReveal: false,
        wasPreparingSwitch: false,
        showLoadingHint: false,
        isVisible: true
      },
      action: { type: 'snap_visible' }
    }
  }

  // 新建空会话且未经过抽屉切换流程：直接展示伙伴问候空态，不弹加载字
  if (!input.isSessionLoading && input.messagesCount === 0 && !prev.wasPreparingSwitch) {
    return {
      state: {
        prevSessionId: normalizedSessionId,
        awaitingReveal: false,
        wasPreparingSwitch: false,
        showLoadingHint: false,
        isVisible: true
      },
      action: { type: 'snap_visible' }
    }
  }

  return {
    state: {
      prevSessionId: normalizedSessionId,
      awaitingReveal: true,
      wasPreparingSwitch: false,
      showLoadingHint: input.isSessionLoading || !input.isCachedSessionSwitch,
      isVisible: false
    },
    action: { type: 'snap_hidden' }
  }
}

/** 渲染后（useEffect 阶段）的揭示状态机步进 */
export function reduceSessionSwitchEffectStep(
  prev: SessionSwitchRevealState,
  input: SessionSwitchRevealStepInput
): SessionSwitchRevealStepResult {
  const normalizedSessionId = input.sessionId ?? null
  const isPreparingSwitch = Boolean(
    input.pendingSwitchSessionId &&
    input.pendingSwitchSessionId !== normalizedSessionId &&
    !input.isStreaming
  )

  if (input.isStreaming) {
    return {
      state: {
        ...prev,
        awaitingReveal: false,
        wasPreparingSwitch: false,
        showLoadingHint: false,
        isVisible: true
      },
      action: { type: 'snap_visible' },
      needsScrollSettleFallback: false,
      needsPendingSwitchFallback: false
    }
  }

  if (isPreparingSwitch) {
    return {
      state: {
        ...prev,
        wasPreparingSwitch: true,
        showLoadingHint: true,
        isVisible: false
      },
      action: { type: 'fade_out' },
      needsScrollSettleFallback: false,
      needsPendingSwitchFallback: true
    }
  }

  // 准备态被取消（如跨小窝被拦截、抽屉重开取消切换）：平滑恢复当前列表
  if (prev.wasPreparingSwitch && !prev.awaitingReveal && !input.isSessionLoading) {
    return {
      state: {
        ...prev,
        wasPreparingSwitch: false,
        showLoadingHint: false,
        isVisible: true
      },
      action: { type: 'fade_in', duration: 'normal' },
      needsScrollSettleFallback: false,
      needsPendingSwitchFallback: false
    }
  }

  if (!prev.awaitingReveal) {
    return {
      state: {
        ...prev,
        showLoadingHint: input.isSessionLoading,
        isVisible: true
      },
      action: { type: 'none' },
      needsScrollSettleFallback: false,
      needsPendingSwitchFallback: false
    }
  }

  // 会话仍在加载中：严格保持隐藏与流光提示，绝不因定时器提前揭露空白屏
  if (input.isSessionLoading) {
    return {
      state: {
        ...prev,
        showLoadingHint: true,
        isVisible: false
      },
      action: { type: 'none' },
      needsScrollSettleFallback: false,
      needsPendingSwitchFallback: false
    }
  }

  if (input.messagesCount === 0) {
    return {
      state: {
        ...prev,
        awaitingReveal: false,
        showLoadingHint: false,
        isVisible: true
      },
      action: { type: 'fade_in', duration: 'empty' },
      needsScrollSettleFallback: false,
      needsPendingSwitchFallback: false
    }
  }

  // 父级 useAgentChatScrollSessionEffects 完成贴底后立即揭露，彻底消除子先于父 useEffect 竞态
  if (normalizedSessionId && input.scrollSettledSessionId === normalizedSessionId) {
    return {
      state: {
        ...prev,
        awaitingReveal: false,
        showLoadingHint: false,
        isVisible: true
      },
      action: { type: 'fade_in', duration: 'normal' },
      needsScrollSettleFallback: false,
      needsPendingSwitchFallback: false
    }
  }

  // 数据已就绪，等待父级滚底信号（并由短兜底定时器防极端情况下 ScrollView 未挂载）
  return {
    state: {
      ...prev,
      showLoadingHint: prev.showLoadingHint,
      isVisible: false
    },
    action: { type: 'none' },
    needsScrollSettleFallback: true,
    needsPendingSwitchFallback: false
  }
}

/** 父级滚底兜底超时触发（仅在非加载态生效） */
export function reduceScrollSettleFallback(
  prev: SessionSwitchRevealState,
  isSessionLoading: boolean
): { state: SessionSwitchRevealState; action: RevealAnimationAction } {
  if (!prev.awaitingReveal || isSessionLoading) {
    return { state: prev, action: { type: 'none' } }
  }
  return {
    state: {
      ...prev,
      awaitingReveal: false,
      showLoadingHint: false,
      isVisible: true
    },
    action: { type: 'fade_in', duration: 'normal' }
  }
}

/** 准备切会话兜底超时触发（仅在未进入新会话且非加载态生效） */
export function reducePendingSwitchFallback(
  prev: SessionSwitchRevealState,
  isSessionLoading: boolean
): { state: SessionSwitchRevealState; action: RevealAnimationAction } {
  if (prev.awaitingReveal || isSessionLoading || !prev.wasPreparingSwitch) {
    return { state: prev, action: { type: 'none' } }
  }
  return {
    state: {
      ...prev,
      wasPreparingSwitch: false,
      showLoadingHint: false,
      isVisible: true
    },
    action: { type: 'fade_in', duration: 'normal' }
  }
}
