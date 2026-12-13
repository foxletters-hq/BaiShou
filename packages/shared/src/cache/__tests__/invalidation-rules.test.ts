import { describe, it, expect } from 'vitest'
import { BAISHOU_AGENT_GATE_CONFIG_KEY } from '../../baishou-agent-gate/agent-gate.defaults'
import { resolveInvalidatedCacheKeys } from '../invalidation-rules'
import type { DomainMutationEvent } from '../domain-mutation.types'

function event(partial: Omit<DomainMutationEvent, 'timestamp'>): DomainMutationEvent {
  return { ...partial, timestamp: Date.now() }
}

describe('resolveInvalidatedCacheKeys', () => {
  it('invalidates dashboard and diary list on diary.create', () => {
    const keys = resolveInvalidatedCacheKeys(event({ domain: 'diary', action: 'create' }))
    expect(keys).toEqual(['summary.dashboard', 'diary.list'])
  })

  it('invalidates dashboard and gallery on summary.delete', () => {
    const keys = resolveInvalidatedCacheKeys(event({ domain: 'summary', action: 'delete' }))
    expect(keys).toEqual(['summary.dashboard', 'summary.gallery'])
  })

  it('returns all on vault.switch', () => {
    const keys = resolveInvalidatedCacheKeys(
      event({ domain: 'vault', action: 'switch', vaultKey: 'Personal' })
    )
    expect(keys).toBe('all')
  })

  it('invalidates avatars on user profile settings update', () => {
    const keys = resolveInvalidatedCacheKeys(
      event({
        domain: 'settings',
        action: 'update',
        meta: { key: 'user_profile_data' }
      })
    )
    expect(keys).toEqual(['avatar.user', 'avatar.assistant'])
  })

  it('invalidates sync-related caches on sync.complete', () => {
    const keys = resolveInvalidatedCacheKeys(
      event({ domain: 'sync', action: 'complete', reason: 'incremental-sync' })
    )
    expect(keys).toContain('summary.dashboard')
    expect(keys).toContain('avatar.user')
    expect(keys).toContain('mcp.toolContext')
    expect(keys).toContain('session.messages')
    expect(keys).toContain('session.meta')
  })

  it('invalidates session caches on sync.resync-complete and assistant-delete', () => {
    const resyncKeys = resolveInvalidatedCacheKeys(
      event({ domain: 'sync', action: 'resync-complete', reason: 'incremental-sync-sessions' })
    )
    expect(resyncKeys).toContain('session.messages')
    expect(resyncKeys).toContain('session.meta')

    const assistantDeleteKeys = resolveInvalidatedCacheKeys(
      event({
        domain: 'settings',
        action: 'update',
        meta: { key: 'assistant_sample_1' },
        reason: 'assistant-delete'
      })
    )
    expect(assistantDeleteKeys).toEqual([
      'avatar.user',
      'avatar.assistant',
      'session.meta',
      'session.messages'
    ])
  })

  it('invalidates mcp tool context when rag or tool management settings change', () => {
    const ragKeys = resolveInvalidatedCacheKeys(
      event({ domain: 'settings', action: 'update', meta: { key: 'rag_config' } })
    )
    expect(ragKeys).toContain('mcp.toolContext')

    const toolKeys = resolveInvalidatedCacheKeys(
      event({ domain: 'settings', action: 'update', meta: { key: 'tool_management_config' } })
    )
    expect(toolKeys).toContain('mcp.toolContext')
  })

  it('invalidates mcp tool context when the MCP server config changes', () => {
    const keys = resolveInvalidatedCacheKeys(
      event({ domain: 'settings', action: 'update', meta: { key: 'mcp_server_config' } })
    )
    expect(keys).toEqual(['mcp.toolContext'])
  })

  it('invalidates mcp tool context when companion agent gate settings change', () => {
    const companionGateKeys = resolveInvalidatedCacheKeys(
      event({
        domain: 'settings',
        action: 'update',
        meta: { key: BAISHOU_AGENT_GATE_CONFIG_KEY }
      })
    )
    expect(companionGateKeys).toContain('mcp.toolContext')
  })
})
