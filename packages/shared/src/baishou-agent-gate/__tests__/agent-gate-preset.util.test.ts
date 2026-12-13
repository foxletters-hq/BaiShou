import { describe, expect, it } from 'vitest'
import { AgentGateEffect } from '../agent-gate.enums'
import {
  DEFAULT_BAISHOU_AGENT_GATE_CONFIG,
  cloneBaishouAgentGateConfig
} from '../agent-gate.defaults'
import {
  applyWorkspaceSecurityModeToConfig,
  matchesCommandBlacklist,
  resolveWorkspaceSecurityMode,
  sortPermissionRulesForLastMatch
} from '../agent-gate-preset.util'
import { hasCatchAllAllowRule } from '../agent-gate-migrate.util'

describe('agent-gate-preset.util (security modes)', () => {
  it('allow_list has no catch-all allow', () => {
    const next = applyWorkspaceSecurityModeToConfig(
      cloneBaishouAgentGateConfig(null, DEFAULT_BAISHOU_AGENT_GATE_CONFIG),
      'allow_list'
    )
    expect(next.securityMode).toBe('allow_list')
    expect(hasCatchAllAllowRule(next)).toBe(false)
  })

  it('full_access adds catch-all allow', () => {
    const next = applyWorkspaceSecurityModeToConfig(
      cloneBaishouAgentGateConfig(null, DEFAULT_BAISHOU_AGENT_GATE_CONFIG),
      'full_access'
    )
    expect(next.securityMode).toBe('full_access')
    expect(hasCatchAllAllowRule(next)).toBe(true)
  })

  it('resolveWorkspaceSecurityMode defaults to allow_list and migrates legacy auto_review', () => {
    expect(resolveWorkspaceSecurityMode(undefined)).toBe('allow_list')
    expect(
      resolveWorkspaceSecurityMode({
        ...cloneBaishouAgentGateConfig(null, DEFAULT_BAISHOU_AGENT_GATE_CONFIG),
        securityMode: 'auto_review' as never
      })
    ).toBe('allow_list')
    expect(
      resolveWorkspaceSecurityMode({
        ...cloneBaishouAgentGateConfig(null, DEFAULT_BAISHOU_AGENT_GATE_CONFIG),
        securityMode: 'full_access'
      })
    ).toBe('full_access')
  })

  it('matchesCommandBlacklist catches rm -rf', () => {
    expect(matchesCommandBlacklist('rm -rf /tmp/x', undefined)).toBe(true)
    expect(matchesCommandBlacklist('git status', undefined)).toBe(false)
    expect(matchesCommandBlacklist('cmd /c mkdir foo', undefined)).toBe(false)
  })

  it('should keep an empty user blacklist instead of falling back to defaults', () => {
    expect(matchesCommandBlacklist('mkdir foo', [])).toBe(false)
    expect(matchesCommandBlacklist('mkdir foo', ['mkdir'])).toBe(true)
    const next = applyWorkspaceSecurityModeToConfig(
      {
        ...cloneBaishouAgentGateConfig(null, DEFAULT_BAISHOU_AGENT_GATE_CONFIG),
        commandBlacklist: []
      },
      'allow_list'
    )
    expect(next.commandBlacklist).toEqual([])
  })

  it('sortPermissionRulesForLastMatch keeps pattern rules after bare', () => {
    const sorted = sortPermissionRulesForLastMatch([
      { action: 'skill_read', pattern: 'writer-*', effect: AgentGateEffect.Allow },
      { action: 'skill_read', effect: AgentGateEffect.Ask }
    ])
    expect(sorted[0]?.pattern).toBeUndefined()
    expect(sorted[1]?.pattern).toBe('writer-*')
  })
})
