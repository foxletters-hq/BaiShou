import { describe, expect, it } from 'vitest'
import { AgentGateEffect } from '../agent-gate.enums'
import {
  applyCapabilityStateToConfig,
  applyCapabilityToConfig,
  capabilityStateFromConfig,
  COMPANION_GATE_CAPABILITIES
} from '../agent-gate-capability.util'
import {
  DEFAULT_BAISHOU_AGENT_GATE_CONFIG,
  cloneBaishouAgentGateConfig
} from '../agent-gate.defaults'

describe('agent-gate-capability.util', () => {
  it('companion delete caps honor allow and deny', () => {
    const config = cloneBaishouAgentGateConfig(null, DEFAULT_BAISHOU_AGENT_GATE_CONFIG)
    const next = applyCapabilityStateToConfig(config, 'companion', {
      effects: {
        diary_write: AgentGateEffect.Allow,
        diary_delete: AgentGateEffect.Allow,
        memory_store: AgentGateEffect.Allow,
        memory_delete: AgentGateEffect.Deny
      },
      trustedExternalDirs: []
    })
    const state = capabilityStateFromConfig(next, 'companion')
    expect(state.effects.diary_write).toBe(AgentGateEffect.Allow)
    expect(state.effects.diary_delete).toBe(AgentGateEffect.Allow)
    expect(state.effects.memory_store).toBe(AgentGateEffect.Allow)
    expect(state.effects.memory_delete).toBe(AgentGateEffect.Deny)
    expect(next.exclusionList).not.toContain('diary_delete')
    expect(next.exclusionList).not.toContain('memory_delete')
  })

  it('catch-all allow rule maps unmanaged caps to allow on readback', () => {
    const config = cloneBaishouAgentGateConfig(
      {
        ...DEFAULT_BAISHOU_AGENT_GATE_CONFIG,
        permissionRules: [{ action: '*', effect: AgentGateEffect.Allow }]
      },
      DEFAULT_BAISHOU_AGENT_GATE_CONFIG
    )
    const state = capabilityStateFromConfig(config, 'companion')
    expect(state.effects.diary_write).toBe(AgentGateEffect.Allow)
    expect(state.effects.skill_write).toBe(AgentGateEffect.Allow)
  })

  it('companion skill_read defaults to Allow', () => {
    const cap = COMPANION_GATE_CAPABILITIES.find((item) => item.id === 'skill_read')
    expect(cap?.defaultEffect).toBe(AgentGateEffect.Allow)
    const config = cloneBaishouAgentGateConfig(null, DEFAULT_BAISHOU_AGENT_GATE_CONFIG)
    expect(capabilityStateFromConfig(config, 'companion').effects.skill_read).toBe(
      AgentGateEffect.Allow
    )
  })

  it('companion skill_write defaults to Ask', () => {
    const cap = COMPANION_GATE_CAPABILITIES.find((item) => item.id === 'skill_write')
    expect(cap?.defaultEffect).toBe(AgentGateEffect.Ask)
    const config = cloneBaishouAgentGateConfig(null, DEFAULT_BAISHOU_AGENT_GATE_CONFIG)
    expect(capabilityStateFromConfig(config, 'companion').effects.skill_write).toBe(
      AgentGateEffect.Ask
    )
  })

  it('companion graph_upsert defaults to Ask', () => {
    const cap = COMPANION_GATE_CAPABILITIES.find((item) => item.id === 'graph_upsert')
    expect(cap?.defaultEffect).toBe(AgentGateEffect.Ask)
    const config = cloneBaishouAgentGateConfig(null, DEFAULT_BAISHOU_AGENT_GATE_CONFIG)
    expect(capabilityStateFromConfig(config, 'companion').effects.graph_upsert).toBe(
      AgentGateEffect.Ask
    )
  })

  it('companion read tools default allow and can be set to ask', () => {
    const config = cloneBaishouAgentGateConfig(null, DEFAULT_BAISHOU_AGENT_GATE_CONFIG)
    expect(capabilityStateFromConfig(config, 'companion').effects.diary_read).toBe(
      AgentGateEffect.Allow
    )
    const next = applyCapabilityToConfig(config, 'companion', {
      capabilityId: 'diary_read',
      effect: AgentGateEffect.Ask
    })
    expect(capabilityStateFromConfig(next, 'companion').effects.diary_read).toBe(
      AgentGateEffect.Ask
    )
    expect(next.permissionRules).toEqual(
      expect.arrayContaining([{ action: 'diary_read', effect: AgentGateEffect.Ask }])
    )
  })
})
