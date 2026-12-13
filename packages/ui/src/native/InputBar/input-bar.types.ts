import type { ReactNode } from 'react'
import type { SharedValue } from 'react-native-reanimated'
import type { PromptShortcut, ReasoningEffortSetting } from '@baishou/shared'
import type { ComposerDraftStorage, ComposerOnSend } from '../../shared/composer-draft'
import type { ContextUsageRingProps } from './ContextUsageRing'

export interface InputBarModelSelector {
  currentProviderId?: string | null
  currentModelId?: string | null
  currentProviderType?: string | null
  displayModelName?: string | null
  providers?: Array<{
    id: string
    name: string
    type?: string
    models?: string[]
    enabledModels?: string[]
  }>
  onSelectModel: (providerId: string, modelId: string) => void
  onManageProviders?: () => void
  reasoningEffort?: {
    value: ReasoningEffortSetting
    options: ReasoningEffortSetting[]
    onChange: (value: ReasoningEffortSetting) => void
  }
}

export interface InputBarProps {
  isLoading: boolean
  /** 为 true 时，即使正在加载也允许发送（用于支持排队的会话场景，有输入时显示发送键而非停止键） */
  allowSendWhileLoading?: boolean
  /** 返回 false 时保留输入内容与草稿 */
  onSend: ComposerOnSend
  onStop?: () => void
  /** 为 true 时不发送并触发 onComposerBlocked */
  composerBlocked?: boolean
  onComposerBlocked?: () => void
  /** 传入后自动持久化/恢复未发送草稿（按会话隔离） */
  composerDraftKey?: string
  composerDraftStorage?: ComposerDraftStorage
  assistantName?: string
  onAssistantTap?: () => void
  onRecall?: () => void
  shortcuts?: PromptShortcut[]
  onTriggerShortcut?: () => void
  onManageShortcuts?: () => void
  onOpenTools?: () => void
  searchMode?: boolean
  onToggleSearchMode?: () => void
  ttsMode?: 'always' | 'manual'
  onToggleTtsMode?: () => void
  /** 输入框获得焦点时回调（用于键盘预抬，避免闪动） */
  onInputFocus?: () => void
  /** 输入框失去焦点时回调（用于收起键盘垫高防呆） */
  onInputBlur?: () => void
  /** 整栏基础高度变化（不含 + 展开面板）时回调，供外层列表底部留白同步 */
  onHeightChange?: (height: number) => void
  /** 可选 UI 线程共享值：同步 + 展开面板当前动画高度，供外层消息列表做微信式整页上移 */
  plusPanelLiftSv?: SharedValue<number>
  /** 打开 `+` 面板前由外层接管当前键盘抬升高度，返回当前抬升值以实现键盘到 `+` 面板的无缝单向过渡 */
  onPlusPanelOpen?: () => number
  /** GPU 固定高度抽屉模式：与外层 bottom 负偏移原子同步的静态占位高度（避免每帧动画 height 引发 Fabric 抖动） */
  plusPanelSlotHeight?: number
  /** GPU 固定高度抽屉模式：通知外层更新 `+` 面板静态占位高度（卸载或收起重置时为 0） */
  onPlusPanelSlotHeightChange?: (height: number) => void
  /** 为 false 时禁用底部主输入框（气泡内联编辑时避免双键盘/抢焦点） */
  composerEnabled?: boolean
  /** 模型与思考强度联合选择配置，显示在发送按钮左侧 */
  modelSelector?: InputBarModelSelector
  /** 会话思考强度，显示在发送按钮左侧（未配置 modelSelector 时的后向兼容） */
  reasoningEffort?: {
    value: ReasoningEffortSetting
    options: ReasoningEffortSetting[]
    onChange: (value: ReasoningEffortSetting) => void
  }
  /** 是否存在聊天背景图（为 true 时底栏外层透明、输入卡片使用悬浮毛玻璃质感，避免纯白遮挡） */
  hasChatBackground?: boolean
  /** 渲染在输入栏外壳上方的附加内容（如待发排队列表、编辑排队标签） */
  topSlot?: ReactNode
  /** 会话上下文占用圆环配置（传入后渲染在输入框与发送键之间） */
  contextUsage?: ContextUsageRingProps | null
}

export interface InputBarDraft {
  text: string
  skillRefs?: Array<{ command: string; content: string }>
}

export interface InputBarRef {
  insertText: (text: string) => void
  setText: (text: string) => void
  restoreDraft: (draft: InputBarDraft) => void
  insertShortcutContent: (content: string) => void
  applyShortcut: (shortcut: PromptShortcut) => void
  focus: () => void
  blur: () => void
  /** 查询底层原生 TextInput 当前是否处于聚焦态（用于键盘避让与原生焦点自愈同步） */
  isFocused?: () => boolean
  closePlusPanel?: () => void
  /** 无动画立即收起 + 面板（切页/失焦清理时使用，切回时不残留展开态） */
  closePlusPanelImmediate?: () => void
}
