import { useEffect } from 'react'
import { AppState, Keyboard, Platform } from 'react-native'
import { sharedTokens } from '@baishou/ui/theme/tokens'

export interface UseAgentChatKeyboardInsetsParams {
  tabBarHeight: number
  /** 底部系统导航栏/手势条安全区高度（用于把 Android Edge-to-Edge 的 JS 键盘高度还原到屏幕物理底边坐标系） */
  bottomInset?: number
  inputDockHeight: number
  isBubbleEditing: boolean
  /** 为 false 时主输入栏不随键盘上移（侧边栏/弹层打开时） */
  enableComposerKeyboardLift?: boolean
  /** 列表可视区域高度，用于在 UI 线程计算消息随键盘上推量 */
  listViewportHeight?: number
  /** 列表是否有非空消息/流式内容需要随键盘上推 */
  canLiftListContent?: boolean
  /** 实时查询底层主输入框是否真实持有焦点，用于防止 onHide 后原生未失焦导致的误拦截 */
  isNativeInputFocused?: () => boolean
  /** 键盘展开且输入栏上抬时触发，用于同步将对话列表推到底部 */
  onKeyboardShow?: () => void
}

/** 编辑态：保存按钮与 token 行距键盘顶部的留白 */
export const BUBBLE_EDIT_KEYBOARD_BUFFER = 72
/** 编辑态且键盘收起时：保存/token 与底部工具栏之间的额外间距 */
export const BUBBLE_EDIT_DOCK_GAP = 16
/** 列表底部与输入栏之间的留白（由 footer spacer 承担，勿与 listContent.paddingBottom 重复） */
export const COMPOSER_LIST_GAP = sharedTokens.spacing.smPlus
/** 回到底部按钮与输入栏顶部的间距 */
export const SCROLL_BUTTON_DOCK_GAP = sharedTokens.spacing.smPlus
/** 发送或主动收起键盘后的抑制窗口，拦截滞后到达的 keyboardDidShow */
export const POST_SEND_SUPPRESS_MS = 650
/** 显式失焦 / 点 `+` 切换面板 / 发送收起键盘时输入栏平滑贴底动画时长 */
export const BLUR_DISMISS_ANIM_MS = 180
/** 原生键盘收尾归零动画时长 */
export const NATIVE_CLOSE_ANIM_MS = 140
/** Android 键盘收起动画末帧丢帧卡滞判定高度上限（竖屏真实软键盘恒远高于此值） */
export const STALLED_CLOSE_MAX_HEIGHT = 120
/** Android 键盘收起动画末帧丢帧卡滞判定峰值比例上限（避免 IME 表情/联想栏微缩被误判关闭） */
export const STALLED_CLOSE_PEAK_RATIO = 0.45
/** Android IME 切换面板时单帧瞬态 0 高度毛刺保护的前帧最低高度阈值 */
export const TRANSIENT_ZERO_GUARD_MIN_PREV_HEIGHT = 150

/**
 * 将 RN JS 侧 Keyboard 事件 / Keyboard.metrics() 上报的高度归一化到与 Reanimated
 * `useAnimatedKeyboard()` 一致的屏幕物理底边坐标系：
 * - Android Edge-to-Edge 下，`ReactRootView.java` 上报 `imeInsets.bottom - systemBars.bottom`
 *   （已扣除底部系统导航栏/手势条高度 `bottomInset`），而 Reanimated 4 (`isNavigationBarTranslucent=true`)
 *   上报完整的 `imeInsets.bottom`；底部 Tab Bar 高度已包含 `bottomInset`，若直接用 JS 高度减
 *   `tabBarHeight` 会重复扣除 `bottomInset`（三键导航约 42~50dp），导致输入栏下沉藏进键盘后方。
 * - iOS 下 `keyboardWillShow` 与 Reanimated 均从屏幕物理底边起算，无需叠加。
 */
export function normalizeJsKeyboardHeight(
  rawJsHeight: number,
  bottomInset = 0,
  platformOS: string = Platform.OS
): number {
  if (!Number.isFinite(rawJsHeight) || rawJsHeight <= 0) return 0
  if (platformOS !== 'android') return rawJsHeight
  const safeBottomInset = Number.isFinite(bottomInset) && bottomInset > 0 ? bottomInset : 0
  return rawJsHeight + safeBottomInset
}

export function readKeyboardHeightFromMetrics(bottomInset = 0): number {
  const metrics = Keyboard.metrics()
  return normalizeJsKeyboardHeight(metrics?.height ?? 0, bottomInset)
}

export function computeComposerInset(rawHeight: number, tabBarHeight: number): number {
  return Math.max(0, Math.ceil(rawHeight) - tabBarHeight)
}

/**
 * Worklet 纯函数：当原生动画键盘上报 `height <= 0`、低高度爬坡或切后台/相册返回残留脏高度时，
 * 决定本帧用于布局的有效键盘高度：
 * - 当 `nativeDirty === 1`（跨后台/外部 Activity 返回后 Android Keyboard.java 可能静态残留旧高度），
 *   禁止采信残留 `height`，仅在 JS `keyboardDidShow` 已确认展开（`jsFallbackActive === 1`）时使用 `fallbackHeight`；
 * - 当 `jsFallbackActive === 1`（JS 已收到真实 `keyboardDidShow` 并抬升输入栏，原生尚停留在 `0 / CLOSED` 或仍在低高度爬坡）
 *   且未进入收起态时，取 `Math.max(height, fallbackHeight)`，杜绝 Android 11+ `onProgress(12px)` 把刚抬起的输入栏拍回底部；
 * - 其余无原生高度且未在升起初段时一律归零，杜绝手势收起键盘后的半空残留。
 */
export function resolveEffectiveKeyboardHeight(params: {
  height: number
  state: number
  motion: number
  fallbackHeight: number
  jsFallbackActive?: number
  nativeDirty?: number
}): number {
  'worklet'
  const { height, state, motion, fallbackHeight, jsFallbackActive = 0, nativeDirty = 0 } = params
  if (nativeDirty === 1) {
    return jsFallbackActive === 1 && fallbackHeight > 0 && motion !== -1 ? fallbackHeight : 0
  }
  if (jsFallbackActive === 1 && fallbackHeight > 0 && motion !== -1) {
    return Math.max(height, fallbackHeight)
  }
  if (height > 0) return height
  if (motion === 1 && state !== 3 && state !== 4) {
    return fallbackHeight
  }
  return 0
}

/**
 * Worklet 纯函数：判断 `height <= 0` 时键盘是否已进入收起或静止闭合态。
 * 若本轮由 JS `keyboardDidShow` 确认键盘展开（`jsFallbackActive === 1`）且未下降（`motion !== -1`），
 * 原生仍停留在旧的 `0 / CLOSED` 并非新的收起事件，不得误判为闭合。
 */
export function isSettledZeroKeyboardState(params: {
  height: number
  state: number
  motion: number
  peak: number
  bottom: number
  jsFallbackActive?: number
}): boolean {
  'worklet'
  const { height, state, motion, peak, bottom, jsFallbackActive = 0 } = params
  if (height > 0) return false
  if (jsFallbackActive === 1 && motion !== -1) return false
  if (state === 4 || state === 3) return true
  if (motion === -1) return true
  if (motion === 0 && (peak > 0 || bottom > 0)) return true
  return false
}

/**
 * Worklet 纯函数：判断跨后台/外部页面返回后的原生脏高度标记是否已被本轮真实动画刷新。
 */
export function shouldClearNativeKeyboardDirty(params: {
  height: number
  state: number
  prevHeight: number | null
}): boolean {
  'worklet'
  const { height, state, prevHeight } = params
  if (height <= 0 || state === 4) return true
  if (prevHeight != null && height > prevHeight) return true
  if (state === 1 && height > 0) return true
  return false
}

/**
 * Worklet 纯函数：判断主输入栏是否允许随键盘上抬。
 * 切后台再回前台时，Android 可能残留陈旧的 WindowInsets 键盘高度或触发孤立动画帧；
 * 仅当主输入栏明确处于聚焦态（focused === 1）且允许抬升时才抬高 composerBottom，
 * 杜绝无键盘或未聚焦时输入框卡死在半空。
 */
export function shouldLiftComposerForKeyboard(params: {
  lift: number
  focused: number
  kbVisible: number
  inset: number
}): boolean {
  'worklet'
  return params.lift === 1 && params.focused === 1 && params.kbVisible === 1 && params.inset > 0
}

export interface NativeKeyboardFrameInput {
  height: number
  state: number
  prevHeight: number | null
  prevState: number | null
  /** 本帧是否由原生 keyboard.height / keyboard.state 实际变化触发（默认 true）；false 表示仅外围依赖变化 */
  nativeChanged?: boolean
  lift: number
  focused: number
  kbVisible: number
  motion: number
  peak: number
  fallbackHeight: number
  jsFallbackActive: number
  nativeDirty: number
  bottom: number
  tabBarHeight: number
}

export interface NativeKeyboardFrameDecision {
  kind: 'reset-immediate' | 'native-closed' | 'update'
  kbVisible: number
  motion: number
  peak: number
  fallbackHeight: number
  jsFallbackActive: number
  nativeDirty: number
  targetBottom: number
}

/**
 * Worklet 纯函数：评估 UI 线程单帧键盘状态机转移。
 * 统一处理：
 * - 失焦/禁抬立即复位
 * - 外围依赖变化（如 tabBarHeight 更新）无损重算 inset，不破坏原生前帧历史
 * - 跨后台/相册返回脏高度隔离与安全清脏
 * - JS keyboardDidShow 兜底接管并在原生追平/稳定 OPEN 前绝不因低高度爬坡帧回落到底部
 * - Android IME 高度微调/开启动画回弹不误判关闭，以及动画期单帧 0 高度毛刺吸收
 * - 原生正常收起与 OEM 丢末帧半截卡滞闭合检测
 */
export function evaluateNativeKeyboardFrame(
  input: NativeKeyboardFrameInput
): NativeKeyboardFrameDecision {
  'worklet'
  const {
    height,
    state,
    prevHeight,
    prevState,
    nativeChanged = true,
    lift,
    focused,
    fallbackHeight,
    bottom
  } = input
  if (lift === 0 || focused === 0) {
    return {
      kind: 'reset-immediate',
      kbVisible: 0,
      motion: 0,
      peak: 0,
      fallbackHeight: 0,
      jsFallbackActive: 0,
      nativeDirty: input.nativeDirty,
      targetBottom: 0
    }
  }

  // 非原生键盘帧变化（如 tabBarHeight、focused、fallbackHeight 更新）：仅重算有效偏移，不误判原生状态转移
  if (!nativeChanged) {
    const effectiveHeight = resolveEffectiveKeyboardHeight({
      height,
      state,
      motion: input.motion,
      fallbackHeight,
      jsFallbackActive: input.jsFallbackActive,
      nativeDirty: input.nativeDirty
    })
    const inset = Math.max(0, Math.ceil(effectiveHeight) - input.tabBarHeight)
    const shouldLift = shouldLiftComposerForKeyboard({
      lift,
      focused,
      kbVisible: input.kbVisible,
      inset
    })
    return {
      kind: 'update',
      kbVisible: input.kbVisible,
      motion: input.motion,
      peak: input.peak,
      fallbackHeight,
      jsFallbackActive: input.jsFallbackActive,
      nativeDirty: input.nativeDirty,
      targetBottom: shouldLift ? inset : 0
    }
  }

  let nextNativeDirty = input.nativeDirty
  let nextJsFallbackActive = input.jsFallbackActive
  if (nextNativeDirty === 1 && shouldClearNativeKeyboardDirty({ height, state, prevHeight })) {
    nextNativeDirty = 0
  }
  // 本帧刚清除跨 Activity 脏标记时，prevHeight/prevState 属于过期脏帧，必须置空以防误判下降/闭合
  const clearedDirtyThisFrame = input.nativeDirty === 1 && nextNativeDirty === 0
  const effectivePrevHeight = clearedDirtyThisFrame ? null : prevHeight
  const effectivePrevState = clearedDirtyThisFrame ? null : prevState

  // 仅当原生动画已追平/稳定 OPEN，或从活跃动画明确关闭归零时才交还控制权，
  // 防止 Android 11+ keyboardDidShow 先抬升后被 OPENING(1) 低高度爬坡帧（如 12px < tabBarHeight）拍回底部
  const nativeReachedFallback =
    height > 0 && (state === 2 || (fallbackHeight > 0 && height >= fallbackHeight))
  const nativeExplicitlyClosedAfterAnimating =
    height <= 0 &&
    ((effectivePrevState != null &&
      (effectivePrevState === 3 || effectivePrevState === 1) &&
      state === 4) ||
      (effectivePrevHeight != null && effectivePrevHeight > 0 && state !== 1 && state !== 3))
  if (
    nextNativeDirty === 0 &&
    nextJsFallbackActive === 1 &&
    (nativeReachedFallback || nativeExplicitlyClosedAfterAnimating)
  ) {
    nextJsFallbackActive = 0
  }

  const isAnimatingState = state === 1 || state === 3
  // Android IME 切换面板（表情/联想栏/语音）时 WindowInsets 可能在 CLOSING/OPENING 中插一帧 0 高度毛刺；
  // 若前帧为完整键盘高度（>= 150dp）且本帧仍处于动画态，吸收该单帧 0 高度不闪底；若下一帧仍是 0 或转入 CLOSED(4) 则照常收起。
  if (
    nextNativeDirty === 0 &&
    nextJsFallbackActive === 0 &&
    isAnimatingState &&
    height <= 0 &&
    input.kbVisible === 1 &&
    effectivePrevHeight != null &&
    effectivePrevHeight >= TRANSIENT_ZERO_GUARD_MIN_PREV_HEIGHT
  ) {
    const heldHeight = Math.max(effectivePrevHeight, fallbackHeight)
    const heldInset = Math.max(0, Math.ceil(heldHeight) - input.tabBarHeight)
    return {
      kind: 'update',
      kbVisible: 1,
      motion: input.motion,
      peak: Math.max(input.peak, effectivePrevHeight),
      fallbackHeight,
      jsFallbackActive: 0,
      nativeDirty: 0,
      targetBottom: heldInset
    }
  }

  let nextKbVisible = input.kbVisible
  let nextMotion = clearedDirtyThisFrame && nextJsFallbackActive === 0 ? 0 : input.motion
  const isHeightRising =
    height > 0 &&
    (effectivePrevHeight == null ||
      height > effectivePrevHeight ||
      (state === 1 && effectivePrevState !== 1 && effectivePrevHeight <= 0))
  const isHeightFalling = effectivePrevHeight != null && height < effectivePrevHeight

  if (
    nextNativeDirty === 0 &&
    isHeightRising &&
    (isAnimatingState || (effectivePrevHeight != null && effectivePrevHeight <= 0))
  ) {
    nextMotion = 1
    if (nextKbVisible === 0) {
      nextKbVisible = 1
    }
  } else if (
    nextNativeDirty === 0 &&
    nextJsFallbackActive === 0 &&
    nextKbVisible === 1 &&
    isHeightFalling
  ) {
    nextMotion = -1
  }

  const basePeak = clearedDirtyThisFrame ? 0 : input.peak
  let nextPeak =
    nextNativeDirty === 0 && nextKbVisible === 1 && height > basePeak ? height : basePeak
  const animationEnded = state === 2 || state === 4
  const collapsedNearBottom =
    nextNativeDirty === 0 &&
    nextPeak > 0 &&
    height > 0 &&
    height <= Math.min(STALLED_CLOSE_MAX_HEIGHT, nextPeak * STALLED_CLOSE_PEAK_RATIO) &&
    (effectivePrevHeight == null || height <= effectivePrevHeight)
  const stalledCloseEnded =
    nextNativeDirty === 0 &&
    nextJsFallbackActive === 0 &&
    effectivePrevState === 3 &&
    state === 2 &&
    nextMotion === -1 &&
    collapsedNearBottom
  const closingFinishedToZero =
    nextNativeDirty === 0 &&
    nextJsFallbackActive === 0 &&
    effectivePrevState != null &&
    (effectivePrevState === 3 || effectivePrevState === 1) &&
    animationEnded &&
    (state === 4 || height <= 0)
  const transitionedToClosed =
    nextNativeDirty === 0 &&
    nextJsFallbackActive === 0 &&
    effectivePrevState != null &&
    effectivePrevState !== 4 &&
    state === 4
  const heightDroppedToZero =
    nextNativeDirty === 0 &&
    nextJsFallbackActive === 0 &&
    effectivePrevHeight != null &&
    effectivePrevHeight > 0 &&
    height <= 0
  const settledAtZero = isSettledZeroKeyboardState({
    height,
    state,
    motion: nextMotion,
    peak: nextPeak,
    bottom,
    jsFallbackActive: nextJsFallbackActive
  })
  const nativeClosed =
    transitionedToClosed ||
    heightDroppedToZero ||
    closingFinishedToZero ||
    stalledCloseEnded ||
    settledAtZero

  if (nativeClosed) {
    return {
      kind: 'native-closed',
      kbVisible: 0,
      motion: 0,
      peak: 0,
      fallbackHeight: 0,
      jsFallbackActive: 0,
      nativeDirty: nextNativeDirty,
      targetBottom: 0
    }
  }

  if (animationEnded && nextJsFallbackActive === 0) {
    nextMotion = 0
    // 键盘稳定处于 OPEN(2) 时以当前真实高度刷新峰值，避免 IME 收起表情/联想栏（如 340 -> 270）后残留旧峰值
    if (state === 2 && nextNativeDirty === 0 && nextKbVisible === 1 && height > 0) {
      nextPeak = height
    }
  }

  const effectiveHeight = resolveEffectiveKeyboardHeight({
    height,
    state,
    motion: nextMotion,
    fallbackHeight,
    jsFallbackActive: nextJsFallbackActive,
    nativeDirty: nextNativeDirty
  })
  const inset = Math.max(0, Math.ceil(effectiveHeight) - input.tabBarHeight)
  const shouldLift = shouldLiftComposerForKeyboard({
    lift,
    focused,
    kbVisible: nextKbVisible,
    inset
  })

  return {
    kind: 'update',
    kbVisible: nextKbVisible,
    motion: nextMotion,
    peak: nextPeak,
    fallbackHeight,
    jsFallbackActive: nextJsFallbackActive,
    nativeDirty: nextNativeDirty,
    targetBottom: shouldLift ? inset : 0
  }
}

export function useKeyboardAppStateSync(params: {
  onAppBackground: () => void
  onAppActive: () => void
}) {
  const { onAppBackground, onAppActive } = params

  useEffect(() => {
    const appStateSub = AppState.addEventListener('change', (nextState) => {
      if (nextState === 'background' || nextState === 'inactive') {
        onAppBackground()
        return
      }
      if (nextState === 'active') {
        onAppActive()
      }
    })

    return () => {
      appStateSub.remove()
    }
  }, [onAppBackground, onAppActive])
}
