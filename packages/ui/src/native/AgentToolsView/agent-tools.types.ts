import type { AgentGateEffect, EmojiToolConfig } from '@baishou/shared'

/**
 * 伙伴工具全局启停与个性化参数配置数据结构。
 */
export interface ToolManagementConfig {
  /** 已禁用的工具标识符列表 */
  disabledToolIds: string[]
  /** 各工具的自定义运行参数映射表 */
  customConfigs: Record<string, Record<string, unknown>>
  /** 表情包回复工具分组与贴图配置 */
  emojiConfig?: EmojiToolConfig
  /** 是否开启伙伴工作过程趣味状态文案（如「伙伴正在喝茶…」），默认开启 true */
  playfulProcessStatus?: boolean
}

/**
 * 移动端伙伴工具配置面板属性契约。
 */
export interface AgentToolsViewProps {
  config: ToolManagementConfig
  onChange: (config: ToolManagementConfig) => void
  /** 传入后按伙伴对话「允许 / 询问 / 拒绝」三态权限展示，替代纯布尔开关 */
  resolveToolEffect?: (toolId: string) => AgentGateEffect
  onToolEffectChange?: (toolId: string, effect: AgentGateEffect) => void
  /** 嵌入外层滚动容器时禁用自身纵向滚动 */
  disableScroll?: boolean
  /** 跳转至独立的移动端表情包管理页 */
  onOpenEmojiSettings?: () => void
}

/**
 * 单个工具可配置参数的表单元数据描述。
 */
export interface ToolConfigParam {
  key: string
  label: string
  type: 'integer' | 'boolean' | 'string' | 'select'
  defaultValue: unknown
  min?: number
  max?: number
  icon?: string
}

/**
 * 伙伴内置工具目录项定义。
 */
export interface AgentToolDef {
  id: string
  category: string
  name: string
  tooltipKey: string
  configurableParams?: ToolConfigParam[]
  canBeDisabled?: boolean
}
