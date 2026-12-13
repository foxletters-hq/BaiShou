import { describe, expect, it } from 'vitest'
import { AgentGateEffect, AgentGateTrustMode } from '../agent-gate.enums'
import { sanitizeBaishouAgentGateConfigPatch } from '../agent-gate-config.sanitize'

describe('sanitizeBaishouAgentGateConfigPatch', () => {
  it('rejects wildcard permission rule patterns while keeping valid action rules', () => {
    const patch = sanitizeBaishouAgentGateConfigPatch({
      permissionRules: [
        { action: 'diary_write', pattern: '*', effect: AgentGateEffect.Allow },
        { action: 'diary_write', effect: AgentGateEffect.Ask }
      ]
    })
    expect(patch.permissionRules).toEqual([{ action: 'diary_write', effect: AgentGateEffect.Ask }])
  })

  it('rejects wildcard allowlist patterns while keeping specific patterns', () => {
    const patch = sanitizeBaishouAgentGateConfigPatch({
      allowlist: [
        { id: 'a', action: 'skill_read', createdAt: 1, pattern: '*' },
        {
          id: 'b',
          action: 'skill_read',
          createdAt: 2,
          pattern: 'writer-*',
          resourceKind: 'skill'
        }
      ]
    })
    expect(patch.allowlist).toHaveLength(1)
    expect(patch.allowlist?.[0]?.pattern).toBe('writer-*')
  })

  it('migrates legacy FullTrust to catch-all allow rule and keeps safety toggles', () => {
    const patch = sanitizeBaishouAgentGateConfigPatch({
      trustMode: AgentGateTrustMode.FullTrust,
      hideDeniedTools: false
    } as never)
    expect(patch.permissionRules).toEqual(
      expect.arrayContaining([{ action: '*', effect: AgentGateEffect.Allow }])
    )
    expect((patch as { trustMode?: unknown }).trustMode).toBeUndefined()
    expect(patch.hideDeniedTools).toBe(false)
  })

  it('migrates legacy external fields into external_directory rules', () => {
    const patch = sanitizeBaishouAgentGateConfigPatch({
      externalPathEffect: 'deny',
      trustedExternalDirs: [' D:/Notes ', '*', 'C:/Safe']
    } as never)
    expect(
      patch.permissionRules?.some(
        (rule) => rule.action === 'external_directory' && rule.effect === AgentGateEffect.Deny
      )
    ).toBe(true)
  })

  it('migrates trusted dirs into patterned Allow rules', () => {
    const patch = sanitizeBaishouAgentGateConfigPatch({
      externalPathEffect: 'allow',
      trustedExternalDirs: ['D:/Notes']
    } as never)
    expect(
      patch.permissionRules?.some(
        (rule) =>
          rule.action === 'external_directory' &&
          rule.pattern === 'D:/Notes/**' &&
          rule.effect === AgentGateEffect.Allow
      )
    ).toBe(true)
  })
})
