/** 底部紧凑胶囊输入栏默认高度（单行 40px + 上下留白 14px = 54px），用于悬浮按钮与初始底栏定位 */
export const INPUT_DOCK_HEIGHT = 54
/** 编辑态：保存按钮与 token 行距键盘顶部的留白 */
export const BUBBLE_EDIT_KEYBOARD_BUFFER = 72
/** 编辑态且键盘收起时：保存/token 与底部工具栏之间的额外间距 */
export const BUBBLE_EDIT_DOCK_GAP = 16

export const IDLE_LIVE_COMPRESSION = {
  phase: 'auto' as const,
  summary: '',
  reasoning: '',
  isActive: false
}

/** 列表内流式助手气泡的稳定 key，落库前后保持同一挂载点 */
export const LIVE_ASSISTANT_STREAM_KEY = 'live-assistant-stream'
/** linger 结束后短保留 live 展示，等布局稳定后尽快释放 minHeight 与按钮态 */
export const HOLD_LIVE_PRESENTATION_MS = 100
/** 空对话态中心伙伴头像边长，对齐原先空态圆标占位 */
export const EMPTY_CHAT_AVATAR_SIZE = 88

export type IdleLiveCompression = typeof IDLE_LIVE_COMPRESSION
