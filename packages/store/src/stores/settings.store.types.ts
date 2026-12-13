import type {
  AIProviderConfig,
  GlobalModelsConfig,
  AgentBehaviorConfig,
  RagConfig,
  WebSearchConfig,
  SummaryConfig,
  ToolManagementConfig,
  McpServerConfig,
  HotkeyConfig
} from '@baishou/shared'
import type { SettingsConfigKey } from '../settings-config.loader'
import type {
  StoreDiaryEditorShortcutsMap,
  StoreDiaryShortcutActionId
} from './diary-editor-shortcuts.util'
import type {
  StoreDiaryHeadingColorsMap,
  StoreDiaryHeadingLevel
} from './diary-editor-heading-colors.util'

export type AppThemeMode = 'light' | 'dark' | 'system'

export interface SettingsState {
  themeMode: AppThemeMode
  useGlassmorphism: boolean
  locale: string
  themeColor: string
  /** 阅读字号档位：0=小 … 1=默认 … 5=大 */
  fontSizeLevel: number
  /** 是否在顶部窗口栏显示工作空间切换（默认 false） */
  showTopBarVaultSwitcher: boolean
  /** 粘贴或插入日记图片时自动缩放压缩（默认 true） */
  compressImagesOnInsert: boolean
  /** 新建今日日记时打开独立空白片段（专注书写，默认 false） */
  newDiaryFocusFragment: boolean
  /** 日记编辑器快捷键映射（actionId → CodeMirror chord） */
  diaryEditorShortcuts: StoreDiaryEditorShortcutsMap
  /** 日记编辑器 Markdown 标题自定义颜色（h1–h6 → #rrggbb） */
  headingColors?: StoreDiaryHeadingColorsMap

  providers: AIProviderConfig[]
  globalModels: GlobalModelsConfig | null
  agentBehavior: AgentBehaviorConfig | null
  ragConfig: RagConfig | null
  webSearchConfig: WebSearchConfig | null
  summaryConfig: SummaryConfig | null
  toolManagementConfig: ToolManagementConfig | null
  mcpServerConfig: McpServerConfig | null
  hotkeyConfig: HotkeyConfig | null
  cloudSyncConfig: any | null

  isLoading: boolean
  configHydrated: boolean
  loadedConfigKeys: SettingsConfigKey[]
  loadingConfigKeys: SettingsConfigKey[]
  failedConfigKeys: SettingsConfigKey[]
}

export interface SettingsActions {
  setThemeMode: (mode: AppThemeMode) => void
  toggleGlassmorphism: (enabled: boolean) => void
  setLocale: (locale: string) => void
  setThemeColor: (color: string) => void
  setFontSizeLevel: (level: number) => void
  setShowTopBarVaultSwitcher: (show: boolean) => void
  setCompressImagesOnInsert: (enabled: boolean) => void
  setNewDiaryFocusFragment: (enabled: boolean) => void
  setDiaryEditorShortcut: (actionId: StoreDiaryShortcutActionId, chord: string) => void
  resetDiaryEditorShortcut: (actionId: StoreDiaryShortcutActionId) => void
  resetAllDiaryEditorShortcuts: () => void
  setDiaryHeadingColor: (level: StoreDiaryHeadingLevel, color: string | null) => void
  resetDiaryHeadingColor: (level: StoreDiaryHeadingLevel) => void
  resetAllDiaryHeadingColors: () => void

  loadConfig: (options?: { force?: boolean }) => Promise<void>
  /** 强制从主进程重新拉取指定配置键（忽略已加载缓存） */
  reloadConfigKeys: (keys: SettingsConfigKey[]) => Promise<void>
  /** 仅从主进程读取并回灌 UI 偏好（绝对不反向写主进程） */
  hydrateUiPreferencesFromMain: () => Promise<boolean>
  /** 增量同步或主进程重扫盘完成后，刷新全部主进程配置与 UI 偏好缓存（绝对不反向写盘） */
  refreshSettingsAfterSync: () => Promise<void>
  ensureConfigForSegment: (segment: string) => Promise<void>
  retryConfigForSegment: (segment: string) => Promise<void>
  ensureConfigKeys: (
    keys: SettingsConfigKey[],
    options?: { trackGlobalLoading?: boolean }
  ) => Promise<void>
  scheduleDeferredConfigWarmup: () => void
  cancelDeferredConfigWarmup: () => void
  resetSettingsConfigCache: () => void
  isSegmentConfigReady: (segment: string) => boolean
  isSegmentConfigFailed: (segment: string) => boolean

  setProviders: (providers: AIProviderConfig[]) => Promise<void>
  updateProvider: (provider: AIProviderConfig) => Promise<void>
  patchProvider: (providerId: string, updates: Partial<AIProviderConfig>) => Promise<void>
  toggleProvider: (id: string, isEnabled: boolean) => Promise<void>

  setGlobalModels: (config: GlobalModelsConfig) => Promise<void>
  patchGlobalModels: (patch: Partial<GlobalModelsConfig>) => Promise<void>
  setAgentBehaviorConfig: (config: AgentBehaviorConfig) => Promise<void>
  setRagConfig: (config: RagConfig) => Promise<void>
  setWebSearchConfig: (config: WebSearchConfig) => Promise<void>
  setSummaryConfig: (config: SummaryConfig) => Promise<void>
  setToolManagementConfig: (config: ToolManagementConfig) => Promise<void>
  setMcpServerConfig: (config: McpServerConfig) => Promise<void>
  refreshMcpAuthToken: () => Promise<McpServerConfig | void>
  setHotkeyConfig: (config: HotkeyConfig) => Promise<void>
  setCloudSyncConfig: (config: any) => Promise<void>
}

export type SettingsStore = SettingsState & SettingsActions
