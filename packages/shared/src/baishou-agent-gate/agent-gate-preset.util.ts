import type { AgentWorkspaceSecurityMode, BaishouAgentGateConfig } from './agent-gate.types'
import { hasCatchAllAllowRule, setCatchAllAllowRule } from './agent-gate-migrate.util'
import {
  DEFAULT_WORKSPACE_COMMAND_BLACKLIST,
  isDangerousShellCommand,
  unwrapWindowsCmdInvocation
} from './agent-gate-shell-match.util'

export type { AgentWorkspaceSecurityMode }

/** @deprecated 保留导出供旧测试/兼容路径 */
export type { AgentGateScopePreset, AgentGateApprovalPreset } from './agent-gate.types'

/**
 * 将安全模式展开为 permissionRules（兼容移动端设置卡片与历史迁移）。
 */
export function applyWorkspaceSecurityModeToConfig(
  config: BaishouAgentGateConfig,
  mode: AgentWorkspaceSecurityMode
): BaishouAgentGateConfig {
  const fullAccess = mode === 'full_access'
  const normalizedMode: AgentWorkspaceSecurityMode = fullAccess ? 'full_access' : 'allow_list'
  const next = setCatchAllAllowRule(config, fullAccess)
  const commandBlacklist = Array.isArray(next.commandBlacklist)
    ? [...next.commandBlacklist]
    : [...DEFAULT_WORKSPACE_COMMAND_BLACKLIST]

  return {
    ...next,
    securityMode: normalizedMode,
    commandBlacklist,
    scopePreset: undefined,
    approvalPreset: undefined
  }
}

/** 从配置读取安全模式；缺省 allow_list（兼容旧 auto_review 落盘配置） */
export function resolveWorkspaceSecurityMode(
  config: BaishouAgentGateConfig | null | undefined
): AgentWorkspaceSecurityMode {
  const mode = config?.securityMode as string | undefined
  if (mode === 'full_access') {
    return 'full_access'
  }
  if (mode === 'allow_list' || mode === 'auto_review') {
    return 'allow_list'
  }
  if (config?.approvalPreset === 'never_ask' || (config != null && hasCatchAllAllowRule(config))) {
    return 'full_access'
  }
  return 'allow_list'
}

/**
 * 命令是否命中黑名单（用户配置模式 + 内置危险命令检测）。
 */
export function matchesCommandBlacklist(
  command: string,
  blacklist: readonly string[] | undefined
): boolean {
  const normalized = unwrapWindowsCmdInvocation(command)
  if (!normalized) return false
  if (!Array.isArray(blacklist) && isDangerousShellCommand(normalized)) return true

  const patterns = Array.isArray(blacklist) ? blacklist : DEFAULT_WORKSPACE_COMMAND_BLACKLIST
  const haystack = normalized.toLowerCase()
  return patterns.some((raw) => {
    const pattern = raw.trim().toLowerCase()
    if (!pattern) return false
    if (!pattern.includes('*')) {
      return haystack.includes(pattern)
    }
    const escaped = pattern.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*')
    try {
      return new RegExp(escaped, 'i').test(normalized)
    } catch {
      return haystack.includes(pattern.replace(/\*/g, ''))
    }
  })
}

export { CATCH_ALL_ALLOW_RULE } from './agent-gate-migrate.util'

/** 稳定排序：无 pattern 在前、有 pattern 在后 */
export function sortPermissionRulesForLastMatch<T extends { pattern?: string }>(
  rules: readonly T[]
): T[] {
  return [...rules].sort((a, b) => {
    const ap = a.pattern ? 1 : 0
    const bp = b.pattern ? 1 : 0
    return ap - bp
  })
}
