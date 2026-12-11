import type {
  ReasoningEffortSetting,
  SummaryGenerationMode,
  SummaryPromptLocale,
  SummaryTemplateKey,
  SummaryTemplatesMap
} from '@baishou/shared'
import type { SessionModelProvider } from '../SessionModelMenu'

export interface SummarySettingsAssistantOption {
  id: string
  name: string
  avatarPath?: string
}

export interface SummaryInstructionsConfig {
  monthlySummarySource: 'weeklies' | 'diaries'
  promptLocale: SummaryPromptLocale
  instructionsByLocale: Partial<Record<SummaryPromptLocale, SummaryTemplatesMap>>
  customGenerationSystemPromptByLocale: Partial<Record<SummaryPromptLocale, string>>
  generationMode: SummaryGenerationMode
  generationAssistantId?: string
  injectSharedMemoryBeforeGenerate: boolean
  sharedMemoryLookbackMonths: number
}

export type SummarySettingsChangeOptions = {
  /** Only Save / Restore default should persist generation templates. */
  includeTemplates?: boolean
}

export interface SummaryModelControlProps {
  providers: SessionModelProvider[]
  providerId: string
  modelId: string
  reasoningEffort?: ReasoningEffortSetting
  onSelectModel: (providerId: string, modelId: string) => void
  onChangeReasoningEffort?: (value: ReasoningEffortSetting) => void
  onManageProviders?: () => void
}

export type SummaryCustomEditorTab = SummaryTemplateKey | 'system'

export interface SummarySettingsViewProps {
  config: SummaryInstructionsConfig
  assistants?: SummarySettingsAssistantOption[]
  summaryModel?: SummaryModelControlProps
  onChange: (config: SummaryInstructionsConfig, options?: SummarySettingsChangeOptions) => void
  onResetTemplate?: (type: SummaryTemplateKey, locale: SummaryPromptLocale) => string
}
