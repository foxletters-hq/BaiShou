import { describe, it, expect, vi, beforeEach } from 'vitest'
import {
  DEFAULT_ASSISTANT_COMPRESS_KEEP_TURNS,
  DEFAULT_ASSISTANT_COMPRESS_TOKEN_THRESHOLD,
  DEFAULT_ASSISTANT_CONTEXT_WINDOW,
  DEFAULT_LATTE_ASSISTANT_ID,
  LATTE_MEMORY_DEFAULTS_VERSION,
  SYSTEM_LATTE_ASSISTANT_ID,
  getSystemLatteAssistantSeed
} from '@baishou/shared'
import { ensureSystemLatteAssistant } from '../ensure-system-latte-assistant'
import {
  ensureDefaultLatteAssistant,
  syncDefaultLatteAssistantLocale
} from '../ensure-default-latte-assistant'
import type { AssistantManagerService } from '../assistant-manager.service'

describe('ensureSystemLatteAssistant', () => {
  let findById: ReturnType<typeof vi.fn>
  let findAll: ReturnType<typeof vi.fn>
  let create: ReturnType<typeof vi.fn>
  let update: ReturnType<typeof vi.fn>
  let deleteMock: ReturnType<typeof vi.fn>
  let rebindMock: ReturnType<typeof vi.fn>
  let getMemoryDefaultsVersion: ReturnType<typeof vi.fn>
  let markMemoryDefaultsVersion: ReturnType<typeof vi.fn>
  let manager: AssistantManagerService

  beforeEach(() => {
    findById = vi.fn()
    findAll = vi.fn()
    create = vi.fn()
    update = vi.fn()
    deleteMock = vi.fn()
    rebindMock = vi.fn()
    getMemoryDefaultsVersion = vi.fn().mockResolvedValue(0)
    markMemoryDefaultsVersion = vi.fn().mockResolvedValue(undefined)
    manager = {
      findById,
      findAll,
      create,
      update,
      delete: deleteMock,
      syncToDisk: vi.fn(),
      rebindSessionsAssistantId: rebindMock,
      getMemoryDefaultsVersion,
      markMemoryDefaultsVersion
    } as unknown as AssistantManagerService
  })

  it('creates system Latte when missing with -1 / 200k / 6 memory defaults', async () => {
    findById.mockResolvedValue(null)
    findAll.mockResolvedValue([])

    const seed = getSystemLatteAssistantSeed('zh')
    expect(seed.contextWindow).toBe(DEFAULT_ASSISTANT_CONTEXT_WINDOW)
    expect(seed.compressTokenThreshold).toBe(DEFAULT_ASSISTANT_COMPRESS_TOKEN_THRESHOLD)
    expect(seed.compressKeepTurns).toBe(DEFAULT_ASSISTANT_COMPRESS_KEEP_TURNS)
    expect(seed.contextWindow).toBe(-1)
    expect(seed.compressTokenThreshold).toBe(200_000)
    expect(seed.compressKeepTurns).toBe(6)

    const result = await ensureSystemLatteAssistant(manager, 'zh')

    expect(result).toEqual({ created: true, assistantId: SYSTEM_LATTE_ASSISTANT_ID })
    expect(create).toHaveBeenCalledTimes(1)
    expect(create).toHaveBeenCalledWith(
      expect.objectContaining({
        id: SYSTEM_LATTE_ASSISTANT_ID,
        ...seed,
        isDefault: true
      })
    )
    expect(update).not.toHaveBeenCalled()
  })

  it('smoothly upgrades legacy default assistant to official system Latte', async () => {
    const legacy = {
      id: DEFAULT_LATTE_ASSISTANT_ID,
      name: 'My Latte',
      systemPrompt: 'custom persona',
      customSystemPrompt: 'my custom',
      isDefault: true
    }
    findById.mockImplementation(async (id: string) => {
      if (id === SYSTEM_LATTE_ASSISTANT_ID) return null
      if (id === DEFAULT_LATTE_ASSISTANT_ID) return legacy
      return null
    })

    const res = await ensureSystemLatteAssistant(manager, 'zh')

    expect(res).toEqual({ created: true, assistantId: SYSTEM_LATTE_ASSISTANT_ID })
    expect(create).toHaveBeenCalledWith(
      expect.objectContaining({
        id: SYSTEM_LATTE_ASSISTANT_ID,
        name: 'My Latte',
        systemPrompt: 'custom persona',
        customSystemPrompt: 'my custom',
        isDefault: true
      })
    )
    expect(manager.delete).toHaveBeenCalledWith(DEFAULT_LATTE_ASSISTANT_ID, undefined)
    expect((manager as any).rebindSessionsAssistantId).toHaveBeenCalledWith(
      DEFAULT_LATTE_ASSISTANT_ID,
      SYSTEM_LATTE_ASSISTANT_ID,
      undefined
    )
    expect(update).not.toHaveBeenCalled()
  })

  it('replaces a legacy factory prompt with the current default during merge when name is factory', async () => {
    const legacy = {
      id: DEFAULT_LATTE_ASSISTANT_ID,
      name: '默认伙伴',
      systemPrompt: getSystemLatteAssistantSeed('en').systemPrompt,
      customSystemPrompt: 'my custom',
      isDefault: true
    }
    findById.mockImplementation(async (id: string) => {
      if (id === SYSTEM_LATTE_ASSISTANT_ID) return null
      if (id === DEFAULT_LATTE_ASSISTANT_ID) return legacy
      return null
    })

    await ensureSystemLatteAssistant(manager, 'zh')

    expect(create).toHaveBeenCalledWith(
      expect.objectContaining({
        id: SYSTEM_LATTE_ASSISTANT_ID,
        name: 'Latte',
        systemPrompt: getSystemLatteAssistantSeed('zh').systemPrompt,
        customSystemPrompt: 'my custom'
      })
    )
  })

  it('preserves user-renamed assistant name (e.g. 小星) and generic legacy prompt during merge without injecting Latte persona', async () => {
    const legacy = {
      id: DEFAULT_LATTE_ASSISTANT_ID,
      name: '小星',
      description: '',
      systemPrompt: '你是一个友善且有创意的AI助手。',
      customSystemPrompt: '',
      isDefault: true
    }
    findById.mockImplementation(async (id: string) => {
      if (id === SYSTEM_LATTE_ASSISTANT_ID) return null
      if (id === DEFAULT_LATTE_ASSISTANT_ID) return legacy
      return null
    })

    await ensureSystemLatteAssistant(manager, 'zh')

    expect(create).toHaveBeenCalledWith(
      expect.objectContaining({
        id: SYSTEM_LATTE_ASSISTANT_ID,
        name: '小星',
        description: '',
        systemPrompt: '你是一个友善且有创意的AI助手。'
      })
    )
  })

  it('does not overwrite a user-renamed assistant (e.g. 小星) back to Latte on locale sync', async () => {
    const renamed = {
      id: SYSTEM_LATTE_ASSISTANT_ID,
      name: '小星',
      description: '我的专属狐狸伙伴',
      systemPrompt: getSystemLatteAssistantSeed('zh').systemPrompt,
      isDefault: true
    }
    findById.mockResolvedValue(renamed)

    await syncDefaultLatteAssistantLocale(manager, 'en')

    expect(update).not.toHaveBeenCalled()
  })

  it('upgrades a factory default persona but preserves custom prompts', async () => {
    const existing = {
      id: SYSTEM_LATTE_ASSISTANT_ID,
      name: 'Latte',
      systemPrompt: getSystemLatteAssistantSeed('en').systemPrompt,
      customSystemPrompt: 'keep me',
      isDefault: false
    }
    findById.mockResolvedValue(existing)

    const result = await ensureSystemLatteAssistant(manager, 'zh')

    expect(result.created).toBe(false)
    expect(update).toHaveBeenCalledWith(SYSTEM_LATTE_ASSISTANT_ID, {
      systemPrompt: getSystemLatteAssistantSeed('zh').systemPrompt
    })
  })

  it('is idempotent and never mutates a custom existing partner', async () => {
    const existing = {
      id: SYSTEM_LATTE_ASSISTANT_ID,
      name: 'Latte',
      systemPrompt: 'already here',
      customSystemPrompt: 'keep me',
      isDefault: false
    }
    findById.mockResolvedValue(existing)
    findAll.mockResolvedValue([
      existing,
      { id: DEFAULT_LATTE_ASSISTANT_ID, name: 'Old', isDefault: true, systemPrompt: 'untouched' }
    ])

    const first = await ensureSystemLatteAssistant(manager)
    const second = await ensureDefaultLatteAssistant(manager)

    expect(first.created).toBe(false)
    expect(second).toBeUndefined()
    expect(create).not.toHaveBeenCalled()
    expect(update).not.toHaveBeenCalled()
    expect(findAll).not.toHaveBeenCalled()
    expect((manager as any).rebindSessionsAssistantId).toHaveBeenCalledWith(
      DEFAULT_LATTE_ASSISTANT_ID,
      SYSTEM_LATTE_ASSISTANT_ID,
      undefined
    )
  })

  it('heals orphaned legacy default sessions even when system Latte already exists', async () => {
    const existing = {
      id: SYSTEM_LATTE_ASSISTANT_ID,
      name: 'Latte',
      systemPrompt: 'already here',
      isDefault: true
    }
    findById.mockImplementation(async (id: string) =>
      id === SYSTEM_LATTE_ASSISTANT_ID ? existing : null
    )
    rebindMock.mockResolvedValue(['sess-1', 'sess-2'])

    const result = await ensureSystemLatteAssistant(manager, 'zh')

    expect(result).toEqual({ created: false, assistantId: SYSTEM_LATTE_ASSISTANT_ID })
    expect(create).not.toHaveBeenCalled()
    expect(deleteMock).not.toHaveBeenCalled()
    expect(rebindMock).toHaveBeenCalledWith(
      DEFAULT_LATTE_ASSISTANT_ID,
      SYSTEM_LATTE_ASSISTANT_ID,
      undefined
    )
  })

  it('smoothly upgrades unmodified legacy 20 / 60k / 3 Latte memory tuple to -1 / 200k / 6 and stamps v2', async () => {
    const existing = {
      id: SYSTEM_LATTE_ASSISTANT_ID,
      name: 'Latte',
      systemPrompt: 'custom prompt kept',
      contextWindow: 20,
      compressTokenThreshold: 60_000,
      compressKeepTurns: 3,
      isDefault: true
    }
    findById.mockResolvedValue(existing)
    getMemoryDefaultsVersion.mockResolvedValue(0)

    await ensureSystemLatteAssistant(manager, 'zh', 'vault-1')

    expect(update).toHaveBeenCalledWith(SYSTEM_LATTE_ASSISTANT_ID, {
      contextWindow: -1,
      compressTokenThreshold: 200_000,
      compressKeepTurns: 6
    })
    expect(markMemoryDefaultsVersion).toHaveBeenCalledWith(
      SYSTEM_LATTE_ASSISTANT_ID,
      LATTE_MEMORY_DEFAULTS_VERSION,
      'vault-1'
    )
  })

  it('smoothly upgrades intermediate -1 / 150k / 3 Latte memory tuple to -1 / 200k / 6 and stamps v2', async () => {
    const existing = {
      id: SYSTEM_LATTE_ASSISTANT_ID,
      name: 'Latte',
      systemPrompt: 'custom prompt kept',
      contextWindow: -1,
      compressTokenThreshold: 150_000,
      compressKeepTurns: 3,
      isDefault: true
    }
    findById.mockResolvedValue(existing)
    getMemoryDefaultsVersion.mockResolvedValue(0)

    await ensureSystemLatteAssistant(manager, 'zh')

    expect(update).toHaveBeenCalledWith(SYSTEM_LATTE_ASSISTANT_ID, {
      contextWindow: -1,
      compressTokenThreshold: 200_000,
      compressKeepTurns: 6
    })
    expect(markMemoryDefaultsVersion).toHaveBeenCalledWith(
      SYSTEM_LATTE_ASSISTANT_ID,
      LATTE_MEMORY_DEFAULTS_VERSION,
      undefined
    )
  })

  it('preserves user-customized memory parameters on first v2 evaluation and stamps v2', async () => {
    const existing = {
      id: SYSTEM_LATTE_ASSISTANT_ID,
      name: 'Latte',
      systemPrompt: 'custom prompt kept',
      contextWindow: 15,
      compressTokenThreshold: 80_000,
      compressKeepTurns: 4,
      isDefault: true
    }
    findById.mockResolvedValue(existing)
    getMemoryDefaultsVersion.mockResolvedValue(0)

    await ensureSystemLatteAssistant(manager, 'zh')

    expect(update).not.toHaveBeenCalled()
    expect(markMemoryDefaultsVersion).toHaveBeenCalledWith(
      SYSTEM_LATTE_ASSISTANT_ID,
      LATTE_MEMORY_DEFAULTS_VERSION,
      undefined
    )
  })

  it('never overwrites Latte memory parameters once memoryDefaultsVersion >= 2 even if user manually sets 60k / 3', async () => {
    const existing = {
      id: SYSTEM_LATTE_ASSISTANT_ID,
      name: 'Latte',
      systemPrompt: 'custom prompt kept',
      contextWindow: 20,
      compressTokenThreshold: 60_000,
      compressKeepTurns: 3,
      isDefault: true
    }
    findById.mockResolvedValue(existing)
    getMemoryDefaultsVersion.mockResolvedValue(LATTE_MEMORY_DEFAULTS_VERSION)

    await ensureSystemLatteAssistant(manager, 'zh')

    expect(update).not.toHaveBeenCalled()
    expect(markMemoryDefaultsVersion).not.toHaveBeenCalled()
  })
})
