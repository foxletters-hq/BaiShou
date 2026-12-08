import { beforeEach, describe, expect, it, vi } from 'vitest'

const storage = new Map<string, string>()

vi.mock('@react-native-async-storage/async-storage', () => ({
  default: {
    getItem: vi.fn(async (key: string) => storage.get(key) ?? null),
    setItem: vi.fn(async (key: string, value: string) => {
      storage.set(key, value)
    }),
    removeItem: vi.fn(async (key: string) => {
      storage.delete(key)
    })
  }
}))

import {
  applyMobileSessionReasoningEffort,
  getMobileSessionReasoningEffort,
  loadMobileSessionReasoningEffort,
  resolveMobileModelReasoningEffort,
  saveMobileSessionReasoningEffort,
  setMobileSessionReasoningEffortMemory,
  syncMobileSessionReasoningEffortOverride
} from '../mobile-reasoning-effort-session'

describe('mobile-reasoning-effort-session', () => {
  beforeEach(() => {
    storage.clear()
    setMobileSessionReasoningEffortMemory('auto')
  })

  it('should keep auto from writing over the setting default', () => {
    const next = applyMobileSessionReasoningEffort({ reasoningEffort: 'medium' }, 'auto')
    expect(next.reasoningEffort).toBe('medium')
  })

  it('should override with a concrete session effort', () => {
    const next = applyMobileSessionReasoningEffort({ reasoningEffort: 'medium' }, 'high')
    expect(next.reasoningEffort).toBe('high')
  })

  it('should persist per-session and per-model effort and fall back when session effort is unsupported by a switched model', async () => {
    await saveMobileSessionReasoningEffort('session-1', 'openai', 'gpt-5.4', 'xhigh')
    await saveMobileSessionReasoningEffort('session-2', 'anthropic', 'claude-opus-4-6', 'max')

    // session-1 切到不支持 xhigh 的 claude-opus-4-6 时，应忽略不合法的 session 残留并命中该模型记忆的 max
    const loaded = await loadMobileSessionReasoningEffort(
      'session-1',
      'anthropic',
      'claude-opus-4-6',
      'auto',
      ['auto', 'low', 'medium', 'high', 'max']
    )
    expect(loaded).toBe('max')
    expect(getMobileSessionReasoningEffort()).toBe('max')

    // 切到无 effort 档位的 gpt-4o 时，内存覆盖与返回值同步回退为 auto
    const clamped = await loadMobileSessionReasoningEffort(
      'session-1',
      'openai',
      'gpt-4o',
      'high',
      ['auto']
    )
    expect(clamped).toBe('auto')
    expect(getMobileSessionReasoningEffort()).toBe('auto')
  })

  it('should resolve per-model effort and sync session override without mutating remembered model effort', async () => {
    await saveMobileSessionReasoningEffort('session-1', 'openai', 'gpt-5.4', 'high')

    const resolvedForOther = await resolveMobileModelReasoningEffort(
      'anthropic',
      'claude-opus-4-6',
      'medium',
      ['auto', 'low', 'medium', 'high', 'max']
    )
    expect(resolvedForOther).toBe('medium')

    await syncMobileSessionReasoningEffortOverride('session-1', 'auto')
    expect(getMobileSessionReasoningEffort()).toBe('auto')

    // 原模型 gpt-5.4 的记忆档位仍保留为 high
    const rememberedOpenAi = await resolveMobileModelReasoningEffort('openai', 'gpt-5.4', 'auto', [
      'auto',
      'low',
      'medium',
      'high',
      'xhigh'
    ])
    expect(rememberedOpenAi).toBe('high')
  })
})
