import { z } from 'zod'
import type {
  AgentDialogueSelectionState,
  AgentDialogueSelectionSwitchEvent,
  DialogueModelSelectionSource
} from '../utils/agent-dialogue-model.util'

export type {
  AgentDialogueSelectionState,
  AgentDialogueSelectionSwitchEvent,
  DialogueModelSelectionSource
}

export const AgentSessionKindSchema = z.enum(['companion'])
export type AgentSessionKind = z.infer<typeof AgentSessionKindSchema>

export interface AgentSessionMetadata {
  sessionKind?: AgentSessionKind
  selection?: AgentDialogueSelectionState
  lastSelectionSwitch?: AgentDialogueSelectionSwitchEvent
}
