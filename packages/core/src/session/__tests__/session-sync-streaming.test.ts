import { describe, expect, it, vi } from 'vitest'
import type {
  IFileSystem,
  SessionJsonStreamBatch,
  SessionJsonStreamHeader
} from '../../fs/file-system.types'
import type { IStoragePathService } from '../../vault/storage-path.types'
import { SessionFileService } from '../session-file.service'
import { SessionSyncService } from '../session-sync.service'

function createStreamingTestEnv(params: {
  files: Record<string, { content: string; size?: number; mtimeMs?: number }>
  batchSize?: number
}) {
  const handles = new Map<string, { messages: unknown[]; cursor: number }>()
  let handleSeq = 0
  const closedHandles: string[] = []
  const readFileSpy = vi.fn(async (filePath: string) => {
    const entry = params.files[filePath]
    if (!entry) throw Object.assign(new Error(`ENOENT: ${filePath}`), { code: 'ENOENT' })
    return entry.content
  })

  const fileSystem: IFileSystem = {
    exists: async (p) => p in params.files || p.endsWith('/Sessions'),
    mkdir: async () => undefined,
    readFile: readFileSpy,
    writeFile: async () => undefined,
    appendFile: async () => undefined,
    copyFile: async () => undefined,
    unlink: async () => undefined,
    readdir: async (dir) => {
      const prefix = `${dir}/`
      return Object.keys(params.files)
        .filter((k) => k.startsWith(prefix))
        .map((k) => k.slice(prefix.length))
    },
    stat: async (p) => {
      const entry = params.files[p]
      if (!entry) throw Object.assign(new Error(`ENOENT: ${p}`), { code: 'ENOENT' })
      return {
        isFile: true,
        isDirectory: false,
        size: entry.size ?? entry.content.length,
        mtimeMs: entry.mtimeMs ?? 1_700_000_000_000
      }
    },
    rename: async () => undefined,
    rm: async () => undefined,
    canStreamSessionJson: () => true,
    openSessionJsonStream: async (p): Promise<SessionJsonStreamHeader | null> => {
      const entry = params.files[p]
      if (!entry) throw Object.assign(new Error(`ENOENT: ${p}`), { code: 'ENOENT' })
      const parsed = JSON.parse(entry.content) as Record<string, unknown>
      const messages = Array.isArray(parsed.messages) ? parsed.messages : []
      const handleId = messages.length > 0 ? `stream-${++handleSeq}` : null
      if (handleId) {
        handles.set(handleId, { messages, cursor: 0 })
      }
      const { session, messages: _m, snapshots, coldShards, ...topRest } = parsed
      return {
        handleId,
        sessionJson: session ? JSON.stringify(session) : JSON.stringify(topRest),
        topMetaJson: Object.keys(topRest).length > 0 ? JSON.stringify(topRest) : null,
        snapshotsJson: Array.isArray(snapshots) ? JSON.stringify(snapshots) : null,
        coldShardsJson: Array.isArray(coldShards) ? JSON.stringify(coldShards) : null,
        messageCount: messages.length
      }
    },
    readSessionJsonStreamBatch: async (handleId, maxCount): Promise<SessionJsonStreamBatch> => {
      const state = handles.get(handleId)
      if (!state) return { messagesJson: '[]', count: 0, done: true }
      const step = Math.min(maxCount, params.batchSize ?? 2)
      const slice = state.messages.slice(state.cursor, state.cursor + step)
      state.cursor += slice.length
      const done = state.cursor >= state.messages.length
      return {
        messagesJson: JSON.stringify(slice),
        count: slice.length,
        done
      }
    },
    closeSessionJsonStream: async (handleId) => {
      closedHandles.push(handleId)
      handles.delete(handleId)
    }
  }

  const pathProvider: IStoragePathService = {
    getRootDirectory: async () => '/root',
    getVaultDirectory: async (vaultName: string) => `/root/${vaultName}`,
    getSessionsBaseDirectory: async () => '/root/Personal/Sessions'
  } as IStoragePathService

  return { fileSystem, pathProvider, readFileSpy, closedHandles }
}

describe('SessionSyncService streaming import for oversized 1.5.x sessions', () => {
  it('streams a 112MB oversized single-file session into SQLite in batches without calling whole-file readFile or skipping it', async () => {
    const hugePath = '/root/Personal/Sessions/sess_112mb.json'
    const smallPath = '/root/Personal/Sessions/sess_small.json'

    const hugeSessionPayload = {
      session: {
        id: 'sess_112mb',
        title: '超长历史对话',
        vaultName: 'Personal',
        createdAt: 1_700_000_000_000,
        updatedAt: 1_700_000_100_000
      },
      messages: [
        {
          id: 'm1',
          role: 'user',
          orderIndex: 0,
          createdAt: 1_700_000_001_000,
          parts: [{ id: 'p1', type: 'text', data: { text: '你好' } }]
        },
        {
          id: 'm2',
          role: 'assistant',
          orderIndex: 1,
          createdAt: 1_700_000_002_000,
          parts: [
            {
              id: 'p2',
              type: 'compaction',
              data: {
                status: 'completed',
                summaryText: '前半段摘要',
                coveredUpToMessageId: 'm2',
                compressedAt: 1_700_000_003_000
              }
            }
          ]
        },
        {
          id: 'm3',
          role: 'user',
          orderIndex: 2,
          createdAt: 1_700_000_004_000,
          parts: [{ id: 'p3', type: 'text', data: { text: '后续消息' } }]
        }
      ]
    }

    const smallSessionPayload = {
      session: {
        id: 'sess_small',
        title: '普通会话',
        vaultName: 'Personal',
        createdAt: 1_700_000_000_000,
        updatedAt: 1_700_000_050_000
      },
      messages: [{ id: 'ms1', role: 'user', orderIndex: 0, parts: [] }]
    }

    const { fileSystem, pathProvider, readFileSpy, closedHandles } = createStreamingTestEnv({
      files: {
        [hugePath]: {
          content: JSON.stringify(hugeSessionPayload),
          size: 112 * 1024 * 1024, // 112MB > 64MB cap
          mtimeMs: 1_700_000_200_000
        },
        [smallPath]: {
          content: JSON.stringify(smallSessionPayload),
          size: 4096,
          mtimeMs: 1_700_000_100_000
        }
      },
      batchSize: 2
    })

    const beginStreamingAggregateUpsert = vi.fn().mockResolvedValue(undefined)
    const appendStreamingAggregateMessages = vi.fn().mockResolvedValue(undefined)
    const finishStreamingAggregateUpsert = vi.fn().mockResolvedValue(undefined)
    const upsertAggregate = vi.fn().mockResolvedValue(undefined)

    const mockRepo = {
      findAllSessionsAcrossVaults: vi.fn().mockResolvedValue([]),
      deleteSessions: vi.fn().mockResolvedValue(undefined),
      upsertAggregate,
      beginStreamingAggregateUpsert,
      appendStreamingAggregateMessages,
      finishStreamingAggregateUpsert
    } as any

    const fileService = new SessionFileService(pathProvider, fileSystem)
    const syncService = new SessionSyncService(mockRepo, fileService)

    await syncService.reconcileFromDisks({
      activeVaultName: 'Personal',
      diskVaultNames: ['Personal'],
      vaultIdByName: { Personal: 'vlt_pers_current' },
      maxSessionJsonReadBytes: 64 * 1024 * 1024
    })

    // 112MB 会话绝不走整文件 readFile，也不会因 >64MB 而被 skip 丢失
    expect(readFileSpy).not.toHaveBeenCalledWith(hugePath, 'utf8')
    expect(beginStreamingAggregateUpsert).toHaveBeenCalledTimes(1)
    expect(beginStreamingAggregateUpsert).toHaveBeenCalledWith(
      expect.objectContaining({
        id: 'sess_112mb',
        vaultName: 'Personal',
        vaultId: 'vlt_pers_current'
      })
    )

    // 3 条消息按 batchSize=2 拆成 2 批（2 + 1），零丢失
    expect(appendStreamingAggregateMessages).toHaveBeenCalledTimes(2)
    expect(appendStreamingAggregateMessages.mock.calls[0]?.[1]).toHaveLength(2)
    expect(appendStreamingAggregateMessages.mock.calls[1]?.[1]).toHaveLength(1)

    // 自动从流式 compaction part 合成压缩快照并记录 tailStartMessageId = m3
    expect(finishStreamingAggregateUpsert).toHaveBeenCalledTimes(1)
    const snapshots = finishStreamingAggregateUpsert.mock.calls[0]?.[1]
    expect(snapshots).toHaveLength(1)
    expect(snapshots[0]).toMatchObject({
      coveredUpToMessageId: 'm2',
      tailStartMessageId: 'm3',
      summaryText: '前半段摘要',
      messageCount: 2
    })

    // 原生流句柄必须被关闭
    expect(closedHandles).toEqual(['stream-1'])

    // 普通小会话仍正常通过 upsertAggregate 入库
    expect(upsertAggregate).toHaveBeenCalledTimes(1)
    expect(upsertAggregate.mock.calls[0]?.[0]?.session?.id).toBe('sess_small')
  })

  it('isolates single corrupted or OOM oversized session error so remaining sessions still recover cleanly', async () => {
    const brokenPath = '/root/Personal/Sessions/sess_broken.json'
    const healthyPath = '/root/Personal/Sessions/sess_ok.json'

    const { fileSystem, pathProvider } = createStreamingTestEnv({
      files: {
        [brokenPath]: {
          content: '{invalid-json',
          size: 15 * 1024 * 1024,
          mtimeMs: 1_700_000_200_000
        },
        [healthyPath]: {
          content: JSON.stringify({
            session: { id: 'sess_ok', title: '正常会话', vaultName: 'Personal' },
            messages: []
          }),
          size: 1024,
          mtimeMs: 1_700_000_100_000
        }
      }
    })

    const upsertAggregate = vi.fn().mockResolvedValue(undefined)
    const mockRepo = {
      findAllSessionsAcrossVaults: vi.fn().mockResolvedValue([]),
      deleteSessions: vi.fn().mockResolvedValue(undefined),
      upsertAggregate,
      beginStreamingAggregateUpsert: vi.fn().mockResolvedValue(undefined),
      appendStreamingAggregateMessages: vi.fn().mockResolvedValue(undefined),
      finishStreamingAggregateUpsert: vi.fn().mockResolvedValue(undefined)
    } as any

    const fileService = new SessionFileService(pathProvider, fileSystem)
    const syncService = new SessionSyncService(mockRepo, fileService)

    await expect(
      syncService.fullScanArchives({
        activeVaultName: 'Personal',
        diskVaultNames: ['Personal'],
        maxSessionJsonReadBytes: 64 * 1024 * 1024
      })
    ).resolves.toBeUndefined()

    expect(upsertAggregate).toHaveBeenCalledTimes(1)
    expect(upsertAggregate.mock.calls[0]?.[0]?.session?.id).toBe('sess_ok')
  })
})
