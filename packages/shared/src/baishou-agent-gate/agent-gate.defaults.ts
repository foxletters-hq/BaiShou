import { AgentGateProfileId } from './agent-gate.enums'
import type { AgentGatePermissionRule, BaishouAgentGateConfig } from './agent-gate.types'
import { migrateLegacyExternalPathFields, migrateLegacyTrustMode } from './agent-gate-migrate.util'
import { DEFAULT_WORKSPACE_COMMAND_BLACKLIST } from './agent-gate-shell-match.util'

export const DEFAULT_AGENT_GATE_EXCLUSION_LIST = ['diary_delete', 'memory_delete'] as const

export const AGENT_GATE_REQUEST_ID_PREFIX = 'bag_'
export const AGENT_GATE_ALLOWLIST_ENTRY_ID_PREFIX = 'bagal_'
export const BAISHOU_AGENT_GATE_CONFIG_KEY = 'baishou_agent_gate_config'

export const AGENT_GATE_LIFECYCLE_COMPRESSION_SAVE_DIARY = 'lifecycle_compression_save_diary'

/** Prefix for reject-with-feedback messages returned to the model */
export const AGENT_GATE_CORRECTED_FEEDBACK_PREFIX = '[用户纠正]'

/**
 * Scene default rules (stacked under user permissionRules).
 * Layered evaluation: later rules win (findLast).
 */
export const AGENT_GATE_PROFILE_DEFAULT_RULES: Record<
  AgentGateProfileId,
  readonly AgentGatePermissionRule[]
> = {
  [AgentGateProfileId.Companion]: []
}

/** 伙伴会话默认门控（Vault 级） */
export const DEFAULT_BAISHOU_AGENT_GATE_CONFIG: BaishouAgentGateConfig = {
  exclusionList: [...DEFAULT_AGENT_GATE_EXCLUSION_LIST],
  allowlist: [],
  hideDeniedTools: true
}

export function cloneBaishouAgentGateConfig(
  source?: BaishouAgentGateConfig | null,
  defaults: BaishouAgentGateConfig = DEFAULT_BAISHOU_AGENT_GATE_CONFIG
): BaishouAgentGateConfig {
  const base: BaishouAgentGateConfig = {
    ...defaults,
    exclusionList: [...defaults.exclusionList],
    allowlist: [],
    permissionRules: defaults.permissionRules?.map((rule) => ({ ...rule }))
  }
  if (!source) return base

  const merged: BaishouAgentGateConfig = {
    exclusionList: [...(source.exclusionList ?? base.exclusionList)],
    allowlist: (source.allowlist ?? []).map((entry) => ({ ...entry })),
    actionRules: source.actionRules ? { ...source.actionRules } : undefined,
    permissionRules: source.permissionRules?.map((rule) => ({ ...rule })),
    hideDeniedTools: source.hideDeniedTools ?? base.hideDeniedTools,
    scopePreset: source.scopePreset ?? base.scopePreset,
    approvalPreset: source.approvalPreset ?? base.approvalPreset,
    securityMode: source.securityMode ?? base.securityMode,
    commandBlacklist: [
      ...(source.commandBlacklist ?? base.commandBlacklist ?? DEFAULT_WORKSPACE_COMMAND_BLACKLIST)
    ]
  }

  return migrateLegacyTrustMode(
    migrateLegacyExternalPathFields({
      ...merged,
      ...(source as BaishouAgentGateConfig & {
        trustMode?: string
        forceAskExternalPath?: boolean
        externalPathEffect?: 'ask' | 'allow' | 'deny'
        trustedExternalDirs?: string[]
      })
    })
  )
}

/** 把 source 的字段写回运行时持有的同一份配置对象。 */
export function assignBaishouAgentGateConfig(
  target: BaishouAgentGateConfig,
  source: BaishouAgentGateConfig
): void {
  target.exclusionList = [...source.exclusionList]
  target.allowlist = source.allowlist.map((entry) => ({ ...entry }))
  target.actionRules = source.actionRules ? { ...source.actionRules } : undefined
  target.permissionRules = source.permissionRules?.map((rule) => ({ ...rule }))
  target.hideDeniedTools = source.hideDeniedTools
  target.scopePreset = source.scopePreset
  target.approvalPreset = source.approvalPreset
  target.securityMode = source.securityMode
  if (source.commandBlacklist) {
    target.commandBlacklist = [...source.commandBlacklist]
  } else {
    delete target.commandBlacklist
  }
}
