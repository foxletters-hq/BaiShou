import {
  JsonlRecordMergeService,
  MonthlyJsonlStore,
  classifyMonthlyJsonlPath,
  classifyNotebookStructureJsonlPath,
  isValidGraphCollectionRecord,
  sanitizeGraphCollectionJsonlText,
  shardKeyValidatorForJsonlKind
} from '@baishou/core-mobile'
import { isFileTooLargeForPlanError, isSyncRevisionConflictError, logger } from '@baishou/shared'
import { getAppCacheDirectory } from './mobile-app-paths'
import type { MobileIncrementalCloudClient } from './mobile-incremental-cloud.client'
import type { MobileIncrementalEngineWorker } from './mobile-incremental-engine.worker'

const shardDirWriteQueues = new Map<string, Promise<void>>()
let jsonlMergeTempSeq = 0

function nextJsonlMergeTempSuffix(): string {
  return `${Date.now()}-${++jsonlMergeTempSeq}-${Math.random().toString(36).slice(2, 8)}`
}

async function runSerializedShardDirWrite(
  dirKey: string,
  task: () => Promise<void>
): Promise<void> {
  const prev = shardDirWriteQueues.get(dirKey) ?? Promise.resolve()
  const next = prev.catch(() => {}).then(task)
  shardDirWriteQueues.set(dirKey, next)
  try {
    await next
  } finally {
    if (shardDirWriteQueues.get(dirKey) === next) {
      shardDirWriteQueues.delete(dirKey)
    }
  }
}

export async function markMobileMonthlyJsonlPending(
  worker: MobileIncrementalEngineWorker,
  relPath: string,
  absoluteShardPath: string,
  knownContentHash?: string
): Promise<void> {
  const classified = classifyMonthlyJsonlPath(relPath)
  if (!classified) return
  const dir = absoluteShardPath.replace(/[/\\][^/\\]+$/, '')
  const dirKey = dir.replace(/\\/g, '/')
  try {
    await runSerializedShardDirWrite(dirKey, async () => {
      const store = new MonthlyJsonlStore({
        fs: worker.host.fileSystem,
        rootDir: dir,
        isValidShardKey: shardKeyValidatorForJsonlKind(classified.kind)
      })
      await store.refreshShardHashAfterExternalWrite(classified.shardMonth, knownContentHash)
    })
  } catch (e) {
    logger.warn(`[MobileIncremental] refreshShardHashAfterExternalWrite failed for ${relPath}`, {
      error: e instanceof Error ? e.message : String(e)
    })
  }
  if (classified.kind === 'graph' && classified.collection === 'nodes') {
    try {
      await worker.host.getRawDataSourceManager?.()?.getGraphManager()?.rebuildIdmap()
    } catch (e) {
      console.warn(`[MobileIncremental] rebuildIdmap after external write failed:`, e)
    }
  }
}

export async function mergeMobileJsonlConflict(
  worker: MobileIncrementalEngineWorker,
  client: MobileIncrementalCloudClient,
  syncRoot: string,
  relPath: string,
  fullPath: string,
  expectedRevision?: number
): Promise<boolean> {
  const revisionHint = expectedRevision !== undefined ? { expectedRevision } : undefined
  try {
    const localText = (await worker.host.fileSystem.exists(fullPath))
      ? await worker.host.fileSystem.readFile(fullPath)
      : ''
    const tmp = `${getAppCacheDirectory()}baishou-jsonl-merge-${nextJsonlMergeTempSuffix()}.jsonl`
    let remoteText = ''
    try {
      try {
        await client.downloadFile(relPath.replace(/\\/g, '/'), tmp)
      } catch {
        if (localText) {
          await client.uploadFile(fullPath, relPath, revisionHint)
          return true
        }
        return false
      }
      remoteText = await worker.host.fileSystem.readFile(tmp)
    } finally {
      await worker.host.fileSystem.unlink(tmp).catch(() => undefined)
    }

    const notebookStructure = classifyNotebookStructureJsonlPath(relPath)
    const classified = notebookStructure ? null : classifyMonthlyJsonlPath(relPath)
    const graphCollection =
      classified?.kind === 'graph' || classified?.kind === 'notebook-graph'
        ? classified.collection
        : undefined

    const merger = new JsonlRecordMergeService()
    const merged = merger.mergeTexts(
      localText,
      remoteText,
      graphCollection
        ? { filterRecord: (row) => isValidGraphCollectionRecord(row, graphCollection) }
        : undefined
    )
    await worker.backupLocalFile(syncRoot, relPath).catch(() => {})

    if (notebookStructure) {
      const text =
        merged.text.endsWith('\n') || merged.text.length === 0 ? merged.text : `${merged.text}\n`
      await worker.host.fileSystem.writeFile(fullPath, text)
      await client.uploadFile(fullPath, relPath, revisionHint)
      return true
    }

    if (!classified) return false
    const manager = worker.host.getRawDataSourceManager?.() ?? null
    // 直接按 fullPath 所属目录写入，避免多空间场景下误写进当前活跃空间的同名分片
    const store = new MonthlyJsonlStore({
      fs: worker.host.fileSystem,
      rootDir: fullPath.replace(/[/\\][^/\\]+$/, ''),
      isValidShardKey: shardKeyValidatorForJsonlKind(classified.kind)
    })
    const shardText = graphCollection
      ? sanitizeGraphCollectionJsonlText(merged.text, graphCollection).text
      : merged.text
    await store.replaceShardContent(classified.shardMonth, shardText)
    if (classified.kind === 'graph' && classified.collection === 'nodes') {
      await manager?.getGraphManager()?.rebuildIdmap()
    }
    // 禁止把 MonthlyJsonlStore.contentHash 透传给 clientContentHash（UTF-16 哈希与同步 UTF-8 MD5 不一致），
    // 让 uploadFile 按落盘后的真实明文字节计算 UTF-8 MD5。
    await client.uploadFile(fullPath, relPath, revisionHint)
    return true
  } catch (e) {
    if (isSyncRevisionConflictError(e) || isFileTooLargeForPlanError(e)) {
      throw e
    }
    console.warn(`[MobileIncremental] JSONL LWW merge failed for ${relPath}:`, e)
    return false
  }
}
