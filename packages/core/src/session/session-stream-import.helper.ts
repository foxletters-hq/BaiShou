import type { SessionRepository } from '@baishou/database'
import {
  normalizeSessionColdShards,
  toPortableCompressionSnapshots,
  type PortableCompressionSnapshot,
  type SessionColdShardMeta
} from '@baishou/shared'
import type { IFileSystem } from '../fs/file-system.types'
import * as path from '../fs/path.util'

/** 单文件会话 JSON 达到或超过此阈值（8MB）时自动走原生流式分批入库，防止 OOM */
export const STREAMING_SESSION_MIN_BYTES = 8 * 1024 * 1024

/** 流式分批入库每批最多消息条数 */
export const STREAMING_SESSION_BATCH_MAX_MESSAGES = 100

/** 流式分批入库每批累计消息 JSON 文本上限（3MB） */
export const STREAMING_SESSION_BATCH_MAX_CHARS = 3 * 1024 * 1024

const yieldStreamingGc = (): Promise<void> =>
  new Promise((resolve) => {
    setTimeout(resolve, 0)
  })

function parseJsonObjectSafe(raw: string | null | undefined): Record<string, unknown> | null {
  if (!raw) return null
  try {
    const parsed: unknown = JSON.parse(raw)
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : null
  } catch {
    return null
  }
}

function parseJsonArraySafe(raw: string | null | undefined): unknown[] {
  if (!raw) return []
  try {
    const parsed: unknown = JSON.parse(raw)
    return Array.isArray(parsed) ? parsed : []
  } catch {
    return []
  }
}

function asRecord(value: unknown): Record<string, unknown> {
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    return value as Record<string, unknown>
  }
  if (typeof value === 'string') {
    return parseJsonObjectSafe(value) ?? {}
  }
  return {}
}

function readStr(record: Record<string, unknown>, ...keys: string[]): string {
  for (const key of keys) {
    const val = record[key]
    if (typeof val === 'string' && val.trim()) return val
  }
  return ''
}

function readNum(record: Record<string, unknown>, ...keys: string[]): number | null {
  for (const key of keys) {
    const val = record[key]
    if (typeof val === 'number' && Number.isFinite(val)) return val
    if (typeof val === 'string' && val.trim() && Number.isFinite(Number(val))) {
      return Number(val)
    }
  }
  return null
}

interface StreamingCompactionTracker {
  seenCount: number
  pendingTailForCoveredId: string | null
  latest: PortableCompressionSnapshot | null
}

function trackCompactionInBatch(
  tracker: StreamingCompactionTracker,
  messages: readonly Record<string, unknown>[]
): void {
  for (const message of messages) {
    tracker.seenCount += 1
    const msgId = typeof message.id === 'string' ? message.id : ''

    if (tracker.pendingTailForCoveredId && tracker.latest && msgId) {
      tracker.latest.tailStartMessageId = msgId
      tracker.pendingTailForCoveredId = null
    }

    const parts = Array.isArray(message.parts)
      ? (message.parts as Array<{ type?: unknown; data?: unknown }>)
      : []
    for (const part of parts) {
      if (String(part?.type ?? '').toLowerCase() !== 'compaction') continue
      const data = asRecord(part.data)
      const status = readStr(data, 'status')
      if (status && status !== 'completed') continue
      const summaryText = readStr(data, 'streamTranscript', 'summaryText', 'summary_text')
      const coveredUpToMessageId =
        readStr(data, 'coveredUpToMessageId', 'covered_up_to_message_id') || msgId
      if (!summaryText.trim() || !coveredUpToMessageId) continue
      const rawCreatedAt = readNum(data, 'compressedAt', 'createdAt', 'created_at') ?? Date.now()
      tracker.latest = {
        coveredUpToMessageId,
        tailStartMessageId: null,
        summaryText,
        messageCount: tracker.seenCount,
        tokenCount: readNum(data, 'tokenCount', 'token_count'),
        createdAt: rawCreatedAt < 1e12 ? rawCreatedAt * 1000 : rawCreatedAt
      }
      tracker.pendingTailForCoveredId = coveredUpToMessageId
    }

    if (
      tracker.latest &&
      !tracker.latest.tailStartMessageId &&
      msgId === tracker.latest.coveredUpToMessageId
    ) {
      tracker.latest.messageCount = tracker.seenCount
      tracker.pendingTailForCoveredId = msgId
    }
  }
}

export function isFileSystemStreamingSupported(fileSystem: IFileSystem): boolean {
  if (
    typeof fileSystem.openSessionJsonStream !== 'function' ||
    typeof fileSystem.readSessionJsonStreamBatch !== 'function'
  ) {
    return false
  }
  if (typeof fileSystem.canStreamSessionJson === 'function') {
    return fileSystem.canStreamSessionJson()
  }
  return true
}

export function canRepoReceiveStreamingAggregate(repo: SessionRepository): boolean {
  return (
    typeof repo.beginStreamingAggregateUpsert === 'function' &&
    typeof repo.appendStreamingAggregateMessages === 'function' &&
    typeof repo.finishStreamingAggregateUpsert === 'function'
  )
}

export interface StreamSessionImportResult {
  status: 'imported' | 'missing' | 'skipped' | 'aborted'
  actualSessionId?: string
  importedMessageCount: number
}

async function appendColdShardsStreaming(params: {
  fileSystem: IFileSystem
  dir: string
  coldShards: readonly SessionColdShardMeta[]
  sessionId: string
  repo: SessionRepository
  shouldAbort?: () => boolean
  collectCompaction: boolean
  compactionTracker: StreamingCompactionTracker
  batchMaxMessages: number
  batchMaxChars: number
}): Promise<{ aborted: boolean; importedCount: number }> {
  const {
    fileSystem,
    dir,
    coldShards,
    sessionId,
    repo,
    shouldAbort,
    collectCompaction,
    compactionTracker,
    batchMaxMessages,
    batchMaxChars
  } = params
  let importedCount = 0

  for (const shard of coldShards) {
    if (shouldAbort?.()) return { aborted: true, importedCount }
    const shardPath = path.join(dir, shard.fileName)
    let shardHandle: string | null = null
    try {
      const shardHeader = await fileSystem.openSessionJsonStream!(shardPath)
      if (!shardHeader) continue
      shardHandle = shardHeader.handleId
      while (shardHandle) {
        if (shouldAbort?.()) return { aborted: true, importedCount }
        const batch = await fileSystem.readSessionJsonStreamBatch!(
          shardHandle,
          batchMaxMessages,
          batchMaxChars
        )
        const done = batch.done
        let messages = parseJsonArraySafe(batch.messagesJson) as Record<string, unknown>[]
        if (messages.length > 0) {
          if (collectCompaction) trackCompactionInBatch(compactionTracker, messages)
          await repo.appendStreamingAggregateMessages(sessionId, messages)
          importedCount += messages.length
        }
        messages = []
        await yieldStreamingGc()
        if (done) break
      }
    } catch (e: unknown) {
      if ((e as { code?: string })?.code === 'ENOENT') {
        console.warn('[SessionStreamImport] cold shard missing on disk, skipping', {
          sessionId,
          shardFile: shard.fileName
        })
        continue
      }
      throw e
    } finally {
      if (shardHandle && typeof fileSystem.closeSessionJsonStream === 'function') {
        await fileSystem.closeSessionJsonStream(shardHandle).catch(() => undefined)
      }
    }
  }

  return { aborted: false, importedCount }
}

/**
 * 使用原生流式 JSON 读取器将超大会话（如 100MB+ 1.5.x 含图单文件会话）按每批 <=3MB
 * 无损增量写入 SQLite，每批释放局部引用并让出事件循环供 GC 回收。
 */
export async function streamSessionFileIntoRepo(params: {
  fileSystem: IFileSystem
  fullPath: string
  dir: string
  fallbackVaultName?: string | null
  fallbackVaultId?: string | null
  repo: SessionRepository
  shouldAbort?: () => boolean
  checkShouldSkip?: (actualSessionId: string) => boolean | Promise<boolean>
  batchMaxMessages?: number
  batchMaxChars?: number
}): Promise<StreamSessionImportResult> {
  const {
    fileSystem,
    fullPath,
    dir,
    fallbackVaultName,
    fallbackVaultId,
    repo,
    shouldAbort,
    checkShouldSkip,
    batchMaxMessages = STREAMING_SESSION_BATCH_MAX_MESSAGES,
    batchMaxChars = STREAMING_SESSION_BATCH_MAX_CHARS
  } = params

  let header: Awaited<ReturnType<NonNullable<IFileSystem['openSessionJsonStream']>>> = null
  try {
    header = await fileSystem.openSessionJsonStream!(fullPath)
  } catch (e: unknown) {
    if ((e as { code?: string })?.code === 'ENOENT') {
      return { status: 'missing', importedMessageCount: 0 }
    }
    throw e
  }

  if (!header) {
    return { status: 'missing', importedMessageCount: 0 }
  }

  const handleId = header.handleId
  try {
    const topMeta = parseJsonObjectSafe(header.topMetaJson)
    const nestedSession = parseJsonObjectSafe(header.sessionJson)
    const sessionObj: Record<string, unknown> = {
      ...(topMeta ?? {}),
      ...(nestedSession ?? {})
    }
    if (!sessionObj.vaultName && !sessionObj.vault_name && fallbackVaultName?.trim()) {
      sessionObj.vaultName = fallbackVaultName.trim()
    }
    if (!sessionObj.vaultId && !sessionObj.vault_id && fallbackVaultId?.trim()) {
      sessionObj.vaultId = fallbackVaultId.trim()
    }

    const actualSessionId = typeof sessionObj.id === 'string' ? sessionObj.id.trim() : ''
    if (!actualSessionId) {
      return { status: 'skipped', importedMessageCount: 0 }
    }

    if (shouldAbort?.()) {
      return { status: 'aborted', actualSessionId, importedMessageCount: 0 }
    }

    if (checkShouldSkip && (await checkShouldSkip(actualSessionId))) {
      return { status: 'skipped', actualSessionId, importedMessageCount: 0 }
    }

    const explicitSnapshots = toPortableCompressionSnapshots(
      parseJsonArraySafe(header.snapshotsJson)
    )
    const coldShards = normalizeSessionColdShards({
      coldShards: parseJsonArraySafe(header.coldShardsJson)
    })

    await repo.beginStreamingAggregateUpsert(sessionObj)
    await yieldStreamingGc()

    const compactionTracker: StreamingCompactionTracker = {
      seenCount: 0,
      pendingTailForCoveredId: null,
      latest: null
    }
    const collectCompaction = explicitSnapshots.length === 0
    let importedMessageCount = 0

    if (coldShards.length > 0) {
      const coldResult = await appendColdShardsStreaming({
        fileSystem,
        dir,
        coldShards,
        sessionId: actualSessionId,
        repo,
        shouldAbort,
        collectCompaction,
        compactionTracker,
        batchMaxMessages,
        batchMaxChars
      })
      importedMessageCount += coldResult.importedCount
      if (coldResult.aborted) {
        return { status: 'aborted', actualSessionId, importedMessageCount }
      }
    }

    if (handleId) {
      while (true) {
        if (shouldAbort?.()) {
          return { status: 'aborted', actualSessionId, importedMessageCount }
        }
        const batch = await fileSystem.readSessionJsonStreamBatch!(
          handleId,
          batchMaxMessages,
          batchMaxChars
        )
        const done = batch.done
        let messages = parseJsonArraySafe(batch.messagesJson) as Record<string, unknown>[]
        if (messages.length > 0) {
          if (collectCompaction) {
            trackCompactionInBatch(compactionTracker, messages)
          }
          await repo.appendStreamingAggregateMessages(actualSessionId, messages)
          importedMessageCount += messages.length
        }
        messages = []
        await yieldStreamingGc()
        if (done) break
      }
    }

    const finalSnapshots =
      explicitSnapshots.length > 0
        ? explicitSnapshots
        : compactionTracker.latest
          ? [compactionTracker.latest]
          : []
    await repo.finishStreamingAggregateUpsert(actualSessionId, finalSnapshots)

    return {
      status: 'imported',
      actualSessionId,
      importedMessageCount
    }
  } finally {
    if (handleId && typeof fileSystem.closeSessionJsonStream === 'function') {
      await fileSystem.closeSessionJsonStream(handleId).catch(() => undefined)
    }
  }
}
