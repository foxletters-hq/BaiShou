import { describe, it, expect, vi, beforeEach } from 'vitest'
import { deriveLegacyVaultId } from '@baishou/shared'
import { AssistantManagerService } from '../assistant-manager.service'
import { AssistantRepository } from '@baishou/database'
import { AssistantFileService } from '../assistant-file.service'

const VAULT_PERSONAL = deriveLegacyVaultId('Personal')

describe('AssistantManagerService (SSOT Enforcer)', () => {
  let mockFileService: import('vitest').Mocked<AssistantFileService>
  let mockRepo: import('vitest').Mocked<AssistantRepository>
  let mockAttachmentManager: {
    importAvatar: ReturnType<typeof vi.fn>
    resolveAvatarPath: ReturnType<typeof vi.fn>
    deleteAvatar: ReturnType<typeof vi.fn>
    listOrphans: ReturnType<typeof vi.fn>
    deleteBatch: ReturnType<typeof vi.fn>
  }
  let manager: AssistantManagerService

  beforeEach(() => {
    mockFileService = {
      writeAssistant: vi.fn(),
      readAssistant: vi.fn(),
      deleteAssistant: vi.fn(),
      listAllAssistants: vi.fn(),
      listAssistantsAcrossVaults: vi.fn().mockResolvedValue([])
    } as any

    mockRepo = {
      findAll: vi.fn(),
      findById: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
      delete: vi.fn(),
      rebindAssistantSessions: vi.fn().mockResolvedValue([])
    } as any

    mockAttachmentManager = {
      importAvatar: vi.fn().mockResolvedValue('avatars/test.jpg'),
      resolveAvatarPath: vi.fn().mockResolvedValue('/abs/path/test.jpg'),
      deleteAvatar: vi.fn().mockResolvedValue(true),
      listOrphans: vi.fn().mockResolvedValue([]),
      deleteBatch: vi.fn().mockResolvedValue(undefined)
    }

    manager = new AssistantManagerService(
      mockRepo,
      mockFileService,
      mockAttachmentManager as any,
      () => VAULT_PERSONAL
    )
  })

  const dummyAssistant = { id: 'ast-1', name: 'My Assistant' }

  it('create() should insert into SQLite and clone to physical JSON file', async () => {
    mockRepo.findAll.mockResolvedValue([])
    mockRepo.findById.mockResolvedValue(dummyAssistant as any)

    await manager.create(dummyAssistant as any)

    expect(mockRepo.create).toHaveBeenCalledWith({
      ...dummyAssistant,
      vaultId: VAULT_PERSONAL,
      sortOrder: 0
    })
    expect(mockFileService.writeAssistant).toHaveBeenCalledWith('ast-1', {
      ...dummyAssistant,
      assistantKind: 'companion',
      sortOrder: 0,
      avatarPath: undefined
    })
  })

  it('update() should override SQLite and rewrite physical JSON file', async () => {
    mockRepo.findById.mockResolvedValue({
      ...dummyAssistant,
      assistantKind: 'companion',
      sortOrder: 0
    } as any)

    await manager.update('ast-1', { name: 'New Name' })

    expect(mockRepo.update).toHaveBeenCalledWith('ast-1', { name: 'New Name' }, VAULT_PERSONAL)
    expect(mockFileService.writeAssistant).toHaveBeenCalledWith('ast-1', {
      ...dummyAssistant,
      name: 'My Assistant',
      assistantKind: 'companion',
      sortOrder: 0,
      avatarPath: undefined
    })
  })

  it('update() deletes previous custom avatar when replaced', async () => {
    mockRepo.findById
      .mockResolvedValueOnce({
        ...dummyAssistant,
        avatarPath: 'avatars/agent_old.jpg'
      } as any)
      .mockResolvedValue({
        ...dummyAssistant,
        avatarPath: 'avatars/agent_new.jpg',
        assistantKind: 'companion',
        sortOrder: 0
      } as any)
    mockRepo.findAll.mockResolvedValue([
      { id: 'ast-1', avatarPath: 'avatars/agent_new.jpg' }
    ] as any)
    mockAttachmentManager.importAvatar.mockResolvedValue('avatars/agent_new.jpg')

    await manager.update('ast-1', { avatarPath: 'data:image/png;base64,abc' })

    expect(mockAttachmentManager.deleteAvatar).toHaveBeenCalledWith('avatars/agent_old.jpg')
  })

  it('update() keeps previous custom avatar when another assistant still references it', async () => {
    mockRepo.findById
      .mockResolvedValueOnce({
        ...dummyAssistant,
        avatarPath: 'avatars/agent_shared.jpg'
      } as any)
      .mockResolvedValue({
        ...dummyAssistant,
        avatarPath: 'builtin-assistant:assistant-preset-1',
        assistantKind: 'companion',
        sortOrder: 0
      } as any)
    mockRepo.findAll.mockResolvedValue([
      { id: 'ast-1', avatarPath: 'builtin-assistant:assistant-preset-1' },
      { id: 'ast-2', avatarPath: 'avatars/agent_shared.jpg' }
    ] as any)

    await manager.update('ast-1', { avatarPath: 'builtin-assistant:assistant-preset-1' })

    expect(mockAttachmentManager.deleteAvatar).not.toHaveBeenCalled()
  })

  it('delete() should purge from both sources and remove custom avatar file', async () => {
    mockRepo.findById.mockResolvedValue({
      ...dummyAssistant,
      avatarPath: 'avatars/agent_gone.jpg'
    } as any)
    mockRepo.findAll.mockResolvedValue([])

    await manager.delete('ast-1')

    expect(mockRepo.delete).toHaveBeenCalledWith('ast-1', VAULT_PERSONAL)
    expect(mockFileService.deleteAssistant).toHaveBeenCalledWith('ast-1')
    expect(mockAttachmentManager.deleteAvatar).toHaveBeenCalledWith('avatars/agent_gone.jpg')
  })

  it('fullResyncFromDisks() skips stale JSON when SQLite is newer', async () => {
    mockFileService.listAllAssistants.mockResolvedValue([{ id: 'ast-1', fullPath: '' }])
    mockFileService.readAssistant.mockResolvedValue({
      ...dummyAssistant,
      avatarPath: 'builtin-assistant:assistant-preset-1',
      updatedAt: '2026-06-16T10:00:00.000Z'
    })
    mockRepo.findById.mockResolvedValue({
      ...dummyAssistant,
      avatarPath: 'avatars/new.jpg',
      updatedAt: new Date('2026-06-16T12:00:00.000Z')
    } as any)
    mockRepo.findAll.mockResolvedValue([
      {
        ...dummyAssistant,
        avatarPath: 'avatars/new.jpg',
        updatedAt: new Date('2026-06-16T12:00:00.000Z')
      }
    ] as any)

    await manager.fullResyncFromDisks({ activeVaultId: VAULT_PERSONAL })

    expect(mockRepo.update).not.toHaveBeenCalled()
  })

  it('fullResyncFromDisks() synchronizes JSON artifacts back into SQLite', async () => {
    mockFileService.listAllAssistants.mockResolvedValue([{ id: 'ast-1', fullPath: '' }])
    mockFileService.readAssistant.mockResolvedValue(dummyAssistant)
    mockRepo.findById.mockResolvedValue(null as any)
    mockRepo.findAll.mockResolvedValue([])

    await manager.fullResyncFromDisks({ activeVaultId: VAULT_PERSONAL })

    expect(mockRepo.create).toHaveBeenCalledWith({
      ...dummyAssistant,
      assistantKind: 'companion',
      vaultId: VAULT_PERSONAL
    })
  })

  it('findAll() falls back to SQLite rows when the assistants directory is empty', async () => {
    mockFileService.listAllAssistants.mockResolvedValue([])
    mockRepo.findAll.mockResolvedValue([
      { ...dummyAssistant, avatarPath: null, assistantKind: 'companion', sortOrder: 0 }
    ] as any)

    const items = await manager.findAll()

    expect(items).toHaveLength(1)
    expect(items[0]).toMatchObject({ id: 'ast-1', name: 'My Assistant' })
  })

  it('fullResyncFromDisks() skips ghost cleanup when no assistant files exist', async () => {
    mockFileService.listAllAssistants.mockResolvedValue([])
    mockRepo.findAll.mockResolvedValue([{ id: 'ast-other', name: 'Other' } as any])

    await manager.fullResyncFromDisks({
      activeVaultName: 'Personal',
      activeVaultId: VAULT_PERSONAL
    })

    expect(mockRepo.findAll).toHaveBeenCalledWith(VAULT_PERSONAL)
    expect(mockRepo.delete).not.toHaveBeenCalled()
  })

  it('fullResyncFromDisks() only deletes ghosts within the active vault', async () => {
    mockFileService.listAllAssistants.mockResolvedValue([{ id: 'ast-kept', fullPath: '' }])
    mockFileService.readAssistant.mockResolvedValue({
      id: 'ast-kept',
      name: 'Kept'
    })
    mockRepo.findById.mockResolvedValue({
      id: 'ast-kept',
      name: 'Kept',
      updatedAt: new Date('2026-06-16T12:00:00.000Z')
    } as any)
    mockRepo.findAll.mockResolvedValue([
      { id: 'ast-kept', name: 'Kept' },
      { id: 'ast-other', name: 'Other' }
    ] as any)

    await manager.fullResyncFromDisks({
      activeVaultName: 'Personal',
      activeVaultId: VAULT_PERSONAL
    })

    expect(mockRepo.findAll).toHaveBeenCalledWith(VAULT_PERSONAL)
    expect(mockRepo.delete).toHaveBeenCalledWith('ast-other', VAULT_PERSONAL)
    expect(mockRepo.delete).not.toHaveBeenCalledWith('ast-kept', VAULT_PERSONAL)
  })

  it('fullResyncFromDisks() does not wipe other vault rows when scanning one vault', async () => {
    const vaultWork = deriveLegacyVaultId('Work')
    mockFileService.listAllAssistants.mockResolvedValue([{ id: 'ast-kept', fullPath: '' }])
    mockFileService.readAssistant.mockResolvedValue({
      id: 'ast-kept',
      name: 'Kept'
    })
    mockRepo.findById.mockResolvedValue({
      id: 'ast-kept',
      name: 'Kept',
      updatedAt: new Date('2026-06-16T12:00:00.000Z')
    } as any)
    mockRepo.findAll.mockImplementation(async (vaultId?: string | null) => {
      if (vaultId === VAULT_PERSONAL)
        return [
          { id: 'ast-kept', name: 'Kept' },
          { id: 'ast-personal', name: 'P' }
        ] as any
      if (vaultId === vaultWork) return [{ id: 'ast-work', name: 'W' } as any]
      return []
    })

    await manager.fullResyncFromDisks({
      activeVaultId: VAULT_PERSONAL,
      activeVaultName: 'Personal'
    })

    expect(mockRepo.delete).toHaveBeenCalledWith('ast-personal', VAULT_PERSONAL)
    expect(mockRepo.delete).not.toHaveBeenCalledWith('ast-work', vaultWork)
  })

  it('delete() refuses system Latte id', async () => {
    await expect(manager.delete('latte')).rejects.toThrow('SYSTEM_LATTE_ASSISTANT_CANNOT_DELETE')
    expect(mockRepo.delete).not.toHaveBeenCalled()
    expect(mockFileService.deleteAssistant).not.toHaveBeenCalled()
  })

  it('rebindSessionsAssistantId() flushes rebound session JSON through the port', async () => {
    const onSessionsRebound = vi.fn().mockResolvedValue(undefined)
    const portManager = new AssistantManagerService(
      mockRepo,
      mockFileService,
      mockAttachmentManager as any,
      () => VAULT_PERSONAL,
      { onSessionsRebound }
    )
    mockRepo.rebindAssistantSessions.mockResolvedValue(['sess-1', 'sess-2'])

    const ids = await portManager.rebindSessionsAssistantId('default', 'latte')

    expect(ids).toEqual(['sess-1', 'sess-2'])
    expect(mockRepo.rebindAssistantSessions).toHaveBeenCalledWith(
      'default',
      'latte',
      VAULT_PERSONAL
    )
    expect(onSessionsRebound).toHaveBeenCalledWith({
      vaultId: VAULT_PERSONAL,
      oldAssistantId: 'default',
      newAssistantId: 'latte',
      sessionIds: ['sess-1', 'sess-2']
    })
  })

  it('rebindSessionsAssistantId() is a no-op when no session matches', async () => {
    const onSessionsRebound = vi.fn()
    const portManager = new AssistantManagerService(
      mockRepo,
      mockFileService,
      mockAttachmentManager as any,
      () => VAULT_PERSONAL,
      { onSessionsRebound }
    )
    mockRepo.rebindAssistantSessions.mockResolvedValue([])

    await expect(portManager.rebindSessionsAssistantId('default', 'latte')).resolves.toEqual([])
    expect(onSessionsRebound).not.toHaveBeenCalled()
  })

  it('findById() hydrates from disk when SQLite has not synced the assistant file yet', async () => {
    mockRepo.findById
      .mockResolvedValueOnce(undefined as any)
      .mockResolvedValueOnce(undefined as any)
      .mockResolvedValueOnce({
        id: 'default',
        name: 'Custom Latte',
        avatarPath: null,
        assistantKind: 'companion',
        sortOrder: 0
      } as any)
    mockFileService.readAssistant.mockResolvedValue({
      id: 'default',
      name: 'Custom Latte'
    })

    const item = await manager.findById('default')

    expect(mockRepo.create).toHaveBeenCalledWith(
      expect.objectContaining({
        id: 'default',
        name: 'Custom Latte',
        vaultId: VAULT_PERSONAL
      })
    )
    expect(item).toMatchObject({ id: 'default', name: 'Custom Latte' })
  })

  it('findAll() hydrates missing disk assistant files even when SQLite already has some rows', async () => {
    mockFileService.listAllAssistants.mockResolvedValue([
      { id: 'latte', fullPath: '' },
      { id: 'custom-1', fullPath: '' }
    ])
    mockRepo.findAll
      .mockResolvedValueOnce([
        { id: 'latte', name: 'Latte', avatarPath: null, assistantKind: 'companion', sortOrder: 0 }
      ] as any)
      .mockResolvedValueOnce([
        { id: 'latte', name: 'Latte', avatarPath: null, assistantKind: 'companion', sortOrder: 0 },
        {
          id: 'custom-1',
          name: 'Custom One',
          avatarPath: null,
          assistantKind: 'companion',
          sortOrder: 1
        }
      ] as any)
    mockRepo.findById.mockResolvedValueOnce(undefined as any)
    mockFileService.readAssistant.mockResolvedValueOnce({
      id: 'custom-1',
      name: 'Custom One'
    })

    const items = await manager.findAll()

    expect(mockRepo.create).toHaveBeenCalledWith(
      expect.objectContaining({
        id: 'custom-1',
        name: 'Custom One',
        vaultId: VAULT_PERSONAL
      })
    )
    expect(items.map((item) => item.id)).toEqual(['latte', 'custom-1'])
  })

  it('listImportableAssistantsAcrossVaults() filters out current vault and returns assistants with session counts', async () => {
    mockRepo.findAllAcrossVaults = vi.fn().mockResolvedValue([
      {
        id: 'latte',
        name: '拉提',
        vaultId: VAULT_PERSONAL,
        isDefault: true,
        assistantKind: 'default'
      },
      {
        id: 'ast_other',
        name: '自定义伙伴',
        vaultId: 'vlt_work',
        isDefault: false,
        assistantKind: 'custom'
      }
    ])
    mockRepo.countSessionsByAssistant = vi.fn().mockImplementation((id, vaultId) => {
      if (id === 'ast_other' && vaultId === 'vlt_work') return Promise.resolve(5)
      return Promise.resolve(0)
    })

    const importable = await manager.listImportableAssistantsAcrossVaults({
      currentVaultId: VAULT_PERSONAL,
      allVaults: [
        { id: VAULT_PERSONAL, name: 'Personal' },
        { id: 'vlt_work', name: 'Work' }
      ]
    })

    expect(importable).toHaveLength(1)
    expect(importable[0]).toMatchObject({
      id: 'ast_other',
      name: '自定义伙伴',
      sourceVaultId: 'vlt_work',
      sourceVaultName: 'Work',
      sessionCount: 5
    })
  })

  it('importAssistantsFromOtherVaults() reincarnates latte into custom id when target has latte', async () => {
    mockRepo.findById.mockImplementation((id, vaultId) => {
      if (id === 'latte' && vaultId === VAULT_PERSONAL) {
        return Promise.resolve({ id: 'latte', name: '当前小窝Latte', isDefault: true } as any)
      }
      if (id === 'latte' && vaultId === 'vlt_work') {
        return Promise.resolve({ id: 'latte', name: '源小窝自定义伙伴', isDefault: true } as any)
      }
      return Promise.resolve(undefined as any)
    })

    const mockFs = {
      mkdir: vi.fn().mockResolvedValue(undefined),
      exists: vi.fn().mockResolvedValue(false),
      copyFile: vi.fn().mockResolvedValue(undefined),
      writeFile: vi.fn().mockResolvedValue(undefined),
      readFile: vi.fn().mockResolvedValue('{}'),
      readdir: vi.fn().mockResolvedValue([])
    }
    const mockPathProvider = {
      getVaultDirectory: vi.fn().mockResolvedValue('/root/Personal')
    }

    mockFileService.getFileSystem = vi.fn().mockReturnValue(mockFs)
    mockFileService.getPathProvider = vi.fn().mockReturnValue(mockPathProvider)
    mockFileService.writeAssistant = vi
      .fn()
      .mockResolvedValue('/root/Personal/Assistants/test.json')

    const result = await manager.importAssistantsFromOtherVaults({
      targetVaultId: VAULT_PERSONAL,
      targetVaultName: 'Personal',
      selected: [
        {
          assistantId: 'latte',
          sourceVaultId: 'vlt_work',
          sourceVaultName: 'Work'
        }
      ]
    })

    expect(result.importedAssistantsCount).toBe(1)
    const createdId = result.createdAssistantIds[0]
    expect(createdId).toMatch(/^ast_migrated_/)
    expect(mockRepo.create).toHaveBeenCalledWith(
      expect.objectContaining({
        id: createdId,
        name: '源小窝自定义伙伴',
        isDefault: false,
        assistantKind: 'companion',
        vaultId: VAULT_PERSONAL
      })
    )
  })

  it('importAssistantsFromOtherVaults() copies sessions with brand-new session/message/part IDs, cold shards and attachments without modifying source records', async () => {
    mockRepo.findById.mockImplementation((id, vaultId) => {
      if (id === 'ast_alice' && vaultId === 'vlt_work') {
        return Promise.resolve({
          id: 'ast_alice',
          name: 'Alice',
          emoji: '🌸',
          isDefault: false
        } as any)
      }
      return Promise.resolve(undefined as any)
    })

    const sourceSessionJson = JSON.stringify({
      session: {
        id: 'sess_orig_001',
        title: '关于周末计划的讨论',
        vaultId: 'vlt_work',
        vaultName: 'Work',
        assistantId: 'ast_alice',
        providerId: 'openai',
        modelId: 'gpt-4o',
        createdAt: '2026-08-01T10:00:00.000Z',
        updatedAt: '2026-08-02T10:00:00.000Z'
      },
      messages: [
        {
          id: 'msg_hot_1',
          sessionId: 'sess_orig_001',
          role: 'user',
          orderIndex: 2,
          parts: [
            {
              id: 'part_hot_text',
              messageId: 'msg_hot_1',
              sessionId: 'sess_orig_001',
              type: 'text',
              data: { text: '你好' }
            },
            {
              id: 'part_hot_img',
              messageId: 'msg_hot_1',
              sessionId: 'sess_orig_001',
              type: 'image',
              data: { filePath: '/root/Work/Attachments/sess_orig_001/photo.png' }
            }
          ]
        }
      ],
      coldShards: [
        {
          part: 1,
          fileName: 'sess_orig_001.part-0001.json',
          minOrderIndex: 1,
          maxOrderIndex: 1,
          messageCount: 1,
          md5: 'old-md5'
        }
      ],
      snapshots: [
        {
          summaryText: '早期总结',
          coveredUpToMessageId: 'msg_cold_1',
          tailStartMessageId: 'msg_hot_1',
          messageCount: 1,
          tokenCount: 100,
          createdAt: 1700000000000
        }
      ]
    })
    const sourceShardJson = JSON.stringify({
      sessionId: 'sess_orig_001',
      messages: [
        {
          id: 'msg_cold_1',
          sessionId: 'sess_orig_001',
          role: 'assistant',
          orderIndex: 1,
          parts: [
            {
              id: 'part_cold_1',
              messageId: 'msg_cold_1',
              sessionId: 'sess_orig_001',
              type: 'text',
              data: { text: '早期消息' }
            }
          ]
        }
      ]
    })

    const writtenFiles = new Map<string, string>()
    const copiedFiles: Array<[string, string]> = []
    const mockFs = {
      mkdir: vi.fn().mockResolvedValue(undefined),
      exists: vi.fn(async (p: string) => {
        if (p === '/root/Work/Sessions') return true
        if (p === '/root/Work/Attachments/sess_orig_001/photo.png') return true
        return writtenFiles.has(p)
      }),
      readdir: vi.fn(async (p: string) =>
        p === '/root/Work/Sessions' ? ['sess_orig_001.json', 'sess_orig_001.part-0001.json'] : []
      ),
      readFile: vi.fn(async (p: string) => {
        if (p === '/root/Work/Sessions/sess_orig_001.json') return sourceSessionJson
        if (p === '/root/Work/Sessions/sess_orig_001.part-0001.json') return sourceShardJson
        throw Object.assign(new Error('ENOENT'), { code: 'ENOENT' })
      }),
      writeFile: vi.fn(async (p: string, data: string) => {
        writtenFiles.set(p, data)
      }),
      copyFile: vi.fn(async (src: string, dest: string) => {
        copiedFiles.push([src, dest])
      }),
      unlink: vi.fn()
    }
    const mockPathProvider = {
      getVaultDirectory: vi.fn(async (name: string) => `/root/${name}`)
    }

    mockFileService.getFileSystem = vi.fn().mockReturnValue(mockFs)
    mockFileService.getPathProvider = vi.fn().mockReturnValue(mockPathProvider)
    mockFileService.writeAssistant = vi
      .fn()
      .mockResolvedValue('/root/Personal/Assistants/ast_alice.json')

    const upsertSession = vi.fn().mockResolvedValue(undefined)
    const upsertAggregate = vi.fn().mockResolvedValue(undefined)

    const result = await manager.importAssistantsFromOtherVaults({
      targetVaultId: VAULT_PERSONAL,
      targetVaultName: 'Personal',
      selected: [
        {
          assistantId: 'ast_alice',
          sourceVaultId: 'vlt_work',
          sourceVaultName: 'Work'
        }
      ],
      includeSessions: true,
      sessionRepo: { upsertSession, upsertAggregate }
    })

    expect(result.importedAssistantsCount).toBe(1)
    expect(result.importedSessionsCount).toBe(1)
    // 绝不删除或修改源文件，也绝不用原 sessionId 覆写 SQLite（避免“剪切”源小窝记录）
    expect(mockFs.unlink).not.toHaveBeenCalled()
    expect(upsertSession).not.toHaveBeenCalled()
    expect(upsertAggregate).toHaveBeenCalledTimes(1)

    const agg = upsertAggregate.mock.calls[0]![0]
    const copiedSessionId = agg.session.id as string
    expect(copiedSessionId).toMatch(/^sess_copy_/)
    expect(copiedSessionId).not.toBe('sess_orig_001')
    expect(agg.session.vaultId).toBe(VAULT_PERSONAL)
    expect(agg.session.assistantId).toBe('ast_alice')

    // 冷分片 + 热消息已完整合并入库，且全部重映射了全局主键
    expect(agg.messages).toHaveLength(2)
    const [coldMsg, hotMsg] = agg.messages
    expect(coldMsg.id).not.toBe('msg_cold_1')
    expect(coldMsg.sessionId).toBe(copiedSessionId)
    expect(coldMsg.parts[0].id).not.toBe('part_cold_1')
    expect(coldMsg.parts[0].messageId).toBe(coldMsg.id)
    expect(coldMsg.parts[0].sessionId).toBe(copiedSessionId)

    expect(hotMsg.id).not.toBe('msg_hot_1')
    expect(hotMsg.sessionId).toBe(copiedSessionId)
    expect(hotMsg.parts[1].data.filePath).toBe(
      `/root/Personal/Attachments/${copiedSessionId}/photo.png`
    )

    // 快照消息引用已同步重映射
    expect(agg.snapshots[0].coveredUpToMessageId).toBe(coldMsg.id)
    expect(agg.snapshots[0].tailStartMessageId).toBe(hotMsg.id)

    // 附件已安全拷贝且未删源文件
    expect(copiedFiles).toEqual([
      [
        '/root/Work/Attachments/sess_orig_001/photo.png',
        `/root/Personal/Attachments/${copiedSessionId}/photo.png`
      ]
    ])

    // 目标磁盘同时写出新主文件与新冷分片文件，源目录 untouched
    expect(writtenFiles.has(`/root/Personal/Sessions/${copiedSessionId}.json`)).toBe(true)
    expect(writtenFiles.has(`/root/Personal/Sessions/${copiedSessionId}.part-0001.json`)).toBe(true)
    expect(writtenFiles.has('/root/Personal/Sessions/sess_orig_001.json')).toBe(false)
  })
})
