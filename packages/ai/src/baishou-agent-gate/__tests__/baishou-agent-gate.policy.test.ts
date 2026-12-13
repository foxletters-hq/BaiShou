import { describe, expect, it } from 'vitest'
import {
  AgentGateEffect,
  applyCapabilityStateToConfig,
  cloneBaishouAgentGateConfig,
  DEFAULT_BAISHOU_AGENT_GATE_CONFIG
} from '@baishou/shared'
import { BaishouAgentGatePolicyService } from '../baishou-agent-gate-policy.service'
import { BaishouAgentGateAllowlistStore } from '../baishou-agent-gate-allowlist.store'

describe('BaishouAgentGatePolicyService', () => {
  it('manual 模式默认 ask', () => {
    const config = {
      exclusionList: ['diary_delete'],
      allowlist: []
    }
    const allowlist = new BaishouAgentGateAllowlistStore(() => config)
    const policy = new BaishouAgentGatePolicyService(() => config, allowlist)

    expect(policy.evaluate({ action: 'diary_edit' })).toBe(AgentGateEffect.Ask)
  })

  it('Safe 风险未匹配规则时默认 allow', () => {
    const config = {
      exclusionList: [],
      allowlist: []
    }
    const allowlist = new BaishouAgentGateAllowlistStore(() => config)
    const policy = new BaishouAgentGatePolicyService(() => config, allowlist)

    expect(
      policy.evaluate({
        action: 'diary_read',
        metadata: { riskLevel: 'safe' }
      })
    ).toBe(AgentGateEffect.Allow)
  })

  it('full_trust 放行非排除动作', () => {
    const config = {
      exclusionList: ['diary_delete'],
      allowlist: [],
      permissionRules: [{ action: '*', effect: AgentGateEffect.Allow }]
    }
    const allowlist = new BaishouAgentGateAllowlistStore(() => config)
    const policy = new BaishouAgentGatePolicyService(() => config, allowlist)

    expect(policy.evaluate({ action: 'diary_edit' })).toBe(AgentGateEffect.Allow)
  })

  it('排除列表在 full_trust 下仍 ask', () => {
    const config = {
      exclusionList: ['diary_delete'],
      allowlist: [],
      permissionRules: [{ action: '*', effect: AgentGateEffect.Allow }]
    }
    const allowlist = new BaishouAgentGateAllowlistStore(() => config)
    const policy = new BaishouAgentGatePolicyService(() => config, allowlist)

    expect(policy.evaluate({ action: 'diary_delete' })).toBe(AgentGateEffect.Ask)
  })

  it('forceExclusion 动作在 allowlist 命中时仍 ask', () => {
    const config = {
      exclusionList: [],
      allowlist: [{ id: 'bagal_del', action: 'file_delete', createdAt: 1 }]
    }
    const allowlist = new BaishouAgentGateAllowlistStore(() => config)
    const policy = new BaishouAgentGatePolicyService(() => config, allowlist)

    expect(
      policy.evaluate({
        action: 'file_delete',
        metadata: { forceExclusion: true }
      })
    ).toBe(AgentGateEffect.Ask)
  })

  it('destructive 动作在 allowlist 显式命中后放行', () => {
    const config = {
      exclusionList: [],
      allowlist: [{ id: 'bagal_del', action: 'file_delete', createdAt: 1 }]
    }
    const allowlist = new BaishouAgentGateAllowlistStore(() => config)
    const policy = new BaishouAgentGatePolicyService(() => config, allowlist)

    expect(
      policy.evaluate({
        action: 'file_delete',
        metadata: { riskLevel: 'destructive' }
      })
    ).toBe(AgentGateEffect.Allow)
  })

  it('allowlist 命中则 allow', () => {
    const config = {
      exclusionList: [],
      allowlist: [{ id: 'bagal_1', action: 'diary_write', createdAt: 1 }]
    }
    const allowlist = new BaishouAgentGateAllowlistStore(() => config)
    const policy = new BaishouAgentGatePolicyService(() => config, allowlist)

    expect(policy.evaluate({ action: 'diary_write' })).toBe(AgentGateEffect.Allow)
  })

  it('disabled 工具 deny', () => {
    const config = {
      exclusionList: [],
      allowlist: []
    }
    const allowlist = new BaishouAgentGateAllowlistStore(() => config)
    const policy = new BaishouAgentGatePolicyService(() => config, allowlist)

    expect(policy.evaluate({ action: 'diary_edit', toolDisabled: true })).toBe(AgentGateEffect.Deny)
  })

  it('legacy actionRules 仍生效', () => {
    const config = {
      exclusionList: [],
      allowlist: [],
      actionRules: { diary_edit: AgentGateEffect.Allow }
    }
    const allowlist = new BaishouAgentGateAllowlistStore(() => config)
    const policy = new BaishouAgentGatePolicyService(() => config, allowlist)

    expect(policy.evaluate({ action: 'diary_edit' })).toBe(AgentGateEffect.Allow)
  })

  it('permissionRules 支持路径 pattern', () => {
    const config = {
      exclusionList: [],
      allowlist: [],
      permissionRules: [
        {
          action: 'file_write',
          pattern: 'src/**',
          effect: AgentGateEffect.Allow
        }
      ]
    }
    const allowlist = new BaishouAgentGateAllowlistStore(() => config)
    const policy = new BaishouAgentGatePolicyService(() => config, allowlist)

    expect(
      policy.evaluate({
        action: 'file_write',
        resources: [{ kind: 'file_path', value: 'src/foo.ts' }]
      })
    ).toBe(AgentGateEffect.Allow)

    expect(
      policy.evaluate({
        action: 'file_write',
        resources: [{ kind: 'file_path', value: 'docs/readme.md' }]
      })
    ).toBe(AgentGateEffect.Ask)
  })

  it('permissionRules deny 优先于 full_trust', () => {
    const config = {
      exclusionList: [],
      allowlist: [],
      permissionRules: [
        { action: '*', effect: AgentGateEffect.Allow },
        {
          action: 'file_write',
          pattern: 'secrets/**',
          effect: AgentGateEffect.Deny
        }
      ]
    }
    const allowlist = new BaishouAgentGateAllowlistStore(() => config)
    const policy = new BaishouAgentGatePolicyService(() => config, allowlist)

    expect(
      policy.evaluate({
        action: 'file_write',
        resources: [{ kind: 'file_path', value: 'secrets/key.pem' }]
      })
    ).toBe(AgentGateEffect.Deny)
  })

  it('force exclusion 在 allowlist 与 allow 规则下仍 ask', () => {
    const config = {
      exclusionList: [],
      allowlist: [{ id: 'bagal_del', action: 'file_delete', createdAt: 1 }],
      permissionRules: [
        { action: '*', effect: AgentGateEffect.Allow },
        {
          action: 'file_delete',
          pattern: '**/*',
          effect: AgentGateEffect.Allow
        }
      ]
    }
    const allowlist = new BaishouAgentGateAllowlistStore(() => config)
    const policy = new BaishouAgentGatePolicyService(() => config, allowlist)

    expect(
      policy.evaluate({
        action: 'file_delete',
        resources: [{ kind: 'file_path', value: 'src/foo.ts' }],
        metadata: { forceExclusion: true }
      })
    ).toBe(AgentGateEffect.Ask)
  })

  it('能力矩阵应用伙伴规则后正确求值', () => {
    const compiled = applyCapabilityStateToConfig(
      cloneBaishouAgentGateConfig(null, DEFAULT_BAISHOU_AGENT_GATE_CONFIG),
      'companion',
      {
        effects: {
          diary_write: AgentGateEffect.Allow,
          diary_delete: AgentGateEffect.Ask,
          memory_store: AgentGateEffect.Ask,
          memory_delete: AgentGateEffect.Deny
        },
        trustedExternalDirs: []
      }
    )
    const allowlist = new BaishouAgentGateAllowlistStore(() => compiled)
    const policy = new BaishouAgentGatePolicyService(() => compiled, allowlist)

    expect(policy.evaluate({ action: 'diary_write' })).toBe(AgentGateEffect.Allow)
    expect(policy.evaluate({ action: 'diary_delete' })).toBe(AgentGateEffect.Ask)
    expect(policy.evaluate({ action: 'memory_delete' })).toBe(AgentGateEffect.Deny)
  })

  it('*: allow 打头时破坏性操作仍为 Ask', () => {
    const config = {
      exclusionList: [],
      allowlist: [],
      permissionRules: [{ action: '*', effect: AgentGateEffect.Allow }]
    }
    const allowlist = new BaishouAgentGateAllowlistStore(() => config)
    const policy = new BaishouAgentGatePolicyService(() => config, allowlist)

    expect(
      policy.evaluate({
        action: 'file_delete',
        resources: [{ kind: 'file_path', value: 'src/a.ts' }],
        metadata: { riskLevel: 'destructive' }
      })
    ).toBe(AgentGateEffect.Ask)
  })

  it('分层规则：宽泛 Ask 后的具体命令 Allow 可放行 git status', () => {
    const config = {
      exclusionList: ['diary_delete'],
      allowlist: [],
      permissionRules: [
        { action: 'shell_exec', effect: AgentGateEffect.Ask },
        {
          action: 'shell_exec',
          pattern: 'git status *',
          effect: AgentGateEffect.Allow
        }
      ]
    }
    const allowlist = new BaishouAgentGateAllowlistStore(() => config)
    const policy = new BaishouAgentGatePolicyService(() => config, allowlist)

    expect(
      policy.evaluate({
        action: 'shell_exec',
        resources: [{ kind: 'shell_command', value: 'git status -s' }]
      })
    ).toBe(AgentGateEffect.Allow)

    expect(
      policy.evaluate({
        action: 'shell_exec',
        resources: [{ kind: 'shell_command', value: 'rm -rf /' }]
      })
    ).toBe(AgentGateEffect.Ask)
  })

  it('exclusion 上的显式 Deny 不再被吞成 Ask', () => {
    const config = {
      exclusionList: ['diary_delete'],
      allowlist: [],
      permissionRules: [{ action: 'diary_delete', effect: AgentGateEffect.Deny }]
    }
    const allowlist = new BaishouAgentGateAllowlistStore(() => config)
    const policy = new BaishouAgentGatePolicyService(() => config, allowlist)

    expect(policy.evaluate({ action: 'diary_delete' })).toBe(AgentGateEffect.Deny)
  })

  it('组合命令在每段都命中白名单时自动 Allow，只要有一段未命中则 Ask', () => {
    const config = cloneBaishouAgentGateConfig(null, DEFAULT_BAISHOU_AGENT_GATE_CONFIG)
    config.allowlist = [
      {
        id: 'bagal_git_status',
        action: 'shell_exec',
        pattern: 'git status *',
        resourceKind: 'shell_command',
        createdAt: 1
      },
      {
        id: 'bagal_pnpm_test',
        action: 'shell_exec',
        pattern: 'pnpm test *',
        resourceKind: 'shell_command',
        createdAt: 2
      }
    ]
    const allowlist = new BaishouAgentGateAllowlistStore(() => config)
    const policy = new BaishouAgentGatePolicyService(() => config, allowlist)

    expect(
      policy.evaluate({
        action: 'shell_exec',
        resources: [
          { kind: 'shell_command', value: 'cd packages/ai && git status -s && pnpm test' }
        ]
      })
    ).toBe(AgentGateEffect.Allow)

    expect(
      policy.evaluate({
        action: 'shell_exec',
        resources: [{ kind: 'shell_command', value: 'git status -s && pnpm publish' }]
      })
    ).toBe(AgentGateEffect.Ask)
  })
})
