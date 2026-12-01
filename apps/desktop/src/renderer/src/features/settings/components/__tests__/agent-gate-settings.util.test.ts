import { describe, expect, it } from 'vitest'
import { AgentGateEffect } from '@baishou/shared'
import {
  buildPermissionRule,
  capabilityEffectOptions,
  capabilityHint,
  capabilityTitle,
  effectLabel,
  movePermissionRule,
  nextExclusionList,
  nextTrustedDirs,
  normalizeTrustedDirDraft,
  resolveExclusionList,
  scopesMatch
} from '../agent-gate-settings.util'

const t = (_key: string, fallback: string) => fallback

describe('scopesMatch', () => {
  it('should treat missing scopes as equal when both are absent', () => {
    expect(scopesMatch(undefined, undefined)).toBe(true)
    expect(scopesMatch(undefined, { kind: 'companion' })).toBe(false)
    expect(scopesMatch({ kind: 'companion' }, { kind: 'companion' })).toBe(true)
  })
})

describe('capability copy', () => {
  it('should return the diary_write title and hint', () => {
    expect(capabilityTitle('diary_write', t)).toBe('Diary write')
    expect(capabilityHint('diary_write', t)).toContain('diary')
  })

  it('should fall back to the raw id when the capability has no specialized copy', () => {
    expect(capabilityTitle('diary_read', t)).toBe('diary_read')
    expect(capabilityHint('diary_read', t)).toBe('')
  })
})

describe('capabilityEffectOptions', () => {
  it('should lock the control to ask when the capability forbids other effects', () => {
    expect(capabilityEffectOptions({ lockedToAsk: true })).toEqual([AgentGateEffect.Ask])
  })

  it('should omit allow when the capability disallows a standing allow', () => {
    expect(capabilityEffectOptions({ disallowAllow: true })).toEqual([
      AgentGateEffect.Ask,
      AgentGateEffect.Deny
    ])
  })
})

describe('effectLabel', () => {
  it('should map allow ask and deny when translating effects', () => {
    expect(effectLabel(AgentGateEffect.Allow, t)).toBe('Allow')
    expect(effectLabel(AgentGateEffect.Ask, t)).toBe('Ask')
    expect(effectLabel(AgentGateEffect.Deny, t)).toBe('Deny')
  })
})

describe('resolveExclusionList', () => {
  it('should use the companion fallback when the config omits the list', () => {
    const companion = resolveExclusionList({}, 'companion')
    expect(companion.length).toBeGreaterThan(0)
    expect(resolveExclusionList({ exclusionList: ['diary_delete'] }, 'companion')).toEqual([
      'diary_delete'
    ])
  })
})

describe('nextExclusionList', () => {
  it('should reject an empty or duplicate draft when adding an exclusion', () => {
    expect(nextExclusionList(['diary_write'], '   ')).toBe('empty')
    expect(nextExclusionList(['diary_write'], 'diary_write')).toBe('duplicate')
    expect(nextExclusionList(['diary_write'], 'diary_delete')).toEqual([
      'diary_write',
      'diary_delete'
    ])
  })
})

describe('trusted dirs', () => {
  it('should reject wildcards when normalizing a trusted directory draft', () => {
    expect(normalizeTrustedDirDraft('  D:\\Notes  ')).toBe('D:/Notes')
    expect(normalizeTrustedDirDraft('*')).toBeNull()
    expect(normalizeTrustedDirDraft('**/*')).toBeNull()
  })

  it('should append a new directory when the draft is unique', () => {
    expect(nextTrustedDirs(['D:/Notes'], 'D:/Notes')).toBe('duplicate')
    expect(nextTrustedDirs(['D:/Notes'], 'E:/Work')).toEqual(['D:/Notes', 'E:/Work'])
  })
})

describe('permission rules', () => {
  it('should omit the pattern when the draft is blank', () => {
    expect(buildPermissionRule('  ', AgentGateEffect.Ask, 'x')).toBeNull()
    expect(buildPermissionRule('diary_write', AgentGateEffect.Deny, '  ')).toEqual({
      action: 'diary_write',
      effect: AgentGateEffect.Deny
    })
    expect(buildPermissionRule('skill_read', AgentGateEffect.Ask, 'daily-*')).toEqual({
      action: 'skill_read',
      effect: AgentGateEffect.Ask,
      pattern: 'daily-*'
    })
  })

  it('should swap neighbors when moving a rule and ignore out-of-range deltas', () => {
    const rules = [
      { action: 'a', effect: AgentGateEffect.Ask },
      { action: 'b', effect: AgentGateEffect.Deny }
    ]
    expect(movePermissionRule(rules, 0, -1)).toBeNull()
    expect(movePermissionRule(rules, 0, 1)?.map((rule) => rule.action)).toEqual(['b', 'a'])
  })
})
