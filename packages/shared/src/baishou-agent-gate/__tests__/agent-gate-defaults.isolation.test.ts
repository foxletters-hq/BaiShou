import { describe, expect, it } from 'vitest'
import { AgentGateEffect } from '../agent-gate.enums'
import {
  DEFAULT_BAISHOU_AGENT_GATE_CONFIG,
  cloneBaishouAgentGateConfig
} from '../agent-gate.defaults'
import {
  applyCapabilityStateToConfig,
  capabilityStateFromConfig
} from '../agent-gate-capability.util'
import { hasCatchAllAllowRule } from '../agent-gate-migrate.util'

describe('companion gate defaults isolation', () => {
  it('uses safe defaults for companion and empty allowlist', () => {
    expect(hasCatchAllAllowRule(DEFAULT_BAISHOU_AGENT_GATE_CONFIG)).toBe(false)
    expect(DEFAULT_BAISHOU_AGENT_GATE_CONFIG.allowlist).toEqual([])
    expect(DEFAULT_BAISHOU_AGENT_GATE_CONFIG.exclusionList).toContain('diary_delete')
    expect(DEFAULT_BAISHOU_AGENT_GATE_CONFIG.exclusionList).toContain('memory_delete')
  })

  it('does not mutate shared defaults when cloning or updating capabilities', () => {
    const cloned = cloneBaishouAgentGateConfig({
      ...DEFAULT_BAISHOU_AGENT_GATE_CONFIG,
      permissionRules: [{ action: '*', effect: AgentGateEffect.Allow }],
      allowlist: [
        {
          id: 'bagal_1',
          action: 'diary_write',
          createdAt: 1
        }
      ]
    })
    const fresh = cloneBaishouAgentGateConfig(null, DEFAULT_BAISHOU_AGENT_GATE_CONFIG)
    expect(hasCatchAllAllowRule(cloned)).toBe(true)
    expect(hasCatchAllAllowRule(fresh)).toBe(false)
    expect(fresh.allowlist).toEqual([])

    const updated = applyCapabilityStateToConfig(fresh, 'companion', {
      effects: {
        diary_write: AgentGateEffect.Allow,
        diary_delete: AgentGateEffect.Ask,
        memory_store: AgentGateEffect.Allow,
        memory_delete: AgentGateEffect.Ask
      },
      trustedExternalDirs: []
    })
    expect(capabilityStateFromConfig(updated, 'companion').effects.diary_write).toBe(
      AgentGateEffect.Allow
    )
    expect(DEFAULT_BAISHOU_AGENT_GATE_CONFIG.permissionRules).toBeUndefined()
  })
})
