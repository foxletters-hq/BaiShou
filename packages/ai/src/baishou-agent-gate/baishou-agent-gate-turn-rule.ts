import {
  AgentGateEffect,
  AgentGateRiskLevel,
  resolveCommandPrefixPatternFromCommand,
  resolveCommandPrefixPatternsFromCommand,
  type AgentGatePermissionRule,
  type AgentGatePreview,
  type AgentGateResourceRef
} from '@baishou/shared'

export function buildTurnAllowRule(input: {
  action: string
  resources: AgentGateResourceRef[]
  alwaysPatterns?: string[]
  preview?: AgentGatePreview
}): AgentGatePermissionRule | null {
  const declared = input.alwaysPatterns?.find((item) => item.trim().length > 0)?.trim()
  const shellResource = input.resources.find((item) => item.kind === 'shell_command')
  if (shellResource || input.preview?.type === 'command') {
    const commandFromPreview =
      input.preview?.type === 'command'
        ? input.preview.prefixPattern || input.preview.command
        : null
    const commandPattern =
      declared ||
      (shellResource ? resolveCommandPrefixPatternFromCommand(shellResource.value) : null) ||
      (typeof commandFromPreview === 'string' && commandFromPreview.trim()
        ? (resolveCommandPrefixPatternFromCommand(commandFromPreview) ?? commandFromPreview.trim())
        : null)
    if (!commandPattern) return null
    return { action: input.action, effect: AgentGateEffect.Allow, pattern: commandPattern }
  }

  return { action: input.action, effect: AgentGateEffect.Allow }
}

export function buildTurnAllowRules(input: {
  action: string
  resources: AgentGateResourceRef[]
  alwaysPatterns?: string[]
  preview?: AgentGatePreview
}): AgentGatePermissionRule[] {
  const shellResource = input.resources.find((item) => item.kind === 'shell_command')
  if (shellResource) {
    const declared = (input.alwaysPatterns ?? []).map((p) => p.trim()).filter(Boolean)
    const patterns =
      declared.length > 0 ? declared : resolveCommandPrefixPatternsFromCommand(shellResource.value)
    if (patterns.length > 0) {
      return patterns.map((pattern) => ({
        action: input.action,
        effect: AgentGateEffect.Allow,
        pattern
      }))
    }
  }
  const rule = buildTurnAllowRule(input)
  return rule ? [rule] : []
}

export function isSafeGateRisk(metadata?: Record<string, unknown>): boolean {
  return metadata?.riskLevel === AgentGateRiskLevel.Safe
}
