import {
  AgentGateEffect,
  DEFAULT_AGENT_GATE_EXCLUSION_LIST,
  type AgentGateCapabilityId,
  type AgentGateConfigScope,
  type AgentGatePermissionRule,
  type AgentToolScene
} from '@baishou/shared'

export type AgentGateSettingsTranslate = (
  key: string,
  fallback: string,
  options?: Record<string, unknown>
) => string

export function scopesMatch(a?: AgentGateConfigScope, b?: AgentGateConfigScope): boolean {
  if (!a && !b) return true
  if (!a || !b) return false
  return a.kind === b.kind
}

export function capabilityTitle(id: AgentGateCapabilityId, t: AgentGateSettingsTranslate): string {
  switch (id) {
    case 'diary_write':
      return t('settings.agent_gate_cap_diary_write', 'Diary write')
    case 'diary_delete':
      return t('settings.agent_gate_cap_diary_delete', 'Diary delete')
    case 'summary_write':
      return t('settings.agent_gate_cap_summary_write', 'Summary write')
    case 'memory_store':
      return t('settings.agent_gate_cap_memory_store', 'Memory store')
    case 'memory_delete':
      return t('settings.agent_gate_cap_memory_delete', 'Memory delete')
    case 'skill_write':
      return t('settings.agent_gate_cap_skill_write', 'Skill write')
    case 'skill_read':
      return t('settings.agent_gate_cap_skill_read', 'Skill read')
    default:
      return id
  }
}

export function capabilityHint(id: AgentGateCapabilityId, t: AgentGateSettingsTranslate): string {
  switch (id) {
    case 'diary_write':
      return t('settings.agent_gate_cap_diary_write_hint', 'Create or update diary entries')
    case 'diary_delete':
      return t(
        'settings.agent_gate_cap_diary_delete_hint',
        'Deleting diary entries requires confirmation'
      )
    case 'summary_write':
      return t('settings.agent_gate_cap_summary_write_hint', 'Create or update periodic summaries')
    case 'memory_store':
      return t('settings.agent_gate_cap_memory_store_hint', 'Store long-term memories')
    case 'memory_delete':
      return t(
        'settings.agent_gate_cap_memory_delete_hint',
        'Deleting memories requires confirmation'
      )
    case 'skill_write':
      return t('settings.agent_gate_cap_skill_write_hint', 'Create or update skill definitions')
    case 'skill_read':
      return t('settings.agent_gate_cap_skill_read_hint', 'Read skill markdown content')
    default:
      return ''
  }
}

export function capabilityEffectOptions(cap: {
  lockedToAsk?: boolean
  disallowAllow?: boolean
}): AgentGateEffect[] {
  if (cap.lockedToAsk) return [AgentGateEffect.Ask]
  if (cap.disallowAllow) return [AgentGateEffect.Ask, AgentGateEffect.Deny]
  return [AgentGateEffect.Allow, AgentGateEffect.Ask, AgentGateEffect.Deny]
}

export function effectLabel(effect: AgentGateEffect, t: AgentGateSettingsTranslate): string {
  if (effect === AgentGateEffect.Allow) return t('settings.agent_gate_effect_allow', 'Allow')
  if (effect === AgentGateEffect.Deny) return t('settings.agent_gate_effect_deny', 'Deny')
  return t('settings.agent_gate_effect_ask', 'Ask')
}

export function resolveExclusionList(
  config: { exclusionList?: string[] },
  _scene?: AgentToolScene
): string[] {
  return config.exclusionList ?? [...DEFAULT_AGENT_GATE_EXCLUSION_LIST]
}

export function nextExclusionList(
  current: string[],
  draft: string
): string[] | 'empty' | 'duplicate' {
  const action = draft.trim()
  if (!action) return 'empty'
  if (current.includes(action)) return 'duplicate'
  return [...current, action]
}

export function normalizeTrustedDirDraft(draft: string): string | null {
  const dir = draft.trim().replace(/\\/g, '/')
  if (!dir || dir === '*' || dir === '**' || dir === '**/*') return null
  return dir
}

export function nextTrustedDirs(
  current: string[],
  draft: string
): string[] | 'invalid' | 'duplicate' {
  const dir = normalizeTrustedDirDraft(draft)
  if (!dir) return 'invalid'
  if (current.includes(dir)) return 'duplicate'
  return [...current, dir]
}

export function buildPermissionRule(
  actionDraft: string,
  effect: AgentGateEffect,
  patternDraft: string
): AgentGatePermissionRule | null {
  const action = actionDraft.trim()
  if (!action) return null
  return {
    action,
    effect,
    ...(patternDraft.trim() ? { pattern: patternDraft.trim() } : {})
  }
}

export function movePermissionRule(
  rules: AgentGatePermissionRule[],
  index: number,
  delta: number
): AgentGatePermissionRule[] | null {
  const target = index + delta
  if (target < 0 || target >= rules.length) return null
  const next = [...rules]
  const [item] = next.splice(index, 1)
  if (!item) return null
  next.splice(target, 0, item)
  return next
}
