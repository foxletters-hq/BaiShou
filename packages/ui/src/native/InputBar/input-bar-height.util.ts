export const TOOLBAR_ANIM_MS = 200
/** 工具栏自然高度基准（兼容旧测试与过渡引用） */
export const TOOLBAR_HEIGHT = 44
/** 工具栏展开最大高度上限 */
export const TOOLBAR_MAX_HEIGHT = 48
/** 底部 `+` 功能面板展开动画时长 */
export const PLUS_PANEL_ANIM_MS = 200
/** 底部 `+` 功能面板收起动画时长（略快于展开，收起更利落） */
export const PLUS_PANEL_CLOSE_ANIM_MS = 170
/** 底部 `+` 功能面板首次测量前的高度预估值 */
export const PLUS_PANEL_FALLBACK_HEIGHT = 276
/** 底部 `+` 功能面板展开高度上限 */
export const PLUS_PANEL_MAX_HEIGHT = 340
/** 展开/收起输入框高度动画 */
export const EXPAND_ANIM_MS = 200
/** 单行胶囊输入框最小高度（配合上下 6 + 8 留白总高 54px） */
export const INPUT_MIN_HEIGHT = 40
/** 点击展开后立刻抬高到的高度（不必等内容或键盘） */
export const INPUT_EXPANDED_DEFAULT_HEIGHT = 128
/** 未聚焦时多行草稿预览高度硬顶（<= 84px，避免收起键盘后遮挡半屏对话） */
export const INPUT_MAX_HEIGHT_UNFOCUSED = 84
/** 聚焦且未全屏展开时输入区最大高度（约 4 行） */
export const INPUT_MAX_HEIGHT_COLLAPSED = 100
/** 展开态相对屏幕高度的比例上限 */
export const INPUT_MAX_HEIGHT_EXPANDED_RATIO = 0.42
/** 展开态最大高度硬顶 */
export const INPUT_MAX_HEIGHT_EXPANDED_CAP = 320
/** 旧卡片底栏高度常量（保留导出供兼容） */
export const INPUT_CARD_BOTTOM_ROW = 36
/** 与输入框样式里的 lineHeight 一致 */
export const COMPOSER_LINE_HEIGHT = 20
/** 中文在 15px 字号下的近似字宽，用来估算换行 */
export const COMPOSER_TEXT_CHAR_WIDTH = 15
/** 聚焦时触发右上角展开按钮显示的字符数阈值 */
export const EXPAND_TOGGLE_CHAR_THRESHOLD = 36

/**
 * 输入框可用宽度：外层左右 10、输入框内边距左右 10、文字左右 4、右侧 `+` 按钮(36+8)、主按钮(36+8)，再预留展开按钮。
 */
export function composerContentWidth(windowWidth: number): number {
  const inset = 10 * 2 + 10 * 2 + 4 * 2 + 44 + 44 + 28
  return Math.max(COMPOSER_TEXT_CHAR_WIDTH, windowWidth - inset)
}

/**
 * 估算单段文本按视觉宽度的逻辑字符数：ASCII 半角字符按 ~0.58 宽计，CJK/全角/Emoji 按 1 宽计，
 * 使用码元索引遍历避免 `for..of` 逐字分配子串与迭代器；支持在超出最大视觉单位上限时提前截断。
 */
function measureVisualCharUnitsRange(
  text: string,
  start: number,
  end: number,
  maxUnits?: number
): number {
  let units = 0
  for (let i = start; i < end; i++) {
    const code = text.charCodeAt(i)
    if (code <= 0x007f) {
      units += 0.58
    } else {
      if (code >= 0xd800 && code <= 0xdbff && i + 1 < end) {
        const next = text.charCodeAt(i + 1)
        if (next >= 0xdc00 && next <= 0xdfff) {
          i += 1
        }
      }
      units += 1
    }
    if (maxUnits !== undefined && units >= maxUnits) {
      return units
    }
  }
  return units
}

function countExplicitLines(text: string): number {
  let lines = 1
  for (let i = 0; i < text.length; i++) {
    if (text.charCodeAt(i) === 10) lines += 1
  }
  return lines
}

function exceedsCodePointCount(text: string, threshold: number): boolean {
  if (text.length <= threshold) return false
  if (text.length > threshold * 2) return true
  let count = 0
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i)
    if (code >= 0xd800 && code <= 0xdbff && i + 1 < text.length) {
      const next = text.charCodeAt(i + 1)
      if (next >= 0xdc00 && next <= 0xdfff) {
        i += 1
      }
    }
    count += 1
    if (count > threshold) return true
  }
  return false
}

/**
 * 按换行和可用宽度估算正文高度。
 * 程序写入 Skill 正文或原生尚未回报 onContentSizeChange 时，用于立即撑开输入框高度。
 * 可选传入 `maxHeight` 在长文输入/粘贴达到最大高度上限后提前短路，避免逐字扫描数万字符。
 */
export function estimateComposerContentHeight(
  text: string,
  contentWidth: number,
  verticalPadding = 16,
  fontScale = 1,
  maxHeight?: number
): number {
  const safeScale = Math.max(0.85, Math.min(2, Number.isFinite(fontScale) ? fontScale : 1))
  const effectiveCharWidth = COMPOSER_TEXT_CHAR_WIDTH * safeScale
  const effectiveLineHeight = COMPOSER_LINE_HEIGHT * safeScale
  const charsPerLine = Math.max(
    1,
    Math.floor(Math.max(contentWidth, effectiveCharWidth) / effectiveCharWidth)
  )
  if (text.length === 0) {
    return Math.ceil(effectiveLineHeight + verticalPadding)
  }

  const maxLinesCap =
    maxHeight !== undefined && Number.isFinite(maxHeight) && maxHeight > 0
      ? Math.max(1, Math.ceil((maxHeight - verticalPadding) / effectiveLineHeight) + 1)
      : undefined

  let lines = 0
  let paraStart = 0
  const len = text.length
  while (paraStart <= len) {
    const nlIdx = text.indexOf('\n', paraStart)
    const paraEnd = nlIdx === -1 ? len : nlIdx
    const remainingLines = maxLinesCap !== undefined ? Math.max(1, maxLinesCap - lines) : undefined
    const maxUnits = remainingLines !== undefined ? remainingLines * charsPerLine : undefined
    const visualUnits = measureVisualCharUnitsRange(text, paraStart, paraEnd, maxUnits)
    lines += Math.max(1, Math.ceil(visualUnits / charsPerLine))
    if (maxLinesCap !== undefined && lines >= maxLinesCap) {
      break
    }
    if (nlIdx === -1) break
    paraStart = nlIdx + 1
  }
  return Math.ceil(lines * effectiveLineHeight + verticalPadding)
}

/**
 * 结合原生 `onContentSizeChange` 与显式换行下限计算真实内容高度：
 * - 空文本直接回落到单行最小高度，忽略延迟到达的旧高度事件
 * - 非空时以原生测量值为准，并用显式 `\n` 行数保底，避免 Android 粘贴多行瞬间先报单行高度
 */
export function resolveMeasuredComposerContentHeight(params: {
  text: string
  nativeContentHeight: number
  verticalPadding: number
  fontScale?: number
}): number {
  const { text, nativeContentHeight, verticalPadding, fontScale = 1 } = params
  if (text.length === 0) {
    return INPUT_MIN_HEIGHT
  }
  const safeScale = Math.max(0.85, Math.min(2, Number.isFinite(fontScale) ? fontScale : 1))
  const explicitLines = countExplicitLines(text)
  const explicitMinHeight = Math.ceil(
    explicitLines * COMPOSER_LINE_HEIGHT * safeScale + verticalPadding
  )
  const safeNative =
    Number.isFinite(nativeContentHeight) && nativeContentHeight > 0 ? nativeContentHeight : 0
  return Math.max(INPUT_MIN_HEIGHT, safeNative, explicitMinHeight)
}

export function clampInputFrameHeight(contentHeight: number, maxHeight: number) {
  return Math.min(Math.max(Math.ceil(contentHeight), INPUT_MIN_HEIGHT), maxHeight)
}

export function resolveComposerHeight(
  contentHeight: number,
  expanded: boolean,
  maxHeight: number
): number {
  const contentBased = clampInputFrameHeight(contentHeight, maxHeight)
  if (!expanded) return contentBased
  return Math.min(Math.max(contentBased, INPUT_EXPANDED_DEFAULT_HEIGHT), maxHeight)
}

export function resolveExpandedInputMaxHeight(windowHeight: number): number {
  return Math.min(
    INPUT_MAX_HEIGHT_EXPANDED_CAP,
    Math.round(windowHeight * INPUT_MAX_HEIGHT_EXPANDED_RATIO)
  )
}

/**
 * 只要输入内容达到可展开条件（已展开 / 至少两行 / 超过 36 字符）即常态展示右上角缩放按钮，
 * 不随键盘收起或失焦而闪隐，避免失焦/聚焦切换时挤压输入宽度引起正文重排；单行短文本仍保持清爽隐藏。
 */
export function shouldShowComposerExpandToggle(params: {
  isFocused?: boolean
  isExpanded: boolean
  text: string
  contentHeight: number
}): boolean {
  const { isExpanded, text, contentHeight } = params
  if (isExpanded) return true
  if (text.includes('\n')) return true
  if (exceedsCodePointCount(text, EXPAND_TOGGLE_CHAR_THRESHOLD)) return true
  return contentHeight >= INPUT_MIN_HEIGHT + COMPOSER_LINE_HEIGHT - 4
}
