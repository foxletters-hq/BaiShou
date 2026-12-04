import { describe, expect, it, vi } from 'vitest'
import { AgentGateEffect, AgentGateKind, AgentGateProfileId, AgentGateReply } from '@baishou/shared'
import { BaishouAgentGateAllowlistStore } from '../baishou-agent-gate-allowlist.store'
import { createBaishouAgentGate } from '../baishou-agent-gate.service'

describe('Agent Gate profile + probeEffect', () => {
  it('companion profile does not force Ask for recall_relations', () => {
    const { gate } = createBaishouAgentGate({
      config: {
        exclusionList: [],
        allowlist: [],
        permissionRules: [{ action: '*', effect: AgentGateEffect.Allow }]
      }
    })
    expect(
      gate.probeEffect({
        action: 'recall_relations',
        profileId: AgentGateProfileId.Companion
      })
    ).toBe(AgentGateEffect.Allow)
  })
})

describe('scoped gate config isolation', () => {
  it('separate gate instances do not share allowlist or exclusionList', () => {
    const primary = createBaishouAgentGate({
      config: {
        exclusionList: [],
        allowlist: [{ id: 'c1', action: 'diary_write', createdAt: 1 }],
        permissionRules: [{ action: '*', effect: AgentGateEffect.Allow }]
      },
      configScope: { kind: 'companion' }
    })
    const secondary = createBaishouAgentGate({
      config: {
        exclusionList: ['diary_delete'],
        allowlist: []
      },
      configScope: { kind: 'companion' }
    })

    expect(
      primary.policy.evaluate({
        action: 'diary_write',
        profileId: AgentGateProfileId.Companion
      })
    ).toBe(AgentGateEffect.Allow)

    expect(
      secondary.policy.evaluate({
        action: 'diary_write',
        profileId: AgentGateProfileId.Companion
      })
    ).toBe(AgentGateEffect.Ask)

    expect(secondary.getConfig().allowlist).toEqual([])
    expect(primary.getConfig().allowlist).toHaveLength(1)
  })

  it('publishes allowlist_changed with configScope', async () => {
    const events: Array<{ type: string; scope?: unknown }> = []
    const { gate, eventBus } = createBaishouAgentGate({
      config: {
        exclusionList: [],
        allowlist: []
      },
      configScope: { kind: 'companion' }
    })
    eventBus.subscribe((event) => {
      if (event.type === 'agent_gate.allowlist_changed') {
        events.push(event)
      }
    })

    const assertPromise = gate.assert({
      sessionId: 's1',
      vaultName: 'Personal',
      kind: AgentGateKind.Tool,
      action: 'diary_write',
      title: 'write',
      profileId: AgentGateProfileId.Companion
    })
    await Promise.resolve()
    const pending = gate.listPending('s1')[0]
    expect(pending).toBeTruthy()
    await gate.reply({ requestId: pending!.id, reply: AgentGateReply.Always })
    await assertPromise

    expect(
      events.some((e) => (e as { scope?: { kind: string } }).scope?.kind === 'companion')
    ).toBe(true)
  })
})

describe('BaishouAgentGateAllowlistStore', () => {
  it('add 重复动作不重复写入，remove 后可 persist', async () => {
    const persist = vi.fn()
    const config = {
      exclusionList: [],
      allowlist: [] as { id: string; action: string; createdAt: number }[]
    }
    const store = new BaishouAgentGateAllowlistStore(() => config, persist)

    const first = store.add({ action: 'diary_edit' })
    const second = store.add({ action: 'diary_edit' })
    expect(first.id).toBe(second.id)
    expect(config.allowlist).toHaveLength(1)

    await store.persist()
    expect(persist).toHaveBeenCalledTimes(1)

    expect(store.remove(first.id)).toBe(true)
    expect(config.allowlist).toHaveLength(0)
    await store.persist()
    expect(persist).toHaveBeenCalledTimes(2)
  })
})
