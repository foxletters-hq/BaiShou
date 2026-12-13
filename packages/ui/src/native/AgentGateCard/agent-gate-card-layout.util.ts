import { sharedTokens } from '../../theme/tokens'

export interface ResolveAgentGateScrollMaxHeightInput {
  windowHeight: number
  keyboardHeight: number
  topInset: number
  isInline: boolean
  pagedAsk: boolean
  anyDiffExpanded: boolean
  hasCardInputFocus: boolean
}

const INLINE_APP_BAR_RESERVE = 56
const MODAL_TOP_PADDING = sharedTokens.spacing.md
const SINGLE_ASK_ACTIONS_RESERVE = 68
const PAGED_ASK_ACTIONS_RESERVE = 112
const INLINE_FOCUSED_BOTTOM_RESERVE = sharedTokens.spacing.mdTight
const INLINE_UNFOCUSED_COMPOSER_RESERVE = 68
const MODAL_KEYBOARD_GAP = sharedTokens.spacing.mdTight
const MIN_SCROLL_HEIGHT = 96

/**
 * 计算伙伴确认/提问卡片内部 ScrollView 的最大可视高度：
 * - 无软键盘时按常规视口比例封顶；
 * - 软键盘弹起时，严格扣减顶部状态栏/导航栏、底部操作按钮栏与外围间距，
 *   确保卡片整体稳稳悬浮在软键盘正上方，既不被软键盘遮挡，也不被顶出状态栏外。
 */
export function resolveAgentGateScrollMaxHeight(
  input: ResolveAgentGateScrollMaxHeightInput
): number {
  const {
    windowHeight,
    keyboardHeight,
    topInset,
    isInline,
    pagedAsk,
    anyDiffExpanded,
    hasCardInputFocus
  } = input

  if (keyboardHeight <= 0) {
    if (isInline) {
      return Math.min(Math.round(windowHeight * 0.42), 280)
    }
    return Math.min(Math.round(windowHeight * 0.62), anyDiffExpanded ? 520 : 360)
  }

  const topReserve = topInset + (isInline ? INLINE_APP_BAR_RESERVE : MODAL_TOP_PADDING)
  const actionsReserve = pagedAsk ? PAGED_ASK_ACTIONS_RESERVE : SINGLE_ASK_ACTIONS_RESERVE
  const bottomReserve = isInline
    ? hasCardInputFocus
      ? INLINE_FOCUSED_BOTTOM_RESERVE
      : INLINE_UNFOCUSED_COMPOSER_RESERVE
    : MODAL_KEYBOARD_GAP

  const availableForScroll =
    windowHeight - keyboardHeight - topReserve - actionsReserve - bottomReserve
  const preferredCap = isInline ? (hasCardInputFocus ? 220 : 168) : 240

  return Math.max(MIN_SCROLL_HEIGHT, Math.min(preferredCap, Math.floor(availableForScroll)))
}

export interface CompanionOptionBadgeMetrics {
  badgeMinSize: number
  optionLineHeight: number
}

/**
 * 根据系统/应用字号缩放比计算选项徽章（A-F）尺寸与同行首行行高：
 * - 标准字号下最小 24x24，与首行 24px 行高中心对齐；
 * - 大字号（如 1.3x）下徽章外框按比例同步放大，避免字母顶死下边框或裁切。
 */
export function resolveCompanionOptionBadgeMetrics(fontScale: number): CompanionOptionBadgeMetrics {
  const normalizedScale = Number.isFinite(fontScale) && fontScale > 0 ? fontScale : 1
  const clampedScale = Math.min(Math.max(normalizedScale, 1), 2)
  const badgeMinSize = Math.max(24, Math.ceil(24 * clampedScale))
  return {
    badgeMinSize,
    optionLineHeight: 24
  }
}
