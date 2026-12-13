import type React from 'react'
import type { AgentToolScene, EmojiToolConfig, ToolManagementConfig } from '@baishou/shared'

export type { AgentToolScene, EmojiToolConfig, ToolManagementConfig }

export type AgentToolsConfig = ToolManagementConfig

export interface AgentToolsViewProps {
  config: AgentToolsConfig
  onChange: (config: AgentToolsConfig) => void
  /** 工具作用域（保留参数兼容） */
  scene?: AgentToolScene
  /** 渲染宿主：独立设置页面或桌面模态弹窗 */
  presentation?: 'page' | 'dialog'
  /** 弹窗宿主关闭回调 */
  onClose?: () => void
  /** 子面板激活态通知钩子 */
  onSubpageActiveChange?: (active: boolean) => void
}

export interface ToolConfigParam {
  key: string
  label: string
  type: 'integer' | 'boolean' | 'string' | 'select'
  defaultValue: unknown
  min?: number
  max?: number
  icon?: string
}

export interface AgentToolDef {
  id: string
  category: string
  name: string
  icon: React.ReactNode
  tooltipKey: string
  configurableParams?: ToolConfigParam[]
  /** 为 false 时锁定为常驻开启状态 */
  canBeDisabled?: boolean
}
