import { describe, expect, it } from 'vitest'
import { AgentGateProfileId } from '../agent-gate.enums'
import { getAgentGateProfileRules, resolveAgentGateProfileId } from '../agent-gate-profile.util'

describe('agent-gate-profile.util', () => {
  it('resolves profile ids to companion', () => {
    expect(resolveAgentGateProfileId('companion')).toBe(AgentGateProfileId.Companion)
    expect(resolveAgentGateProfileId('unknown')).toBe(AgentGateProfileId.Companion)
    expect(resolveAgentGateProfileId(undefined)).toBe(AgentGateProfileId.Companion)
  })

  it('returns empty default rule list for companion profile', () => {
    const rules = getAgentGateProfileRules(AgentGateProfileId.Companion)
    expect(rules).toEqual([])
  })
})
