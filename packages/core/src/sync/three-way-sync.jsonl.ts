import * as fs from 'fs'
import * as os from 'os'
import * as path from 'path'
import {
  isFileTooLargeForPlanError,
  isSyncRevisionConflictError,
  type ManifestEntry
} from '@baishou/shared'
import { createNodeFileSystem } from '../fs/create-node-file-system'
import type { ICloudSyncClient } from '../network/cloud-sync.interface'
import { JsonlRecordMergeService } from '../raw-data/jsonl-record-merge.service'
import {
  isValidGraphCollectionRecord,
  sanitizeGraphCollectionJsonlText
} from '../raw-data/graph-record-guard.util'
import {
  classifyMonthlyJsonlPath,
  classifyNotebookStructureJsonlPath,
  shardKeyValidatorForJsonlKind
} from '../raw-data/monthly-jsonl-path.util'
import { MonthlyJsonlStore } from '../raw-data/stores/monthly-jsonl.store'
import type { RawDataSourceManager } from '../raw-data/raw-data-source.manager'

let desktopJsonlMergeSeq = 0

function nextDesktopJsonlMergeSuffix(): string {
  return `${Date.now()}-${++desktopJsonlMergeSeq}-${Math.random().toString(16).slice(2)}`
}

export async function mergeDesktopJsonlConflict(params: {
  relPath: string
  remoteRevision?: number
  resolveSyncFullPath: (relPath: string) => Promise<string>
  cloudClient: ICloudSyncClient
  uploadFile: (
    relPath: string,
    options?: { localEntry?: ManifestEntry | null; remoteEntry?: ManifestEntry | null }
  ) => Promise<boolean | void>
  backupFile: (relPath: string, hash: string) => Promise<void>
  getRawDataSourceManager?: () => RawDataSourceManager | null
}): Promise<boolean> {
  const {
    relPath,
    remoteRevision,
    resolveSyncFullPath,
    cloudClient,
    uploadFile,
    backupFile,
    getRawDataSourceManager
  } = params
  try {
    const fullPath = await resolveSyncFullPath(relPath)
    const localText = fs.existsSync(fullPath) ? await fs.promises.readFile(fullPath, 'utf8') : ''

    const tmp = path.join(os.tmpdir(), `baishou-jsonl-merge-${nextDesktopJsonlMergeSuffix()}.jsonl`)
    let remoteText = ''
    try {
      try {
        await cloudClient.downloadFile(relPath.replace(/\\/g, '/'), tmp)
      } catch {
        if (localText) {
          const uploaded = await uploadFile(relPath, {
            remoteEntry:
              remoteRevision !== undefined
                ? { hash: '', size: 0, lastModified: 0, revision: remoteRevision }
                : null
          })
          return uploaded !== false
        }
        return false
      }

      remoteText = await fs.promises.readFile(tmp, 'utf8')
    } finally {
      await fs.promises.unlink(tmp).catch(() => undefined)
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

    if (fs.existsSync(fullPath)) {
      await backupFile(relPath, '')
    }

    if (notebookStructure) {
      const text =
        merged.text.endsWith('\n') || merged.text.length === 0 ? merged.text : `${merged.text}\n`
      await fs.promises.mkdir(path.dirname(fullPath), { recursive: true })
      await fs.promises.writeFile(fullPath, text, 'utf8')
      const uploaded = await uploadFile(
        relPath,
        remoteRevision !== undefined
          ? { remoteEntry: { hash: '', size: 0, lastModified: 0, revision: remoteRevision } }
          : undefined
      )
      return uploaded !== false
    }

    if (!classified) return false

    const manager = getRawDataSourceManager?.() ?? null
    // 直接按 fullPath 所属目录写入，避免多空间场景下误写进当前活跃空间的同名分片
    const store = new MonthlyJsonlStore({
      fs: createNodeFileSystem(),
      rootDir: path.dirname(fullPath),
      isValidShardKey: shardKeyValidatorForJsonlKind(classified.kind)
    })
    const shardText = graphCollection
      ? sanitizeGraphCollectionJsonlText(merged.text, graphCollection).text
      : merged.text
    await store.replaceShardContent(classified.shardMonth, shardText)
    if (classified.kind === 'graph' && classified.collection === 'nodes') {
      await manager?.getGraphManager()?.rebuildIdmap()
    }
    // 禁止把 MonthlyJsonlStore.contentHash 透传为 localEntry.hash（UTF-16 哈希与同步 UTF-8 MD5 不一致），
    // 让 uploadFile 按落盘后的真实文件字节计算 UTF-8 MD5。
    const uploaded = await uploadFile(
      relPath,
      remoteRevision !== undefined
        ? { remoteEntry: { hash: '', size: 0, lastModified: 0, revision: remoteRevision } }
        : undefined
    )
    return uploaded !== false
  } catch (e) {
    if (isSyncRevisionConflictError(e) || isFileTooLargeForPlanError(e)) {
      throw e
    }
    console.warn(`[ThreeWaySync] JSONL LWW merge failed for ${relPath}:`, e)
    return false
  }
}
